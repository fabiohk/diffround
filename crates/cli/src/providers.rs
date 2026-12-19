//! Read-only provider adapters. Provider responses never supply request origins.
use crate::Args;
use anyhow::{Context, Result, bail, ensure};
use reqwest::blocking::Client;
use serde_json::{Value, json};
use std::{collections::HashMap, env, io::Read, process::Command, time::Duration};
mod changes;
mod device;
mod discovery;
mod profile;

use diffround_core::i18n::tr;
pub use profile::directory;
use profile::{load, save, setting, validate_credential};

const IDS: [&str; 3] = ["github", "gitlab", "bitbucket"];
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

fn items(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn project(id: &str, path: &str) -> Result<String> {
    let segments: Vec<_> = path.split('/').collect();
    ensure!(
        path.len() <= 800
            && segments.len() >= 2
            && (id == "gitlab" || segments.len() == 2)
            && segments.iter().all(|segment| !segment.is_empty()
                && *segment != "."
                && *segment != ".."
                && segment
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))),
        "Projeto inválido."
    );
    let starts = |segment: &str| segment.as_bytes()[0].is_ascii_alphanumeric();
    ensure!(
        match id {
            "github" =>
                starts(segments[0])
                    && segments[0].len() <= 39
                    && segments[0]
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-')
                    && segments[1].len() <= 100,
            "bitbucket" => segments
                .iter()
                .all(|segment| starts(segment) && segment.len() <= 100),
            "gitlab" =>
                segments.len() <= 22
                    && segments
                        .iter()
                        .all(|segment| (starts(segment) || segment.starts_with('_'))
                            && segment.len() <= 255),
            _ => false,
        },
        "Projeto inválido."
    );
    Ok(path.to_ascii_lowercase())
}

fn repos(id: &str, refs: &[String]) -> Result<Vec<String>> {
    ensure!((1..=5).contains(&refs.len()), "Informe de 1 a 5 projetos.");
    let mut out = vec![];
    for r in refs {
        let name = project(id, r)?;
        if !out.contains(&name) {
            out.push(name)
        }
    }
    Ok(out)
}

fn uuid(s: &str) -> Option<String> {
    let plain = s
        .strip_prefix('{')
        .and_then(|s| s.strip_suffix('}'))
        .unwrap_or(s);
    let valid = plain.len() == 36
        && plain.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        });
    valid.then(|| plain.to_ascii_lowercase())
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

fn credentials(id: &str) -> Result<(String, String)> {
    let supplied =
        setting(&format!("{}_TOKEN", id.to_uppercase())).filter(|value| !value.trim().is_empty());
    let (token, email) = if let Some(token) = supplied {
        let email = if id == "bitbucket" {
            setting("BITBUCKET_EMAIL").unwrap_or_default()
        } else {
            String::new()
        };
        (token.trim().to_owned(), email)
    } else {
        saved_or_cli_credentials(id)?
    };
    ensure!(
        !token.is_empty()
            && token.len() <= 4096
            && !token.chars().any(|c| c.is_control() || c.is_whitespace()),
        "Não encontrei login para {id}."
    );
    Ok((token, email))
}

fn saved_or_cli_credentials(id: &str) -> Result<(String, String)> {
    let saved = load("credentials.json")?;
    let token = text(&saved[id]["token"]);
    let email = text(&saved[id]["email"]);
    if !token.is_empty() {
        return Ok((token.to_owned(), email.to_owned()));
    }
    if id == "bitbucket" {
        let token = env::var("TWG_BBC_TOKEN")
            .unwrap_or_default()
            .trim()
            .to_owned();
        let email = env::var("TWG_USER").unwrap_or_default().trim().to_owned();
        ensure!(
            token.is_empty()
                || (email.contains('@')
                    && !email.contains(':')
                    && !email.contains(char::is_whitespace)),
            "TWG_BBC_TOKEN precisa de TWG_USER."
        );
        return Ok((token, email));
    }
    Ok((cli_token(id).unwrap_or_default(), email.to_owned()))
}

