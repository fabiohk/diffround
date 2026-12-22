//! Loopback-only dashboard. No browser-supplied command, host or path is executed.
use super::{Args, agents, load, marks, providers, rows, terminal};
use anyhow::{Context, Result, bail, ensure};
use axum::{
    Json, Router,
    extract::{Request, State},
    http::{HeaderValue, Method, StatusCode},
    response::{Html, IntoResponse, Response},
};
use diffround_core::i18n::{language, tr};
use diffround_core::{
    Snapshot,
    snapshot::{MAX_BYTES, normalize},
    workspace,
};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
mod refresh;

include!(concat!(env!("OUT_DIR"), "/assets.rs"));

struct Session {
    args: Args,
    data: Option<Snapshot>,
    imported: bool,
    local: Value,
    history: Value,
    prompts: Value,
    revision: u64,
    refresh: Option<refresh::Refresh>,
    sync_error: Option<Value>,
    partial: bool,
}

impl Session {
    fn live(&self) -> bool {
        !self.imported && self.args.connected()
    }

    fn new(args: Args) -> Self {
        Self {
            args,
            data: None,
            local: json!({}),
            history: Value::Null,
            prompts: json!({"review":"","explain":""}),
            imported: false,
            revision: 0,
            refresh: None,
            sync_error: None,
            partial: false,
        }
    }

    fn replace_source(&mut self, data: Option<Snapshot>, imported: bool) {
        self.cancel_refresh();
        self.data = data;
        self.imported = imported;
        self.local = json!({});
        self.history = Value::Null;
        self.partial = false;
        self.sync_error = None;
    }

    fn items(&self) -> Result<Vec<Value>> {
        let Some(data) = &self.data else {
            return Ok(vec![]);
        };
        if self.live() {
            rows(&self.args, data)
        } else {
            workspace::rows(data, &self.args.filters(), &self.local).map_err(anyhow::Error::msg)
        }
    }

    fn preferences(&self) -> Result<Value> {
        if self.live() {
            agents::read_prompts()
        } else {
            Ok(self.prompts.clone())
        }
    }

