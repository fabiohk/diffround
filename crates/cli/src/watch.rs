//! The CLI and MCP share polling and round identity. Each caller supplies
//! its own cancellation, error handling, and delivery policy.
use crate::{Args, agents, load_async, output, rows};
use anyhow::{Result, ensure};
use diffround_core::i18n::tr;
use serde_json::{Value, json};
use std::{collections::HashSet, time::Duration};

fn parse_seconds(raw: &str) -> Option<u64> {
    let value = raw.trim();
    let (digits, multiplier) = match value.as_bytes().last()? {
        b'h' => (&value[..value.len() - 1], 3600),
        b'm' => (&value[..value.len() - 1], 60),
        b's' => (&value[..value.len() - 1], 1),
        _ => (value, 1),
    };
    if digits.len() > 6 || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    Some(digits.parse::<u64>().ok()? * multiplier)
}

// Author actions can change without a new commit, for example when CI finishes.
fn round_token(row: &Value) -> String {
    let head = row["head"]
        .as_str()
        .filter(|sha| !sha.is_empty())
        .unwrap_or("?");
    let id = row["key"].as_str().unwrap_or_default();
    if row["yours"] == true {
        let step = row["step"]["kind"].as_str().unwrap_or_default();
        format!("{id}@{head}:{step}")
    } else {
        format!("{id}@{head}")
    }
}

pub(crate) struct Poll {
    pub interval: u64,
    pub timeout: Option<u64>,
    pub reviews: bool,
    /// With --new, remember the first successful batch without emitting it.
    pub fresh: bool,
    pub seen: HashSet<String>,
}

impl Poll {
    fn from_args(args: &Args) -> Result<Self> {
        let interval = parse_seconds(args.interval.as_deref().unwrap_or("120")).unwrap_or(0);
        ensure!(
            (30..=3600).contains(&interval),
            "--interval vai de 30s a 1h, como 90, 2m ou 15m."
        );
        let timeout = args
            .timeout
            .as_deref()
            .map(|raw| parse_seconds(raw).unwrap_or(0));
        ensure!(
            timeout.is_none_or(|seconds| (1..=86400).contains(&seconds)),
            "--timeout vai de 1s a 24h, como 30m ou 2h."
        );
        Ok(Self {
            interval,
            timeout,
            seen: HashSet::new(),
            fresh: args.new,
            reviews: args.reviews,
        })
    }

    fn next_delay(&self, failures: u32) -> Duration {
        // Double the interval on the first three failures. Never sleep over 15 minutes.
        let multiplier = 2_u64.pow(failures.min(3));
        Duration::from_secs((self.interval * multiplier).min(900))
    }

    fn process_batch(
        &mut self,
        batch: &[Value],
        emit: &mut impl FnMut(&Value, &str) -> Result<bool>,
    ) -> Result<bool> {
        for row in batch {
            if row["section"] != "now" || (self.reviews && row["yours"] == true) {
                continue;
            }
            let token = round_token(row);
            let first_seen = self.seen.insert(token.clone());
            if self.fresh || !first_seen {
                continue;
            }
            if emit(row, &token)? {
                return Ok(true);
            }
        }
        self.fresh = false;
        Ok(false)
    }

    /// One deadline covers provider reads, retries and sleeps. Dropping the
    /// future on Ctrl+C or MCP cancellation also drops the active request.
    pub async fn wait(
        mut self,
        args: &Args,
        mut on_error: impl FnMut(anyhow::Error, u32),
        mut emit: impl FnMut(&Value, &str) -> Result<bool>,
    ) -> Result<bool> {
        let limit = self.timeout.map(Duration::from_secs);
        let polling = async {
            let mut failures = 0u32;
            loop {
                match load_batch(args).await {
                    Ok(batch) => {
                        failures = 0;
                        if self.process_batch(&batch, &mut emit)? {
                            return Ok(true);
                        }
                    }
                    Err(error) => {
                        failures = failures.saturating_add(1);
                        on_error(error, failures);
                    }
                }
                tokio::time::sleep(self.next_delay(failures)).await;
            }
        };
        match limit {
            Some(limit) => tokio::time::timeout(limit, polling)
                .await
                .unwrap_or(Ok(false)),
            None => polling.await,
        }
    }
}

async fn load_batch(args: &Args) -> Result<Vec<Value>> {
    let (snapshot, _) = load_async(args).await?;
    let args = args.clone();
    tokio::task::spawn_blocking(move || rows(&args, &snapshot)).await?
}

pub fn event(row: &Value, token: &str, prompt_field: &str) -> Result<Value> {
    let mut event = json!({
        "round": token,
        "id": row["key"],
        "group": row["group"],
        "title": row["title"],
        "reason": row["reason"],
        "ci": row["ci"],
    });
    if row["group"] == "mine" {
        event["authorStep"] = json!({
            "kind": row["step"]["kind"],
            "text": row["step"]["text"],
        });
    } else {
        event[prompt_field] = json!(agents::brief(row, false)?);
    }
    Ok(event)
}

