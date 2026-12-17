use anyhow::{Result, bail, ensure};
use clap::Parser;
use diffround_core::{
    Filters, Snapshot,
    snapshot::{MAX_BYTES, normalize},
};
use serde_json::{Value, json};
use std::io::Read;

mod agents;
mod marks;
mod mcp;
mod providers;
#[cfg(feature = "dashboard")]
mod server;
#[cfg(feature = "dashboard")]
mod terminal;
mod watch;

/// DiffRound · Sua fila de revisão
#[derive(Parser, Debug, Clone, Default)]
#[command(
    version,
    after_help = "Comandos: list, next, inbox, active, approved, review, releases, mine, metrics, context, brief, explain, open, prompt, watch, trophies, mcp, connect, connections, discover, disconnect, logout, serve, start"
)]
struct Args {
    #[arg(default_value = "list")]
    command: String,
    params: Vec<String>,
    #[arg(long)]
    input: Option<String>,
    #[arg(long,conflicts_with_all=["input","github","gitlab","bitbucket"])]
    demo: bool,
    #[arg(long)]
    github: Vec<String>,
    #[arg(long)]
    gitlab: Vec<String>,
    #[arg(long)]
    bitbucket: Vec<String>,
    #[arg(long)]
    public: bool,
    #[arg(long)]
    viewer: Option<String>,
    #[arg(long, default_value_t = 20)]
    limit: usize,
    #[arg(long, default_value = "")]
    repo: String,
    #[arg(long, default_value = "")]
    stack: String,
    #[arg(long, default_value = "")]
    lane: String,
    #[arg(long, default_value = "")]
    query: String,
    #[arg(long, default_value = "")]
    origin: String,
    #[arg(long)]
    json: bool,
    #[arg(long)]
    check: bool,
    #[arg(long)]
    file: Option<String>,
    #[arg(long)]
    dir: Option<String>,
    #[arg(long)]
    agent: Option<String>,
    #[arg(long)]
    explain: bool,
    #[arg(long)]
    once: bool,
    #[arg(long)]
    new: bool,
    #[arg(long)]
    reviews: bool,
    #[arg(long)]
    interval: Option<String>,
    #[arg(long)]
    timeout: Option<String>,
    #[arg(long)]
    open: bool,
    #[arg(long)]
    port: Option<u16>,
}
impl Args {
    fn connected(&self) -> bool {
        !self.demo && self.input.is_none()
    }
    fn source(&self) -> &str {
        if self.demo {
            "fictional-offline-demo"
        } else if self.input.is_some() {
            "local-json"
        } else {
            "live"
        }
    }
    fn filters(&self) -> Filters {
        Filters {
            repo: self.repo.clone(),
            stack: self.stack.clone(),
            origin: self.origin.clone(),
            lane: self.lane.clone(),
            query: self.query.clone(),
        }
    }
}
fn load(a: &Args) -> Result<Snapshot> {
    let raw = if a.demo {
        serde_json::from_str(include_str!("../demo.json"))?
    } else if let Some(path) = &a.input {
        let mut bytes = Vec::new();
        ensure!(
            std::fs::metadata(path)?.is_file(),
            "Informe um arquivo de snapshot."
        );
        std::fs::File::open(path)?
            .take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)?;
        ensure!(
            bytes.len() <= MAX_BYTES as usize,
            "Snapshot maior que 5 MiB."
        );
        serde_json::from_slice(&bytes)?
    } else {
        providers::read(a)?
    };
    if let Some(warnings) = raw["sync"]["warnings"].as_array() {
        for warning in warnings.iter().filter_map(Value::as_str) {
            eprintln!("{warning}");
        }
    }
    normalize(&raw).map_err(anyhow::Error::msg)
}
fn rows(a: &Args, snapshot: &Snapshot) -> Result<Vec<Value>> {
    let local = if a.connected() {
        marks::read(snapshot)?
    } else {
        json!({})
    };
    diffround_core::workspace::rows(snapshot, &a.filters(), &local).map_err(anyhow::Error::msg)
}

mod output;
fn run(mut a: Args) -> Result<()> {
    let direct = !(a.github.is_empty() && a.gitlab.is_empty() && a.bitbucket.is_empty());
    ensure!(
        !direct || a.input.is_none(),
        "Escolha --input ou conectores diretos, nunca os dois."
    );
    ensure!(
        direct || (!a.public && a.viewer.is_none()),
        "Estas opções exigem um conector."
    );
    ensure!(
        (1..=20).contains(&a.limit),
        "O limite deve ficar entre 1 e 20 mudanças, por repositório."
    );
    let cmd = a.command.as_str();
    ensure!(
        matches!(cmd, "serve" | "start") || (!a.open && a.port.is_none()),
        "--open e --port são opções de serve."
    );
    ensure!(
        cmd == "watch"
            || (!a.once && !a.new && !a.reviews && a.interval.is_none() && a.timeout.is_none()),
        "Opção exclusiva de watch."
    );
    ensure!(
        cmd == "open" || (!a.explain && a.agent.is_none() && a.dir.is_none()),
        "Opção exclusiva de open."
    );
    ensure!(
        a.lane.is_empty()
            || (matches!(cmd, "list" | "next")
                && matches!(a.lane.as_str(), "first" | "again" | "author" | "other")),
        "Fila inválida."
    );
    match cmd {
        "connect" | "connections" | "disconnect" | "logout" | "discover" => {
            return providers::configure(&a);
        }
        "prompt" => return agents::run(&a, None, &[]),
        "trophies" => return marks::show(a.json),
        "serve" | "start" => {
            #[cfg(feature = "dashboard")]
            return server::run(a);
            #[cfg(not(feature = "dashboard"))]
            bail!("Dashboard indisponível nesta instalação.")
        }
        "mcp" => return mcp::run(&a),
        "watch" => return watch::run(&a),
        "context" | "explain" | "brief" | "open" | "inbox" => {}
        "list" | "next" | "mine" | "active" | "approved" | "review" | "releases" | "metrics"
            if a.params.is_empty() => {}
        _ => bail!("Comando inválido. Consulte diffround --help."),
    }
    if !direct && a.connected() && !providers::configured()? {
        a.demo = true
    }
    let data = load(&a)?;
    if matches!(cmd, "list" | "next") {
        return output::list(&a, &data);
    }
    let items = rows(&a, &data)?;
    match cmd {
        "context" | "brief" | "explain" | "open" => agents::run(&a, Some(&data), &items),
        "inbox" => output::inbox(&a, &data, &items),
        _ => output::view(&a, &data, &items),
    }
}
fn main() {
    if let Err(e) = run(Args::parse()) {
        eprintln!("{e}");
        std::process::exit(1)
    }
}