    fn export(&self) -> Result<Value> {
        let data = self
            .data
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("Sem dados."))?;
        let mut viewers = json!({});
        let mut prs = vec![];
        for change in &data.prs {
            viewers[&change.instance] = json!(change.viewer);
            let mut entry = json!(change);
            let fields = entry.as_object_mut().unwrap();
            for key in ["instance", "viewer", "repo"] {
                fields.remove(key);
            }
            entry["capabilities"] = json!({
                "reviews": change.reviews_complete,
                "commitAncestry": !change.linear_commits.is_empty()
            });
            prs.push(entry);
        }
        Ok(json!({
            "schemaVersion": 1,
            "viewer": data.viewer,
            "viewers": viewers,
            "asOf": data.as_of,
            "prs": prs
        }))
    }

    fn payload(&mut self) -> Result<Value> {
        let mut rows = self.items()?;
        for row in &mut rows {
            row["releaseChecklist"] = workspace::checklist(row);
        }
        let mode = if self.imported || self.args.input.is_some() {
            "Snapshot local"
        } else if self.args.demo {
            "Demo com dados fictícios"
        } else if self.data.is_none() {
            "Sem conexões"
        } else {
            "Conectores · Só leitura"
        };
        let trophies = if !self.live() {
            marks::simulate(&mut self.history, &rows, None)
        } else if self.data.is_some() && !self.partial {
            marks::trophies(&rows, None)?
        } else {
            marks::status()?
        };
        Ok(json!({
            "refreshing": self.refresh.is_some(),
            "syncFailed": self.sync_error.is_some(),
            "syncError": self.sync_error,
            "partial": self.partial,
            "revision": self.revision,
            "rows": rows,
            "mode": mode,
            "prompts": self.preferences()?,
            "trophies": trophies
        }))
    }

    fn simulate_commit(&mut self) -> Result<()> {
        ensure!(self.args.demo && !self.imported, "Fora da demonstração.");
        let mut demo: Value = serde_json::from_str(include_str!("../demo.json"))?;
        demo["asOf"] = json!("2026-12-08T16:00:00Z");
        for change in demo["prs"].as_array_mut().context("Sem dados.")? {
            if change["identity"]["project"] == "atlas/infra" && change["number"] == 16 {
                change["head"] = json!("b");
                change["linearCommits"] = json!(["a", "b"]);
                change["ci"] = json!("passed");
            }
        }
        self.data = Some(normalize(&demo).map_err(anyhow::Error::msg)?);
        Ok(())
    }

    fn save_prompts(&mut self, prompts: Value) -> Result<Value> {
        if self.live() {
            return agents::write_prompts(prompts);
        }
        self.prompts = agents::validate(prompts)?;
        Ok(self.prompts.clone())
    }

    fn launch_agent(&self, row: &Value, body: &Value, open_terminal: bool) -> Result<Value> {
        let lang = body["lang"].as_str().unwrap_or_else(|| language());
        let target = body["target"].as_str().unwrap_or_default();
        let folder = body["folder"].as_str().unwrap_or_default();
        let prompt =
            agents::with_prompts(row, body["explain"] == true, &self.preferences()?, lang)?;
        let mut launch = agents::launch(
            target,
            &prompt,
            folder,
            row["repo"].as_str().context("Mudança ausente.")?,
            row["identity"]["provider"]
                .as_str()
                .context("Mudança ausente.")?,
            lang,
        )?;

        // Only the terminal endpoint can execute a validated launch, and only for the current head.
        if open_terminal {
            ensure!(
                self.live() && body["head"] == row["head"],
                "Confirme a revisão atual."
            );
            terminal::open(target, folder, &prompt)?;
        }
        launch["prompt"] = json!(prompt);
        Ok(launch)
    }

    fn mark_review(&mut self, row: &Value, items: &[Value], action: &str) -> Result<()> {
        let (flag, enabled) = match action {
            "take" => ("taken", true),
            "return" => ("taken", false),
            "hide" => ("hidden", true),
            "restore" => ("hidden", false),
            _ => bail!("Ação inválida."),
        };
        if action == "take" {
            ensure!(
                row["pending"] == true && row["hidden"] == false,
                "Mudança indisponível."
            );
        }
        if self.live() {
            marks::set(row, action)?;
            if action == "take" && !self.partial {
                marks::trophies(items, Some(row))?;
            }
        } else {
            let key = row["key"].as_str().context("Mudança ausente.")?;
            self.local[key][flag] = json!(enabled);
            if action == "take" {
                marks::simulate(&mut self.history, items, Some(row));
            }
        }
        Ok(())
    }

    fn api(&mut self, path: &str, body: Value) -> Result<Value> {
        match path {
            "rows" => return self.payload(),
            "cancel-refresh" => {
                self.cancel_refresh();
                return self.payload();
            }
            "import" => {
                let snapshot = normalize(&body).map_err(anyhow::Error::msg)?;
                self.replace_source(Some(snapshot), true);
            }
            "export" => return self.export(),
            "simulate" => self.simulate_commit()?,
            "prompts" => {
                let mut saved = self.save_prompts(body)?;
                self.revision += 1;
                saved["revision"] = json!(self.revision);
                return Ok(saved);
            }
            "mark" | "launch" | "context" | "terminal" => {
                let key = body["key"].as_str().unwrap_or_default();
                let items = self.items()?;
                let row = items
                    .iter()
                    .find(|row| row["key"] == key)
                    .context("Mudança ausente.")?;
                match path {
                    "context" => {
                        let source = if self.imported {
                            "local-json"
                        } else {
                            self.args.source()
                        };
                        return Ok(agents::context(
                            self.data.as_ref().context("Sem dados.")?,
                            row,
                            source,
                        ));
                    }
                    "mark" => {
                        self.mark_review(row, &items, body["action"].as_str().unwrap_or_default())?
                    }
                    _ => return self.launch_agent(row, &body, path == "terminal"),
                }
            }
            _ => bail!("Rota inválida."),
        }
        self.revision += 1;
        self.payload()
    }
}

#[derive(Clone)]
struct App {
    host: String,
    session: Arc<Mutex<Session>>,
    settings: Arc<Mutex<()>>,
}

impl App {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Session>> {
        self.session
            .lock()
            .map_err(|_| anyhow::anyhow!("Sessão encerrada."))
    }

    // Serialize profile writes separately. Discovery and login can make network
    // requests and must never hold the queue lock while doing so.
    fn connection_settings(&self, action: &str, body: &Value) -> Result<Value> {
        let _settings = self
            .settings
            .lock()
            .map_err(|_| anyhow::anyhow!("Sessão encerrada."))?;
        {
            let session = self.lock()?;
            ensure!(
                session.live() && !session.args.has_direct_connectors(),
                "Configuração local indisponível."
            );
        }
        let result = providers::settings(action, body)?;
        if matches!(action, "disconnect" | "logout" | "connect" | "login")
            || (action == "device-poll" && result["pending"] != true)
        {
            let mut session = self.lock()?;
            if session.live() {
                session.replace_source(None, false);
                session.revision += 1;
            }
        }
        Ok(result)
    }

