//! Loopback-only dashboard. No browser-supplied command, host or path is executed.
use super::*;
use axum::{
    Json, Router,
    extract::{Request, State},
    http::{HeaderValue, Method, StatusCode},
    response::{Html, IntoResponse, Response},
};
use diffround_core::i18n::{language, tr};
use std::sync::{Arc, Mutex};
include!(concat!(env!("OUT_DIR"), "/assets.rs"));

struct Session {
    args: Args,
    data: Option<Snapshot>,
    imported: bool,
    local: Value,
    history: Value,
    prompts: Value,
}
impl Session {
    fn live(&self) -> bool {
        !self.imported && self.args.connected()
    }
    fn refresh(&mut self) -> Result<()> {
        let a = &self.args;
        let configured = !a.github.is_empty()
            || !a.gitlab.is_empty()
            || !a.bitbucket.is_empty()
            || !a.connected()
            || providers::configured()?;
        self.data = if configured { Some(load(a)?) } else { None };
        self.imported = false;
        self.local = json!({});
        self.history = Value::Null;
        Ok(())
    }
    fn items(&self) -> Result<Vec<Value>> {
        let Some(data) = &self.data else {
            return Ok(vec![]);
        };
        if self.live() {
            rows(&self.args, data)
        } else {
            diffround_core::workspace::rows(data, &self.args.filters(), &self.local)
                .map_err(anyhow::Error::msg)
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
            let obj = entry.as_object_mut().unwrap();
            for k in ["instance", "viewer", "repo"] {
                obj.remove(k);
            }
            entry["capabilities"] = json!({"reviews":change.reviews_complete,"commitAncestry":!change.linear_commits.is_empty()});
            prs.push(entry);
        }
        Ok(
            json!({"schemaVersion":1,"viewer":data.viewer,"viewers":viewers,"asOf":data.as_of,"prs":prs}),
        )
    }
    fn payload(&mut self) -> Result<Value> {
        let mut rows = self.items()?;
        for row in &mut rows {
            row["releaseChecklist"] = diffround_core::workspace::checklist(row);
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
        let trophies = if self.live() && self.data.is_some() {
            marks::trophies(&rows, None)?
        } else {
            if self.live() {
                marks::status()?
            } else {
                marks::simulate(&mut self.history, &rows, None)
            }
        };
        Ok(json!({"rows":rows,"mode":mode,"prompts":self.preferences()?,"trophies":trophies}))
    }
    fn api(&mut self, path: &str, body: Value) -> Result<Value> {
        let key = body["key"].as_str().unwrap_or_default();
        match path {
            "rows" => (),
            "refresh" => self.refresh()?,
            "import" => {
                self.data = Some(normalize(&body).map_err(anyhow::Error::msg)?);
                self.imported = true;
                self.local = json!({});
                self.history = Value::Null;
            }
            "export" => return self.export(),
            "simulate" => {
                ensure!(self.args.demo && !self.imported, "Fora da demonstração.");
                let mut raw: Value = serde_json::from_str(include_str!("../demo.json"))?;
                raw["asOf"] = json!("2026-12-08T16:00:00Z");
                for p in raw["prs"].as_array_mut().unwrap() {
                    if p["identity"]["project"] == "atlas/infra" && p["number"] == 16 {
                        p["head"] = json!("b");
                        p["linearCommits"] = json!(["a", "b"]);
                        p["ci"] = json!("passed");
                    }
                }
                self.data = Some(normalize(&raw).map_err(anyhow::Error::msg)?);
            }
            "prompts" => {
                if self.live() {
                    return agents::write_prompts(body);
                }
                self.prompts = agents::validate(body)?;
                return Ok(self.prompts.clone());
            }
            "mark" | "launch" | "context" | "terminal" => {
                let items = self.items()?;
                let row = items
                    .iter()
                    .find(|p| p["key"] == key)
                    .ok_or_else(|| anyhow::anyhow!("Mudança ausente."))?;
                if path == "context" {
                    return Ok(agents::context(
                        self.data.as_ref().unwrap(),
                        row,
                        if self.imported {
                            "local-json"
                        } else {
                            self.args.source()
                        },
                    ));
                }
                if matches!(path, "launch" | "terminal") {
                    let lang = body["lang"].as_str().unwrap_or_else(|| language());
                    let prompt = agents::with_prompts(
                        row,
                        body["explain"] == true,
                        &self.preferences()?,
                        lang,
                    )?;
                    let mut launch = agents::launch(
                        body["target"].as_str().unwrap_or_default(),
                        &prompt,
                        body["folder"].as_str().unwrap_or_default(),
                        row["repo"].as_str().unwrap(),
                        row["identity"]["provider"].as_str().unwrap(),
                        lang,
                    )?;
                    if path == "terminal" {
                        ensure!(
                            self.live() && body["head"] == row["head"],
                            "Confirme a revisão atual."
                        );
                        super::terminal::open(
                            body["target"].as_str().unwrap_or_default(),
                            body["folder"].as_str().unwrap_or_default(),
                            &prompt,
                        )?;
                    }
                    launch["prompt"] = json!(prompt);
                    return Ok(launch);
                }
                let action = body["action"].as_str().unwrap_or_default();
                let (kind, set) = match action {
                    "take" => ("taken", true),
                    "return" => ("taken", false),
                    "hide" => ("hidden", true),
                    "restore" => ("hidden", false),
                    _ => bail!("Ação inválida."),
                };
                ensure!(
                    action != "take" || row["pending"] == true && row["hidden"] == false,
                    "Mudança indisponível."
                );
                if self.live() {
                    marks::set(row, action)?;
                    if action == "take" {
                        marks::trophies(&items, Some(row))?;
                    }
                } else {
                    self.local[key][kind] = json!(set);
                    if action == "take" {
                        marks::simulate(&mut self.history, &items, Some(row));
                    }
                }
            }
            _ => {
                if let Some(action) = path.strip_prefix("connections/") {
                    ensure!(
                        self.live()
                            && self.args.github.is_empty()
                            && self.args.gitlab.is_empty()
                            && self.args.bitbucket.is_empty(),
                        "Configuração local indisponível."
                    );
                    let result = providers::settings(action, &body)?;
                    if matches!(action, "disconnect" | "logout" | "connect") {
                        self.data = None;
                    }
                    return Ok(result);
                } else {
                    bail!("Rota inválida.")
                }
            }
        }
        self.payload()
    }
}

#[derive(Clone)]
struct App {
    host: String,
    session: Arc<Mutex<Session>>,
}
async fn route(State(app): State<App>, req: Request) -> Response {
    let h = req.headers();
    let get = req.method() == Method::GET;
    let origin = format!("http://{}", app.host);
    if h.get("host").is_none_or(|v| v != app.host.as_str())
        || h.get("origin").is_some_and(|v| v != origin.as_str())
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
    if h.get("x-diffround-request").is_none_or(|v| v != "1")
        || h.get("sec-fetch-site").is_some_and(|v| v != "same-origin")
        || (if endpoint == "rows" {
            !get
        } else {
            req.method() != Method::POST
                || !h.contains_key("origin")
                || h.get("content-type")
                    .and_then(|s| s.to_str().ok())
                    .is_none_or(|s| s.split(';').next() != Some("application/json"))
        })
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let body = if get {
        Value::Null
    } else {
        let Ok(bytes) = axum::body::to_bytes(
            req.into_body(),
            if endpoint == "import" {
                MAX_BYTES as usize
            } else {
                64 * 1024
            },
        )
        .await
        else {
            return StatusCode::PAYLOAD_TOO_LARGE.into_response();
        };
        let Ok(body) = serde_json::from_slice(&bytes) else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        body
    };
    let endpoint = endpoint.to_owned();
    match tokio::task::spawn_blocking(move || {
        app.session
            .lock()
            .map_err(|_| anyhow::anyhow!("Sessão encerrada."))?
            .api(&endpoint, body)
    })
    .await
    {
        Ok(Ok(result)) => Json(result).into_response(),
        _ => (
            StatusCode::BAD_REQUEST,
            Json(json!({"error":tr("Não foi possível concluir a ação.")})),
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
    let mut session = Session {
        args,
        data: None,
        local: json!({}),
        history: Value::Null,
        prompts: json!({"review":"","explain":""}),
        imported: false,
    };
    if let Err(e) = session.refresh() {
        if !session.args.connected()
            || !session.args.github.is_empty()
            || !session.args.gitlab.is_empty()
            || !session.args.bitbucket.is_empty()
        {
            return Err(e);
        }
        eprintln!(
            "{}",
            tr("Não foi possível sincronizar. Confira as conexões.")
        )
    }
    tokio::runtime::Runtime::new()?.block_on(async move {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
        let host = listener.local_addr()?.to_string();
        let url = format!("http://{host}/");
        let state = App {
            host,
            session: Arc::new(Mutex::new(session)),
        };
        let router = Router::new()
            .fallback(route)
            .with_state(state)
            .layer(axum::middleware::map_response(headers));
        println!("{} {url}", tr("DiffRound · abra"));
        if open {
            let _ = webbrowser::open(&url);
        }
        axum::serve(listener, router).await?;
        Ok(())
    })
}