struct Provider<'a> {
    #[cfg(test)]
    fixtures: Option<HashMap<String, Value>>,
    id: &'a str,
    client: Client,
    token: String,
    email: String,
}
impl<'a> Provider<'a> {
    fn new(id: &'a str, public: bool) -> Result<Self> {
        ensure!(IDS.contains(&id));
        // Public requests must not consult local credentials or run external CLIs.
        let (token, email) = if public {
            (String::new(), String::new())
        } else {
            credentials(id)?
        };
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

    fn get(&self, path: &str) -> Result<Value> {
        #[cfg(test)]
        if let Some(map) = &self.fixtures {
            return map.get(path).cloned().context("unexpected route");
        }
        let base = match self.id {
            "github" => "https://api.github.com",
            "gitlab" => "https://gitlab.com/api/v4",
            _ => "https://api.bitbucket.org/2.0",
        };
        let mut request = self.client.get(format!("{base}{path}"));
        if !self.token.is_empty() {
            request = if self.id == "bitbucket" && !self.email.is_empty() {
                request.basic_auth(&self.email, Some(&self.token))
            } else {
                request.bearer_auth(&self.token)
            }
        }
        let response = request
            .send()
            .map_err(|_| anyhow::anyhow!("Falha de rede em {}.", self.id))?;
        ensure!(
            response.status().is_success(),
            "{}: HTTP {}",
            self.id,
            response.status()
        );
        let mut bytes = vec![];
        response
            .take(16 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)?;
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

    fn review_identity(&self, supplied: Option<&str>) -> Result<String> {
        let viewer = match supplied {
            Some(s) => s.trim().to_string(),
            None => self.viewer()?,
        };
        let viewer = match self.id {
            "bitbucket" => uuid(&viewer).context("Informe o UUID do Bitbucket.")?,
            "gitlab" => {
                ensure!(
                    project("gitlab", &format!("group/{viewer}")).is_ok() && !viewer.contains('/'),
                    "Login GitLab inválido."
                );
                viewer
            }
            _ => {
                ensure!(
                    viewer.len() <= 39
                        && viewer.starts_with(|c: char| c.is_ascii_alphanumeric())
                        && viewer
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b == b'-'),
                    "Login GitHub inválido."
                );
                viewer
            }
        };
        Ok(viewer)
    }
}

fn selected_projects(args: &Args) -> Result<[Vec<String>; 3]> {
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
    Ok(refs)
}

/// Collect one snapshot while retaining the viewer identity for each provider.
pub fn read(args: &Args) -> Result<Value> {
    let refs = selected_projects(args)?;
    ensure!((1..=50).contains(&args.limit), "Limite inválido.");
    let mut prs = vec![];
    let mut viewers = json!({});
    let mut warnings = vec![];
    let mut first_viewer = None;
    for (id, projects) in IDS.into_iter().zip(refs) {
        if projects.is_empty() {
            continue;
        }
        let provider = Provider::new(id, args.public)?;
        let viewer = provider.review_identity(args.viewer.as_deref())?;
        first_viewer.get_or_insert_with(|| viewer.clone());
        viewers[format!("{id}@{}", provider.host())] = json!(viewer);
        for repo in repos(id, &projects)? {
            prs.extend(provider.changes(&repo, &viewer, args.limit, &mut warnings)?);
        }
    }
    let viewer = first_viewer.context("Conecte um provedor ou use --demo.")?;
    Ok(json!({
        "schemaVersion": 1,
        "viewer": viewer,
        "viewers": viewers,
        "asOf": chrono::Utc::now().to_rfc3339(),
        "prs": prs,
        "sync": {
            "warnings": warnings,
            "publicOnly": args.public
        }
    }))
}

fn check(id: &str, projects: &[String]) -> Result<()> {
    let provider = Provider::new(id, false)?;
    let viewer = provider.viewer()?;
    for repo in repos(id, projects)? {
        provider.changes(&repo, &viewer, 1, &mut vec![])?;
    }
    Ok(())
}

pub fn settings(action: &str, body: &Value) -> Result<Value> {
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
        "discover" => return Ok(json!({ "repositories": Provider::new(id, false)?.discover()? })),
        "login" => {
            let token = text(&body["token"]).trim();
            let email = text(&body["email"]).trim();
            validate_credential(id, token, email)?;
            let mut provider = Provider::new(id, true)?;
            provider.token = token.to_string();
            provider.email = email.to_string();
            let login = provider.viewer()?;
            auth[id] = json!({
                "token": token,
                "login": login,
                "savedAt": chrono::Utc::now().to_rfc3339()
            });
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
    connection_summary(&connections, &auth)
}

fn saved_repositories(connections: &Value, id: &str) -> Result<Vec<String>> {
    let Some(saved) = connections.get(id) else {
        return Ok(vec![]);
    };
    let projects = serde_json::from_value::<Vec<String>>(saved.clone())?;
    repos(id, &projects)
}

/// Expose account names and credential availability, never the saved tokens.
fn connection_summary(connections: &Value, auth: &Value) -> Result<Value> {
    let mut providers = vec![];
    for id in IDS {
        let repositories = saved_repositories(connections, id)?;
        let saved = auth.get(id).is_some();
        let found = saved
            || setting(&format!("{}_TOKEN", id.to_uppercase()))
                .is_some_and(|v| !v.trim().is_empty())
            || cli_token(id).is_some_and(|s| !s.is_empty());
        providers.push(json!({
            "id": id,
            "repositories": repositories,
            "credential": {
                "found": found,
                "login": text(&auth[id]["login"])
            }
        }));
    }
    Ok(json!({"providers": providers, "githubDevice": device::client_id().is_some()}))
}

fn list_connections(args: &Args) -> Result<()> {
    ensure!(args.params.is_empty(), "Informe apenas connections.");
    let saved = load("connections.json")?;
    let mut out = vec![];
    let mut failed = false;
    for id in IDS {
        let refs = saved_repositories(&saved, id)?;
        let (mut status, mut label) = if refs.is_empty() {
            ("not_configured", "sem repositórios")
        } else {
            ("configured", "salvo (não testado)")
        };
        let mut item = json!({"provider": id, "repositories": refs});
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
                "{id}: {}{}{}",
                tr(label),
                if refs.is_empty() {
                    String::new()
                } else {
                    format!(" · {}", refs.join(", "))
                },
                item["error"]
                    .as_str()
                    .map(|e| format!(" · {}", tr(e)))
                    .unwrap_or_default()
            );
        }
        out.push(item);
    }
    if args.json {
        println!("{}", serde_json::to_string_pretty(&out)?);
    }
    ensure!(!failed, "Falha ao verificar conexões.");
    Ok(())
}

