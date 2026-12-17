use crate::{Args, agents, load, rows};
use anyhow::{Result, ensure};
use diffround_core::i18n::tr;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    thread,
    time::{Duration, Instant},
};

fn seconds(raw: &str) -> Option<u64> {
    let s = raw.trim();
    let (factor, n) = match s.as_bytes().last()? {
        b'h' => (3600, &s[..s.len() - 1]),
        b'm' => (60, &s[..s.len() - 1]),
        b's' => (1, &s[..s.len() - 1]),
        _ => (1, s),
    };
    if n.len() > 6 || !n.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(n.parse::<u64>().ok()? * factor)
}

fn token(p: &Value) -> String {
    let head = p["head"].as_str().filter(|s| !s.is_empty()).unwrap_or("?");
    let mut key = format!("{}@{head}", p["key"].as_str().unwrap_or_default());
    if p["yours"] == true {
        key.push(':');
        key.push_str(p["step"]["kind"].as_str().unwrap_or_default())
    }
    key
}

pub(crate) struct Poll {
    pub interval: u64,
    pub timeout: Option<u64>,
    pub reviews: bool,
    pub fresh: bool,
    pub seen: HashSet<String>,
}

impl Poll {
    // A read failure must not consume the baseline or reset the seen set.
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
            match load(args).and_then(|s| rows(args, &s)) {
                Ok(batch) => {
                    failures = 0;
                    for p in batch {
                        if p["section"] != "now" || self.reviews && p["yours"] == true {
                            continue;
                        }
                        let key = token(&p);
                        if self.seen.insert(key.clone()) && !self.fresh && emit(&p, &key)? {
                            return Ok(true);
                        }
                    }
                    self.fresh = false;
                }
                Err(e) => {
                    failures = failures.saturating_add(1);
                    on_error(e, failures)
                }
            }
            let mut delay = Duration::from_secs((self.interval << failures.min(3)).min(900));
            if let Some(limit) = self.timeout {
                delay = delay.min(Duration::from_secs(limit).saturating_sub(start.elapsed()));
            }
            if delay.is_zero() || !sleep(delay) {
                return Ok(false);
            }
        }
    }
}

pub fn event(p: &Value, key: &str, field: &str) -> Result<Value> {
    let mut out = json!({"round":key,"id":p["key"],"group":p["group"],"title":p["title"],"reason":p["reason"],"ci":p["ci"]});
    if p["group"] == "mine" {
        out["authorStep"] = json!({"kind":p["step"]["kind"],"text":p["step"]["text"]});
    } else {
        out[field] = json!(agents::brief(p, false)?)
    }
    Ok(out)
}

pub fn run(args: &Args) -> Result<()> {
    let interval = seconds(args.interval.as_deref().unwrap_or("120")).unwrap_or(0);
    ensure!(
        (30..=3600).contains(&interval),
        "--interval vai de 30s a 1h, como 90, 2m ou 15m."
    );
    let timeout = args.timeout.as_deref().map(|s| seconds(s).unwrap_or(0));
    ensure!(
        timeout.is_none_or(|n| (1..=86400).contains(&n)),
        "--timeout vai de 1s a 24h, como 30m ou 2h."
    );
    if !args.json {
        let baseline = if args.new {
            "Esperando a próxima rodada de revisão."
        } else {
            "Esperando a próxima rodada de revisão, começando pelo que já está em Agora."
        };
        let period = if interval % 60 == 0 {
            format!("{} min", interval / 60)
        } else {
            format!("{interval} s")
        };
        eprintln!(
            "{} {}",
            tr(baseline),
            tr(&format!("Confere a cada {period}. Ctrl+C para parar."))
        );
    }
    let poll = Poll {
        interval,
        timeout,
        seen: HashSet::new(),
        fresh: args.new,
        reviews: args.reviews,
    };
    let now = || chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let found = poll.wait(
        args,
        |d| {
            thread::sleep(d);
            true
        },
        |e, n| {
            let retry = tr(&format!(
                "Não consegui ler as origens agora ({n}ª vez seguida). Tento de novo em instantes."
            ));
            eprintln!("{retry} {}", tr(&e.to_string()));
        },
        |p, key| {
            if args.json {
                let mut msg = event(p, key, "brief")?;
                msg["event"] = json!("round");
                msg["at"] = json!(now());
                msg["head"] = p["head"].clone();
                println!("{msg}");
            } else {
                let label = tr(match p["group"].as_str() {
                    Some("mine") => "Seu PR pede você",
                    Some("returning") => "Voltou pra você",
                    _ => "Revisão nova pra você",
                });
                let id = p["key"].as_str().unwrap_or_default();
                let next = if p["group"] == "mine" {
                    tr(p["step"]["text"].as_str().unwrap_or_default())
                } else {
                    format!("diffround open {id}")
                };
                let title = crate::output::title(args, p["title"].as_str().unwrap_or_default());
                println!("{label}  {id}  {title}\n  {next}");
            }
            Ok(args.once)
        },
    )?;
    if !found {
        if args.json {
            println!("{}", json!({"event":"timeout","at":now()}))
        } else {
            println!("{}", tr("Nenhuma rodada nova no tempo pedido."))
        }
        std::process::exit(2)
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn durations() {
        for (s, n) in [("90", 90), ("30s", 30), ("5m", 300), ("2h", 7200)] {
            assert_eq!(seconds(s), Some(n))
        }
        for s in ["", "1ms", "1000000", "2.5m", "+1", "h"] {
            assert_eq!(seconds(s), None)
        }
    }
    #[test]
    fn round_identity() {
        let mut p = json!({"key":"x","head":"a"});
        assert_eq!(token(&p), "x@a");
        p["yours"] = json!(true);
        p["step"] = json!({"kind":"ci"});
        assert_eq!(token(&p), "x@a:ci");
    }
}