    async fn dispatch(self, endpoint: String, body: Value) -> Result<Value> {
        if endpoint == "refresh" {
            let app = self.clone();
            let mut done = tokio::task::spawn_blocking(move || app.refresh()).await??;
            // Completion and cancellation both close the channel.
            let _ = done.changed().await;
            return tokio::task::spawn_blocking(move || self.lock()?.payload()).await?;
        }
        tokio::task::spawn_blocking(move || {
            if let Some(action) = endpoint.strip_prefix("connections/") {
                return self.connection_settings(action, &body);
            }
            self.lock()?.api(&endpoint, body)
        })
        .await?
    }
}

fn allowed_api_request(request: &Request, endpoint: &str) -> bool {
    let headers = request.headers();
    if headers
        .get("x-diffround-request")
        .is_none_or(|value| value != "1")
        || headers
            .get("sec-fetch-site")
            .is_some_and(|value| value != "same-origin")
    {
        return false;
    }
    if endpoint == "rows" {
        return request.method() == Method::GET;
    }
    let content_type = headers
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next());
    request.method() == Method::POST
        && headers.contains_key("origin")
        && content_type == Some("application/json")
}

async fn read_body(request: Request, endpoint: &str) -> Result<Value, StatusCode> {
    if request.method() == Method::GET {
        return Ok(Value::Null);
    }
    let limit = if endpoint == "import" {
        MAX_BYTES as usize
    } else {
        64 * 1024
    };
    let bytes = axum::body::to_bytes(request.into_body(), limit)
        .await
        .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
    serde_json::from_slice(&bytes).map_err(|_| StatusCode::BAD_REQUEST)
}

// Only expose known messages. Provider errors can contain request details.
fn public_error(status: Option<u16>) -> Value {
    let (code, message) = match status {
        Some(401 | 403) => (
            "access_denied",
            "Confira as credenciais e permissões da conexão.",
        ),
        Some(429) => (
            "rate_limited",
            "Limite do provedor atingido. Tente novamente mais tarde.",
        ),
        Some(500..=599) => (
            "provider_unavailable",
            "Provedor indisponível. Tente novamente mais tarde.",
        ),
        _ => ("action_failed", "Não foi possível concluir a ação."),
    };
    json!({"code":code, "error":tr(message)})
}

async fn route(State(app): State<App>, req: Request) -> Response {
    let headers = req.headers();
    let get = req.method() == Method::GET;
    let origin = format!("http://{}", app.host);
    if headers.get("host").is_none_or(|v| v != app.host.as_str())
        || headers.get("origin").is_some_and(|v| v != origin.as_str())
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let path = req.uri().path().to_owned();
    if get && path == "/" {
        return Html(INDEX).into_response();
    }
    if get && let Some((_, mime, file)) = ASSETS.iter().find(|(name, _, _)| *name == path) {
        return ([("content-type", *mime)], *file).into_response();
    }
    let Some(endpoint) = path.strip_prefix("/api/") else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !allowed_api_request(&req, endpoint) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let body = match read_body(req, endpoint).await {
        Ok(body) => body,
        Err(status) => return status.into_response(),
    };
    match app.dispatch(endpoint.to_owned(), body).await {
        Ok(result) => Json(result).into_response(),
        Err(error) => (
            StatusCode::BAD_REQUEST,
            Json(public_error(providers::http_status(&error))),
        )
            .into_response(),
    }
}

async fn headers(mut res: Response) -> Response {
    for (k, v) in [
        ("cache-control", "no-store"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        (
            "content-security-policy",
            "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'",
        ),
    ] {
        res.headers_mut().insert(k, HeaderValue::from_static(v));
    }
    res
}

pub fn run(args: Args) -> Result<()> {
    let open = args.open || args.command == "start";
    let port = args.port.unwrap_or(4782);
    let connected = args.connected();
    let mut session = Session::new(args);
    // Validate local files before announcing a URL. Network requests start
    // only after the listener is bound, so a slow provider cannot delay startup.
    if !connected {
        session.data = Some(load(&session.args)?);
    }
    tokio::runtime::Runtime::new()?.block_on(async move {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
        let host = listener.local_addr()?.to_string();
        let url = format!("http://{host}/");
        let state = App {
            host,
            session: Arc::new(Mutex::new(session)),
            settings: Arc::new(Mutex::new(())),
        };
        if connected {
            state.refresh()?;
        }
        let router = Router::new()
            .fallback(route)
            .with_state(state)
            .layer(axum::middleware::map_response(headers));
        println!("{} {url}", tr("DiffRound · abra"));
        if open {
            tokio::task::spawn_blocking(move || webbrowser::open(&url));
        }
        axum::serve(listener, router).await?;
        Ok(())
    })
}
