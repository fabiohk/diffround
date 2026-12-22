//! Read-only provider adapters. Provider responses never supply request origins.
use crate::Args;
use anyhow::{Context, Result, bail, ensure};
use futures_util::{StreamExt, TryStreamExt, stream};
use reqwest::Client;
use serde_json::{Value, json};
use std::{collections::HashMap, env, process::Command, time::Duration};
use tokio::sync::Semaphore;
mod changes;
mod device;
mod discovery;
mod profile;
#[cfg(test)]
mod sync_tests;

use diffround_core::i18n::tr;
pub use profile::directory;
use profile::{load, save, setting, validate_credential};

// Requests share a budget even if a background sync overlaps another caller.
// Hold the permit through body consumption to bound memory and provider load.
const REQUEST_LIMIT: usize = 6;
const REPOS_PER_PROVIDER: usize = 2;
const HISTORIES_PER_REPO: usize = 3;
static REQUESTS: Semaphore = Semaphore::const_new(REQUEST_LIMIT);
const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;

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
    #[cfg(test)]
    pending: Option<sync_tests::RequestChannel>,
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
            #[cfg(test)]
            pending: None,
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

    async fn get(&self, path: &str) -> Result<Value> {
        let _permit = REQUESTS.acquire().await?;
        #[cfg(test)]
        if let Some(map) = &self.fixtures {
            return map.get(path).cloned().context("unexpected route");
        }
        #[cfg(test)]
        if let Some(requests) = &self.pending {
            let (reply, response) = tokio::sync::oneshot::channel();
            requests
                .send((path.to_owned(), reply))
                .expect("test server closed");
            return Ok(response.await?);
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
        let mut response = request
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("Falha de rede em {}.", self.id))?;
        ensure!(
            response.status().is_success(),
            "{}: HTTP {}",
            self.id,
            response.status()
        );
        let mut bytes = vec![];
        while let Some(chunk) = response.chunk().await? {
            ensure!(bytes.len() + chunk.len() <= MAX_RESPONSE_BYTES);
            bytes.extend_from_slice(&chunk);
        }
        // Large commit histories can take longer to decode than a Tokio time slice.
        Ok(tokio::task::spawn_blocking(move || serde_json::from_slice(&bytes)).await??)
    }

    async fn viewer(&self) -> Result<String> {
        let me = self.get("/user").await?;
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

    async fn review_identity(&self, supplied: Option<&str>) -> Result<String> {
        let viewer = match supplied {
            Some(s) => s.trim().to_string(),
            None => self.viewer().await?,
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

// Keep one-shot CLI commands and the stdio MCP protocol synchronous at the
// boundary. All provider calls inside a single operation share the runtime.
fn block_on<T>(operation: impl Future<Output = Result<T>>) -> Result<T> {
    // Dashboard settings already execute on a blocking worker of the server runtime.
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        return handle.block_on(operation);
    }
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?
        .block_on(operation)
}

pub fn read(args: &Args) -> Result<Value> {
    block_on(read_async(args))
}

struct ProviderSnapshot {
    instance: String,
    viewer: String,
    changes: Vec<Value>,
    warnings: Vec<String>,
}

async fn fetch_provider(
    id: &'static str,
    projects: Vec<String>,
    args: &Args,
) -> Result<ProviderSnapshot> {
    // Profile reads and the optional gh/glab subprocess must not run on a
    // Tokio worker. Network requests after client setup are cancellable.
    let public = args.public;
    let provider = tokio::task::spawn_blocking(move || Provider::new(id, public)).await??;
    let viewer = provider.review_identity(args.viewer.as_deref()).await?;
    let mut changes = Vec::new();
    let mut warnings = Vec::new();
    let results = stream::iter(projects)
        .map(|repo| fetch_repository(&provider, repo, &viewer, args.limit))
        .buffered(REPOS_PER_PROVIDER)
        .try_collect::<Vec<_>>()
        .await?;
    for (repo_changes, repo_warnings) in results {
        changes.extend(repo_changes);
        warnings.extend(repo_warnings);
    }
    Ok(ProviderSnapshot {
        instance: format!("{id}@{}", provider.host()),
        viewer,
        changes,
        warnings,
    })
}

async fn fetch_repository(
    provider: &Provider<'_>,
    repo: String,
    viewer: &str,
    limit: usize,
) -> Result<(Vec<Value>, Vec<String>)> {
    let mut warnings = Vec::new();
    let changes = provider
        .changes(&repo, viewer, limit, &mut warnings)
        .await?;
    Ok((changes, warnings))
}

/// Fetch sources concurrently. Ordered buffers preserve configured provider,
/// repository and PR order regardless of which network requests finish first.
pub async fn read_async(args: &Args) -> Result<Value> {
    ensure!((1..=50).contains(&args.limit), "Limite inválido.");
    let options = args.clone();
    let refs = tokio::task::spawn_blocking(move || selected_projects(&options)).await??;
    // Invalid arguments are caller errors, not partial network failures.
    let sources = IDS
        .into_iter()
        .zip(refs)
        .filter(|(_, projects)| !projects.is_empty())
        .map(|(id, projects)| Ok((id, repos(id, &projects)?)))
        .collect::<Result<Vec<_>>>()?;
    let jobs = sources
        .into_iter()
        .map(|(id, projects)| async move { (id, fetch_provider(id, projects, args).await) })
        .collect::<Vec<_>>();
    let results = stream::iter(jobs)
        .buffered(IDS.len())
        .collect::<Vec<_>>()
        .await;
    combine(results, args.public)
}

fn combine(results: Vec<(&str, Result<ProviderSnapshot>)>, public: bool) -> Result<Value> {
    let mut prs = vec![];
    let mut viewers = json!({});
    let mut warnings = vec![];
    let mut first_viewer = None;
    let mut first_error = None;
    let mut failed_providers = Vec::new();
    for (id, result) in results {
        match result {
            Ok(source) => {
                first_viewer.get_or_insert_with(|| source.viewer.clone());
                viewers[source.instance] = json!(source.viewer);
                prs.extend(source.changes);
                warnings.extend(source.warnings);
            }
            Err(error) => {
                first_error.get_or_insert(error);
                failed_providers.push(id);
                warnings.push(format!("Não foi possível atualizar {id}."));
            }
        }
    }
    if first_viewer.is_none()
        && let Some(error) = first_error
    {
        return Err(error);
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
            "failedProviders": failed_providers,
            "publicOnly": public
        }
    }))
}

fn check(id: &str, projects: &[String]) -> Result<()> {
    let provider = Provider::new(id, false)?;
    block_on(async {
        let viewer = provider.viewer().await?;
        for repo in repos(id, projects)? {
            provider.changes(&repo, &viewer, 1, &mut vec![]).await?;
        }
        Ok(())
    })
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
        "discover" => {
            return Ok(json!({ "repositories": block_on(Provider::new(id, false)?.discover())? }));
        }
        "login" => {
            let token = text(&body["token"]).trim();
            let email = text(&body["email"]).trim();
            validate_credential(id, token, email)?;
            let mut provider = Provider::new(id, true)?;
            provider.token = token.to_string();
            provider.email = email.to_string();
            let login = block_on(provider.viewer())?;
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