pub fn configure(args: &Args) -> Result<()> {
    let action = args.command.as_str();
    if action == "connections" {
        return list_connections(args);
    }
    let id = args.params.first().context("Informe o provedor.")?;
    ensure!(
        action == "connect" || args.params.len() == 1,
        "Parâmetros inválidos."
    );
    let refs = &args.params[1..];
    let result = settings(action, &json!({"provider": id, "repositories": refs}))?;
    match action {
        "discover" if args.json => {
            println!("{}", serde_json::to_string_pretty(&result["repositories"])?)
        }
        "discover" => {
            print_discovered(id, items(&result["repositories"]));
        }
        "logout" => println!(
            "{id}: {}",
            tr(
                "token salvo pelo dashboard apagado deste computador. Os repositórios continuam salvos."
            )
        ),
        "disconnect" => println!(
            "{id}: {} diffround logout {id}.",
            tr(
                "removido deste perfil local. O token não foi alterado; para apagar um token salvo, use"
            )
        ),
        _ => println!(
            "{id}: {} {}.\n{}",
            tr("leitura verificada em"),
            refs.join(", "),
            tr("Abra o painel com diffround serve ou veja a fila com diffround inbox.")
        ),
    }
    Ok(())
}

pub fn configured() -> Result<bool> {
    let saved = load("connections.json")?;
    Ok(IDS.iter().any(|id| saved.get(*id).is_some()))
}

fn print_discovered(id: &str, found: &[Value]) {
    if found.is_empty() {
        println!(
            "{id}: {}",
            tr("nenhum PR aberto seu ou pedido de revisão encontrado.")
        )
    } else {
        for row in found {
            println!(
                "{}  {} {} · {} {}",
                text(&row["repo"]),
                row["authored"],
                tr("PRs seus"),
                row["review"],
                tr("pedidos de revisão")
            )
        }
        println!(
            "\n{}: diffround connect {id} {}",
            tr("Para acompanhar"),
            found
                .iter()
                .take(5)
                .map(|r| text(&r["repo"]))
                .collect::<Vec<_>>()
                .join(" ")
        );
    }
}
