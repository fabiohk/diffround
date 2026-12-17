//! Read-only provider adapters. Provider responses never supply request origins.
use crate::Args;
use anyhow::{Context, Result, bail, ensure};
use reqwest::blocking::Client;
use serde_json::{Value as V, json};
use std::{
    collections::HashMap,
    env, fs,
    io::{Read, Write},
    path::PathBuf,
    process::Command,
    time::Duration,
};
mod changes;
mod device;
mod discovery;
const IDS: [&str; 3] = ["github", "gitlab", "bitbucket"];
fn text(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn items(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn setting(s: &str) -> Option<String> {
    env::var(format!("DIFFROUND_{s}"))
        .or_else(|_| env::var(format!("REVIEWBATON_{s}")))
        .ok()
}
pub fn directory() -> Result<PathBuf> {
    if let Some(p) = setting("CONFIG_DIR") {
        let path = PathBuf::from(p);
        ensure!(path.is_absolute(), "CONFIG_DIR deve ser absoluto.");
        return Ok(path);
    }
    let root = env::var_os(if cfg!(windows) {
        "APPDATA"
    } else {
        "XDG_CONFIG_HOME"
    })
    .map(PathBuf::from)
    .filter(|p| p.is_absolute())
    .or_else(|| {
        env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(|p| {
            PathBuf::from(p).join(if cfg!(windows) {
                "AppData/Roaming"
            } else {
                ".config"
            })
        })
    })
    .context("Perfil não encontrado.")?;
    let current = root.join("diffround");
    let old = root.join("review-baton");
    Ok(if !current.exists() && old.exists() {
        old
    } else {
        current
    })
}
fn load(name: &str) -> Result<V> {
    let path = directory()?.join(name);
    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let f = match opts.open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(json!({"version":1})),
        Err(e) => return Err(e.into()),
    };
    let m = f.metadata()?;
    ensure!(m.is_file() && m.len() <= 16384, "Perfil inválido.");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        ensure!(m.permissions().mode() & 0o077 == 0, "Perfil não privado.")
    }
    let mut bytes = vec![];
    f.take(16385).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= 16384);
    let data: V =
        serde_json::from_slice(&bytes).map_err(|_| anyhow::anyhow!("Perfil inválido."))?;
    ensure!(
        data["version"] == 1
            && data
                .as_object()
                .unwrap()
                .keys()
                .all(|k| k == "version" || IDS.contains(&k.as_str())),
        "Perfil inválido."
    );
    Ok(data)
}
fn save(name: &str, data: &V) -> Result<()> {
    let root = directory()?;
    let mut dir = fs::DirBuilder::new();
    dir.recursive(true);
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
        opts.mode(0o600);
        dir.mode(0o700);
    }
    dir.create(&root)?;
    let bytes = serde_json::to_vec_pretty(data)?;
    ensure!(bytes.len() <= 16384);
    let temp = root.join(format!(".{name}-{}.tmp", std::process::id()));
    let mut file = opts.open(&temp)?;
    let result = (|| {
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, root.join(name))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    Ok(result?)
}
fn project(id: &str, s: &str) -> Result<String> {
    let segments: Vec<_> = s.split('/').collect();
    ensure!(
        s.len() <= 800
            && segments.len() >= 2
            && (id == "gitlab" || segments.len() == 2)
            && segments.iter().all(|p| !p.is_empty()
                && *p != "."
                && *p != ".."
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))),
        "Projeto inválido."
    );
    Ok(s.to_ascii_lowercase())
}
fn repos(id: &str, refs: &[String]) -> Result<Vec<String>> {
    ensure!((1..=5).contains(&refs.len()), "Informe de 1 a 5 projetos.");
    let mut out = vec![];
    for r in refs {
        let name = project(id, r)?;
        ensure!(!out.contains(&name), "Projeto duplicado.");
        out.push(name)
    }
    Ok(out)
}
fn cli_token(id: &str) -> Option<String> {
    let mut cmd = match id {
        "github" => {
            let mut c = Command::new("gh");
            c.args(["auth", "token", "--hostname", "github.com"]);
            c
        }
        "gitlab" => {
            let mut c = Command::new("glab");
            c.args(["config", "get", "token", "--host", "gitlab.com"]);
            c
        }
        _ => return None,
    };
    let out = cmd.output().ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}
