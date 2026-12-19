//! The CLI and MCP share polling and round identity. Each caller supplies
//! its own cancellation, error handling, and delivery policy.
use crate::{Args, agents, load, output, rows};
use anyhow::{Result, ensure};
use diffround_core::i18n::tr;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    thread,
    time::{Duration, Instant},
};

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

    fn next_delay(&self, failures: u32, elapsed: Duration) -> Duration {
        // Double the interval on the first three failures. Never sleep over 15 minutes.
        let multiplier = 2_u64.pow(failures.min(3));
        let delay = Duration::from_secs((self.interval * multiplier).min(900));
        match self.timeout {
            Some(limit) => delay.min(Duration::from_secs(limit).saturating_sub(elapsed)),
            None => delay,
        }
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

    /// Returns true when the caller accepts a round, false on timeout or cancellation.
    pub fn wait(
        mut self,
        args: &Args,
        mut sleep: impl FnMut(Duration) -> bool,
        mut on_error: impl FnMut(anyhow::Error, u32),
        mut emit: impl FnMut(&Value, &str) -> Result<bool>,
    ) -> Result<bool> {
        let start = Instant::now();
        let mut failures = 0u32;
        loop {
            match load(args).and_then(|snapshot| rows(args, &snapshot)) {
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
            let delay = self.next_delay(failures, start.elapsed());
            if delay.is_zero() || !sleep(delay) {
                return Ok(false);
            }
        }
    }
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
    let found = poll.wait(
        args,
        |delay| {
            thread::sleep(delay);
            true
        },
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
    )?;
    if found {
        return Ok(());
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
    fn backoff_respects_polling_cap_and_remaining_time() -> Result<()> {
        let mut poll = Poll::from_args(&Args::default())?;
        assert_eq!(poll.next_delay(0, Duration::ZERO), Duration::from_secs(120));
        assert_eq!(poll.next_delay(1, Duration::ZERO), Duration::from_secs(240));
        assert_eq!(poll.next_delay(4, Duration::ZERO), Duration::from_secs(900));
        poll.timeout = Some(30);
        assert_eq!(
            poll.next_delay(2, Duration::from_secs(25)),
            Duration::from_secs(5)
        );
        assert_eq!(poll.next_delay(2, Duration::from_secs(31)), Duration::ZERO);
        Ok(())
    }
}
