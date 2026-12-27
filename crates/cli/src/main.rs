use anyhow::{Result, bail, ensure};
use clap::{CommandFactory, FromArgMatches, Parser};
use diffround_core::i18n::{self, tr};
use diffround_core::{
    Filters, Snapshot,
    snapshot::{MAX_BYTES, normalize},
};
use serde_json::{Value, json};
use std::io::{self, IsTerminal, Read};

mod agents;
mod marks;
mod mcp;
mod output;
mod providers;
#[cfg(feature = "dashboard")]
mod server;
mod system_language;
#[cfg(feature = "dashboard")]
mod terminal;
mod watch;

/// DiffRound · Your review queue
#[derive(Parser, Debug, Clone, Default)]
#[command(
    version,
    after_help = "Commands: list, next, inbox, active, approved, review, releases, mine, metrics, context, brief, explain, open, prompt, watch, trophies, mcp, connect, connections, discover, disconnect, logout, serve, start"
)]
struct Args {
    /// Display language (overrides DIFFROUND_LANG and system settings)
    #[arg(long, value_parser = ["en", "pt-BR"])]
    lang: Option<String>,
    #[arg(default_value = "list")]
    command: String,
    params: Vec<String>,
    #[arg(long)]
    input: Option<String>,
    #[arg(long, conflicts_with_all = ["input", "github", "gitlab", "bitbucket"])]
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
    fn has_direct_connectors(&self) -> bool {
        !self.github.is_empty() || !self.gitlab.is_empty() || !self.bitbucket.is_empty()
    }

    fn validate(&self) -> Result<()> {
        if self.has_direct_connectors() {
            ensure!(
                self.input.is_none(),
                "Escolha --input ou conectores diretos, nunca os dois."
            );
        } else {
            ensure!(
                !self.public && self.viewer.is_none(),
                "Estas opções exigem um conector."
            );
        }
        ensure!(
            (1..=20).contains(&self.limit),
            "O limite deve ficar entre 1 e 20 mudanças, por repositório."
        );

        let command = self.command.as_str();
        if self.open || self.port.is_some() {
            ensure!(
                matches!(command, "serve" | "start"),
                "--open e --port são opções de serve."
            );
        }
        if self.once
            || self.new
            || self.reviews
            || self.interval.is_some()
            || self.timeout.is_some()
        {
            ensure!(command == "watch", "Opção exclusiva de watch.");
        }
        if self.explain || self.agent.is_some() || self.dir.is_some() {
            ensure!(command == "open", "Opção exclusiva de open.");
        }
        if !self.lane.is_empty() {
            ensure!(
                matches!(command, "list" | "next")
                    && matches!(self.lane.as_str(), "first" | "again" | "author" | "other"),
                "Fila inválida."
            );
        }
        Ok(())
    }
}

fn read_snapshot_file(path: &str) -> Result<Value> {
    ensure!(
        std::fs::metadata(path)?.is_file(),
        "Informe um arquivo de snapshot."
    );
    // Read one extra byte so an oversized file cannot look like valid, truncated JSON.
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() <= MAX_BYTES as usize,
        "Snapshot maior que 5 MiB."
    );
    Ok(serde_json::from_slice(&bytes)?)
}

fn load(args: &Args) -> Result<Snapshot> {
    let raw = if args.demo {
        serde_json::from_str(include_str!("../demo.json"))?
    } else if let Some(path) = &args.input {
        read_snapshot_file(path)?
    } else {
        providers::read(args)?
    };
    normalize_snapshot(raw, args.input.is_some())
}

// Network I/O stays cancellable. File access, parsing and normalization can
// be expensive for large snapshots, so keep them off the runtime workers.
async fn load_async(args: &Args) -> Result<(Snapshot, bool)> {
    if !args.connected() {
        let args = args.clone();
        let snapshot = tokio::task::spawn_blocking(move || load(&args)).await??;
        return Ok((snapshot, false));
    }
    let raw = providers::read_async(args).await?;
    let partial = raw["sync"]["failedProviders"]
        .as_array()
        .is_some_and(|failed| !failed.is_empty());
    let snapshot = tokio::task::spawn_blocking(move || normalize_snapshot(raw, false)).await??;
    Ok((snapshot, partial))
}

