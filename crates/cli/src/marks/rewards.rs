//! Keep demo progress in memory and connected review history in the local profile.
use super::{directory, private_read, private_write};
use anyhow::Result;
use chrono::{DateTime, Local, Utc};
use diffround_core::i18n::{language, tr};
use diffround_core::trophies as rewards;
use serde_json::Value;
use std::path::Path;

const MAX_HISTORY_BYTES: u64 = 512 * 1024;

fn record(
    history: &Value,
    rows: &[Value],
    taken: Option<&Value>,
    at: DateTime<Utc>,
) -> (Value, Value) {
    let local_day = at.with_timezone(&Local).date_naive();
    rewards::record(history, rows, taken, at, local_day)
}

fn load(path: &Path) -> Result<Value> {
    // Missing, oversized and malformed files start a new history. Permission
    // and I/O errors must propagate so we never overwrite an unreadable file.
    let bytes = private_read(path, MAX_HISTORY_BYTES)?.unwrap_or_default();
    let history = if bytes.len() as u64 > MAX_HISTORY_BYTES {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or_default()
    };
    Ok(rewards::clean(&history))
}

#[cfg(feature = "dashboard")]
pub fn simulate(history: &mut Value, rows: &[Value], taken: Option<&Value>) -> Value {
    let (updated, summary) = record(history, rows, taken, Utc::now());
    *history = updated;
    summary
}

pub fn status() -> Result<Value> {
    let path = directory()?.join("trophies.json");
    let history = load(&path)?;
    Ok(rewards::view(&history))
}

pub fn trophies(rows: &[Value], taken: Option<&Value>) -> Result<Value> {
    let path = directory()?.join("trophies.json");
    let history = load(&path)?;
    let (updated, summary) = record(&history, rows, taken, Utc::now());
    private_write(&path, &serde_json::to_vec(&updated)?)?;
    Ok(summary)
}

fn progress_label(trophy: &Value) -> (&'static str, String) {
    let earned_at = trophy["at"]
        .as_str()
        .and_then(|date| date.parse::<DateTime<Utc>>().ok());
    if let Some(earned_at) = earned_at {
        let format = if language() == "pt-BR" {
            "%d/%m/%Y"
        } else {
            "%Y-%m-%d"
        };
        let date = earned_at.with_timezone(&Local);
        return (
            "★",
            format!("{} {}", tr("conquistado em"), date.format(format)),
        );
    }

    if trophy["goal"] == 1 {
        ("☆", tr("ainda não"))
    } else {
        (
            "☆",
            format!("{} {} {}", trophy["value"], tr("de"), trophy["goal"]),
        )
    }
}

pub fn show(json: bool) -> Result<()> {
    let summary = status()?;
    if json {
        println!("{}", serde_json::to_string_pretty(&summary)?);
        return Ok(());
    }

    println!(
        "{} · {} {} {}",
        tr("Troféus"),
        summary["unlocked"],
        tr("de"),
        summary["total"]
    );
    for trophy in summary["trophies"].as_array().unwrap() {
        let (icon, progress) = progress_label(trophy);
        let name = tr(trophy["name"].as_str().unwrap());
        let description = tr(trophy["description"].as_str().unwrap());
        println!("\n{icon} {name}  {progress}\n  {description}");
    }
    println!(
        "\n{}",
        tr("Contados só neste computador, a partir da sua fila conectada.")
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn review_timing_and_unlocks_survive_reload() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("trophies.json");
        private_write(&path, b"{oops").unwrap();
        let at = "2026-12-07T13:00:00Z".parse().unwrap();
        let rows = [json!({"section": "now", "lane": "again", "key": "a", "head": "a1"})];
        let (history, summary) = record(&load(&path).unwrap(), &rows, None, at);
        assert_eq!(summary["unlocked"], 0);
        for (minutes, expected) in [(60, 3), (61, 2)] {
            let (state, result) = record(
                &history,
                &rows,
                Some(&rows[0]),
                at + chrono::Duration::minutes(minutes),
            );
            assert_eq!(result["unlocked"], expected);
            private_write(&path, &serde_json::to_vec(&state).unwrap()).unwrap();
            let (_, next) = record(&load(&path).unwrap(), &rows, None, at);
            assert_eq!(next["unlocked"], expected);
            assert_eq!(next["fresh"], json!([]));
        }
    }
}