fn print_watch_settings(poll: &Poll) {
    let baseline = if poll.fresh {
        "Esperando a próxima rodada de revisão."
    } else {
        "Esperando a próxima rodada de revisão, começando pelo que já está em Agora."
    };
    let period = if poll.interval.is_multiple_of(60) {
        format!("{} min", poll.interval / 60)
    } else {
        format!("{} s", poll.interval)
    };
    eprintln!(
        "{} {}",
        tr(baseline),
        tr(&format!("Confere a cada {period}. Ctrl+C para parar."))
    );
}

fn timestamp() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn print_round(args: &Args, row: &Value, token: &str) -> Result<()> {
    if args.json {
        let mut message = event(row, token, "brief")?;
        message["event"] = json!("round");
        message["at"] = json!(timestamp());
        message["head"] = row["head"].clone();
        println!("{message}");
        return Ok(());
    }

    let label = tr(match row["group"].as_str() {
        Some("mine") => "Seu PR pede você",
        Some("returning") => "Voltou pra você",
        _ => "Revisão nova pra você",
    });
    let id = row["key"].as_str().unwrap_or_default();
    let next_action = if row["group"] == "mine" {
        tr(row["step"]["text"].as_str().unwrap_or_default())
    } else {
        format!("diffround open {id}")
    };
    let title = output::title(args, row["title"].as_str().unwrap_or_default());
    println!("{label}  {id}  {title}\n  {next_action}");
    Ok(())
}

pub fn run(args: &Args) -> Result<()> {
    let poll = Poll::from_args(args)?;
    if !args.json {
        print_watch_settings(&poll);
    }
    let polling = poll.wait(
        args,
        |error, failures| {
            let retry = tr(&format!(
                "Não consegui ler as origens agora ({failures}ª vez seguida). Tento de novo em instantes."
            ));
            eprintln!("{retry} {}", tr(&error.to_string()));
        },
        |row, token| {
            print_round(args, row, token)?;
            Ok(args.once)
        },
    );
    // The CLI owns this runtime. MCP polls use the host's shared runtime.
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let outcome = runtime.block_on(async {
        tokio::select! {
            result = polling => result.map(Some),
            interrupted = tokio::signal::ctrl_c() => {
                interrupted?;
                Ok(None)
            }
        }
    })?;
    match outcome {
        None => std::process::exit(130),
        Some(true) => return Ok(()),
        Some(false) => {}
    }
    if args.json {
        println!("{}", json!({ "event": "timeout", "at": timestamp() }));
    } else {
        println!("{}", tr("Nenhuma rodada nova no tempo pedido."));
    }
    std::process::exit(2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn durations() {
        for (raw, expected) in [("90", 90), ("30s", 30), ("5m", 300), ("2h", 7200)] {
            assert_eq!(parse_seconds(raw), Some(expected));
        }
        for raw in ["", "1ms", "1000000", "2.5m", "+1", "h"] {
            assert_eq!(parse_seconds(raw), None);
        }
    }

    #[test]
    fn round_identity() {
        let mut row = json!({ "key": "x", "head": "a" });
        assert_eq!(round_token(&row), "x@a");
        row["yours"] = json!(true);
        row["step"] = json!({ "kind": "ci" });
        assert_eq!(round_token(&row), "x@a:ci");
    }

    #[test]
    fn new_only_skips_existing_rounds_and_reports_each_new_head_once() -> Result<()> {
        let mut poll = Poll::from_args(&Args {
            new: true,
            ..Args::default()
        })?;
        let mut batch = [json!({ "section": "now", "key": "x", "head": "a" })];
        let mut tokens = Vec::new();
        let mut emit = |_: &Value, token: &str| {
            tokens.push(token.to_owned());
            Ok(false)
        };
        poll.process_batch(&batch, &mut emit)?;
        poll.process_batch(&batch, &mut emit)?;
        batch[0]["head"] = json!("b");
        poll.process_batch(&batch, &mut emit)?;
        poll.process_batch(&batch, &mut emit)?;
        assert_eq!(tokens, ["x@b"]);
        Ok(())
    }

    #[test]
    fn backoff_respects_polling_cap() -> Result<()> {
        let poll = Poll::from_args(&Args::default())?;
        assert_eq!(poll.next_delay(0), Duration::from_secs(120));
        assert_eq!(poll.next_delay(1), Duration::from_secs(240));
        assert_eq!(poll.next_delay(4), Duration::from_secs(900));
        Ok(())
    }

    #[tokio::test]
    async fn watch_timeout_interrupts_the_initial_sleep() -> Result<()> {
        let args = Args {
            demo: true,
            new: true,
            timeout: Some("1".into()),
            ..Args::default()
        };
        let poll = Poll::from_args(&args)?;
        let pending = poll.wait(
            &args,
            |error, _| panic!("{error}"),
            |_, _| panic!("baseline emitted"),
        );
        let found = tokio::time::timeout(Duration::from_secs(3), pending).await??;
        assert!(!found);
        Ok(())
    }
}