fn normalize_snapshot(raw: Value, imported: bool) -> Result<Snapshot> {
    if let Some(warnings) = raw["sync"]["warnings"].as_array() {
        for warning in warnings.iter().filter_map(Value::as_str) {
            // Imported text belongs to the snapshot, even when it matches a translation key.
            if imported {
                eprintln!("{warning}");
            } else {
                eprintln!("{}", tr(warning));
            }
        }
    }
    normalize(&raw).map_err(anyhow::Error::msg)
}

fn rows(args: &Args, snapshot: &Snapshot) -> Result<Vec<Value>> {
    let local_marks = if args.connected() {
        marks::read(snapshot)?
    } else {
        json!({})
    };
    diffround_core::workspace::rows(snapshot, &args.filters(), &local_marks)
        .map_err(anyhow::Error::msg)
}

fn run(args: Args) -> Result<()> {
    args.validate()?;
    match args.command.as_str() {
        "connect" | "connections" | "disconnect" | "logout" | "discover" => {
            providers::configure(&args)
        }
        "prompt" => agents::run(&args, None, &[]),
        "trophies" => marks::show(args.json),
        "serve" | "start" => {
            #[cfg(feature = "dashboard")]
            return server::run(args);
            #[cfg(not(feature = "dashboard"))]
            bail!("Dashboard indisponível nesta instalação.")
        }
        "mcp" => mcp::run(&args),
        "watch" => watch::run(&args),
        "context" | "explain" | "brief" | "open" | "inbox" => run_queue_command(args),
        "list" | "next" | "mine" | "active" | "approved" | "review" | "releases" | "metrics"
            if args.params.is_empty() =>
        {
            run_queue_command(args)
        }
        _ => bail!("Comando inválido. Consulte diffround --help."),
    }
}

fn run_queue_command(mut args: Args) -> Result<()> {
    // Only one-shot queue commands fall back to the demo on an empty profile.
    if !args.has_direct_connectors() && args.connected() && !providers::configured()? {
        args.demo = true;
    }
    // Keep piped output, JSON and the MCP protocol free of progress messages.
    if args.connected() && !args.json && io::stderr().is_terminal() {
        eprintln!("{}", tr("Atualizando a fila de revisão…"));
    }
    let snapshot = load(&args)?;
    let command = args.command.as_str();
    if matches!(command, "list" | "next") {
        return output::list(&args, &snapshot);
    }

    let items = rows(&args, &snapshot)?;
    match command {
        "context" | "brief" | "explain" | "open" => agents::run(&args, Some(&snapshot), &items),
        "inbox" => output::inbox(&args, &snapshot, &items),
        "metrics" => output::metrics(&args, &snapshot, &items),
        _ => output::view(&args, &items),
    }
}

fn render_help(mut command: clap::Command) -> String {
    if i18n::language() != "pt-BR" {
        return command.render_help().to_string();
    }

    command = command
        .about("DiffRound · Sua fila de revisão")
        .mut_arg("lang", |arg| {
            arg.help("Idioma (substitui DIFFROUND_LANG e as configurações do sistema)")
        })
        .mut_arg("help", |arg| arg.help("Mostrar ajuda"));
    command
        .render_help()
        .to_string()
        .replace("Commands:", "Comandos:")
        .replace("Usage:", "Uso:")
        .replace("Options:", "Opções:")
        .replace("Arguments:", "Argumentos:")
        .replace("Print version", "Mostrar versão")
        .replace("possible values:", "valores possíveis:")
        .replace("default:", "padrão:")
}

fn main() {
    // Defer help until we know the language requested on the command line.
    let command = Args::command().disable_help_flag(true).arg(
        clap::Arg::new("help")
            .long("help")
            .short('h')
            .action(clap::ArgAction::SetTrue)
            .help("Print help"),
    );
    let matches = command.clone().get_matches();
    let args = Args::from_arg_matches(&matches).unwrap_or_else(|error| error.exit());
    i18n::init(args.lang.as_deref(), system_language::detect);
    if matches.get_flag("help") {
        println!("{}", render_help(command));
        return;
    }
    if let Err(error) = run(args) {
        eprintln!("{}", tr(&error.to_string()));
        std::process::exit(1);
    }
}