struct Provider<'a> {
    #[cfg(test)]
    fixtures: Option<HashMap<String, V>>,
    id: &'a str,
    client: Client,
    token: String,
    email: String,
}
impl<'a> Provider<'a> {
    fn new(id: &'a str, public: bool) -> Result<Self> {
        ensure!(IDS.contains(&id));
        let mut token = String::new();
        let mut email = String::new();
        if !public {
            let supplied =
                setting(&format!("{}_TOKEN", id.to_uppercase())).filter(|s| !s.trim().is_empty());
            if let Some(s) = supplied {
                token = s.trim().into();
                if id == "bitbucket" {
                    email = setting("BITBUCKET_EMAIL").unwrap_or_default()
                }
            } else {
                let saved = load("credentials.json")?;
                token = text(&saved[id]["token"]).to_owned();
                email = text(&saved[id]["email"]).to_owned();
                if id == "bitbucket" && token.is_empty() {
                    token = env::var("TWG_BBC_TOKEN").unwrap_or_default().trim().into();
                    email = env::var("TWG_USER").unwrap_or_default().trim().into();
                    ensure!(
                        token.is_empty()
                            || (email.contains('@')
                                && !email.contains(':')
                                && !email.contains(char::is_whitespace)),
                        "TWG_BBC_TOKEN precisa de TWG_USER."
                    );
                }
                if token.is_empty() {
                    token = cli_token(id).unwrap_or_default()
                }
            }
            ensure!(
                !token.is_empty()
                    && token.len() <= 4096
                    && !token.chars().any(|c| c.is_control() || c.is_whitespace()),
                "Não encontrei login para {id}."
            );
        }
        let client = Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("DiffRound")
            .build()?;
        Ok(Self {
            #[cfg(test)]
            fixtures: None,
            id,
            client,
            token,
            email,
        })
    }
    fn host(&self) -> &str {
        match self.id {
            "github" => "github.com",
            "gitlab" => "gitlab.com",
            _ => "bitbucket.org",
        }
    }
    fn get(&self, path: &str) -> Result<V> {
        #[cfg(test)]
        if let Some(map) = &self.fixtures {
            return map.get(path).cloned().context("unexpected route");
        }
        let base = match self.id {
            "github" => "https://api.github.com",
            "gitlab" => "https://gitlab.com/api/v4",
            _ => "https://api.bitbucket.org/2.0",
        };
        let mut req = self.client.get(format!("{base}{path}"));
        if !self.token.is_empty() {
            req = if self.id == "bitbucket" && !self.email.is_empty() {
                req.basic_auth(&self.email, Some(&self.token))
            } else {
                req.bearer_auth(&self.token)
            }
        }
        let resp = req
            .send()
            .map_err(|_| anyhow::anyhow!("Falha de rede em {}.", self.id))?;
        ensure!(
            resp.status().is_success(),
            "{}: HTTP {}",
            self.id,
            resp.status()
        );
        let mut bytes = vec![];
        resp.take(16 * 1024 * 1024 + 1).read_to_end(&mut bytes)?;
        ensure!(bytes.len() <= 16 * 1024 * 1024);
        Ok(serde_json::from_slice(&bytes)?)
    }
    fn viewer(&self) -> Result<String> {
        let me = self.get("/user")?;
        let v = text(
            &me[match self.id {
                "github" => "login",
                "gitlab" => "username",
                _ => "uuid",
            }],
        );
        ensure!(!v.trim().is_empty(), "Identidade inválida.");
        Ok(v.to_owned())
    }
}
pub fn read(args: &Args) -> Result<V> {
    let mut refs = [
        args.github.clone(),
        args.gitlab.clone(),
        args.bitbucket.clone(),
    ];
    if refs.iter().all(Vec::is_empty) {
        ensure!(!args.public, "Escolha um provedor público.");
        let saved = load("connections.json")?;
        for (i, id) in IDS.iter().enumerate() {
            if let Some(v) = saved.get(*id) {
                refs[i] = serde_json::from_value(v.clone())?;
            }
        }
    }
    ensure!(
        args.public == args.viewer.is_some()
            && (!args.public || refs.iter().filter(|r| !r.is_empty()).count() == 1),
        "Use --public com um provedor e --viewer."
    );
    ensure!((1..=50).contains(&args.limit), "Limite inválido.");
    let (mut prs, mut viewers, mut warnings) = (vec![], json!({}), vec![]);
    let mut user = None;
    for (id, projects) in IDS.into_iter().zip(refs) {
        if projects.is_empty() {
            continue;
        }
        let p = Provider::new(id, args.public)?;
        let viewer = match &args.viewer {
            Some(s) => s.trim().to_string(),
            None => p.viewer()?,
        };
        ensure!(!viewer.is_empty(), "Informe --viewer.");
        user.get_or_insert(viewer.clone());
        viewers[format!("{id}@{}", p.host())] = json!(viewer);
        for repo in repos(id, &projects)? {
            prs.extend(p.changes(&repo, &viewer, args.limit, &mut warnings)?);
        }
    }
    let viewer = user.context("Conecte um provedor ou use --demo.")?;
    Ok(
        json!({"schemaVersion":1,"viewer":viewer,"viewers":viewers,"asOf":chrono::Utc::now().to_rfc3339(),"prs":prs,"sync":{"warnings":warnings,"publicOnly":args.public}}),
    )
}
fn check(id: &str, projects: &[String]) -> Result<()> {
    let p = Provider::new(id, false)?;
    let viewer = p.viewer()?;
    for repo in repos(id, projects)? {
        p.changes(&repo, &viewer, 1, &mut vec![])?;
    }
    Ok(())
}
pub fn settings(action: &str, body: &V) -> Result<V> {
    let id = text(&body["provider"]);
    ensure!(
        action == "read" || IDS.contains(&id),
        "Escolha github, gitlab ou bitbucket."
    );
    if action.starts_with("device-") {
        ensure!(id == "github");
        return device::run(action);
    }
    if id == "github" && matches!(action, "login" | "logout") {
        device::run("device-cancel")?;
    }
    let mut connections = load("connections.json")?;
    let mut auth = load("credentials.json")?;
    match action {
        "read" => (),
        "discover" => return Ok(json!({"repositories":Provider::new(id,false)?.discover()?})),
        "login" => {
            let token = text(&body["token"]).trim();
            let email = text(&body["email"]).trim();
            ensure!(
                (8..=4096).contains(&token.len())
                    && !token.chars().any(|c| c.is_control() || c.is_whitespace()),
                "Token inválido."
            );
            ensure!(
                email.is_empty()
                    || (id == "bitbucket"
                        && email.contains('@')
                        && !email.contains(':')
                        && !email.chars().any(char::is_whitespace)),
                "E-mail inválido."
            );
            let mut p = Provider::new(id, true)?;
            p.token = token.to_string();
            p.email = email.to_string();
            let login = p.viewer()?;
            auth[id] =
                json!({"token":token,"login":login,"savedAt":chrono::Utc::now().to_rfc3339()});
            if !email.is_empty() {
                auth[id]["email"] = json!(email);
            }
            save("credentials.json", &auth)?;
        }
        "logout" => {
            auth.as_object_mut().unwrap().remove(id);
            save("credentials.json", &auth)?
        }
        "disconnect" => {
            connections.as_object_mut().unwrap().remove(id);
            save("connections.json", &connections)?
        }
        "connect" => {
            let projects: Vec<String> = serde_json::from_value(body["repositories"].clone())?;
            let projects = repos(id, &projects)?;
            check(id, &projects)?;
            connections[id] = json!(projects);
            save("connections.json", &connections)?;
        }
        _ => bail!("Ação desconhecida."),
    }
    let mut providers = vec![];
    for id in IDS {
        let repositories = match connections.get(id) {
            Some(v) => repos(id, &serde_json::from_value::<Vec<String>>(v.clone())?)?,
            None => vec![],
        };
        let saved = auth.get(id).is_some();
        let found = saved
            || setting(&format!("{}_TOKEN", id.to_uppercase()))
                .is_some_and(|v| !v.trim().is_empty())
            || cli_token(id).is_some_and(|s| !s.is_empty());
        providers.push(json!({"id":id,"repositories":repositories,"credential":{"found":found,"login":text(&auth[id]["login"])}}));
    }
    Ok(json!({"providers":providers,"githubDevice":device::client_id().is_some()}))
}
pub fn configure(args: &Args) -> Result<()> {
    let action = args.command.as_str();
    if action == "connections" {
        ensure!(args.params.is_empty(), "Informe apenas connections.");
        let saved = load("connections.json")?;
        let mut out = vec![];
        let mut failed = false;
        for id in IDS {
            let refs = match saved.get(id) {
                Some(v) => repos(id, &serde_json::from_value::<Vec<String>>(v.clone())?)?,
                None => vec![],
            };
            let (mut status, mut label) = if refs.is_empty() {
                ("not_configured", "sem repositórios")
            } else {
                ("configured", "salvo (não testado)")
            };
            let mut item = json!({"provider":id,"repositories":refs});
            if !refs.is_empty() && args.check {
                match check(id, &refs) {
                    Ok(_) => {
                        status = "connected";
                        label = "leitura verificada"
                    }
                    Err(e) => {
                        failed = true;
                        status = "error";
                        label = "não conectou";
                        item["error"] = json!(e.to_string())
                    }
                }
            }
            item["status"] = json!(status);
            if !args.json {
                println!(
                    "{id}: {label}{}{}",
                    if refs.is_empty() {
                        String::new()
                    } else {
                        format!(" · {}", refs.join(", "))
                    },
                    item["error"]
                        .as_str()
                        .map(|e| format!(" · {e}"))
                        .unwrap_or_default()
                );
            }
            out.push(item);
        }
        if args.json {
            println!("{}", serde_json::to_string_pretty(&out)?);
        }
        ensure!(!failed, "Falha ao verificar conexões.");
        return Ok(());
    }
    let id = args.params.first().context("Informe o provedor.")?;
    ensure!(
        action == "connect" || args.params.len() == 1,
        "Parâmetros inválidos."
    );
    let refs = &args.params[1..];
    let result = settings(action, &json!({"provider":id,"repositories":refs}))?;
    match action {
        "discover" if args.json => {
            println!("{}", serde_json::to_string_pretty(&result["repositories"])?)
        }
        "discover" => {
            let found = items(&result["repositories"]);
            if found.is_empty() {
                println!("{id}: nenhum PR aberto seu ou pedido de revisão encontrado.")
            } else {
                for row in found {
                    println!(
                        "{}  {} PRs seus · {} pedidos de revisão",
                        text(&row["repo"]),
                        row["authored"],
                        row["review"]
                    )
                }
                println!(
                    "\nPara acompanhar: diffround connect {id} {}",
                    found
                        .iter()
                        .take(5)
                        .map(|r| text(&r["repo"]))
                        .collect::<Vec<_>>()
                        .join(" ")
                );
            }
        }
        "logout" => println!(
            "{id}: token salvo pelo dashboard apagado deste computador. Os repositórios continuam salvos."
        ),
        "disconnect" => println!(
            "{id}: removido deste perfil local. O token não foi alterado; para apagar um token salvo, use diffround logout {id}."
        ),
        _ => println!(
            "{id}: leitura verificada em {}.\nAbra o painel com diffround serve ou veja a fila com diffround inbox.",
            refs.join(", ")
        ),
    }
    Ok(())
}
pub fn configured() -> Result<bool> {
    let saved = load("connections.json")?;
    Ok(IDS.iter().any(|id| saved.get(*id).is_some()))
}
