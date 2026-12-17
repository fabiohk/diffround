//! Trophy state v1. Only dates, change identifiers and earned milestones persist.
use super::{directory, private_read, private_write};
use anyhow::Result;
use chrono::{DateTime, Local, Utc};
use diffround_core::i18n::tr;
use diffround_core::trophies::{self as rewards, clean, view};
use serde_json::Value;
use std::path::Path;

fn record(
    state: &Value,
    rows: &[Value],
    took: Option<&Value>,
    at: DateTime<Utc>,
) -> (Value, Value) {
    rewards::record(state, rows, took, at, at.with_timezone(&Local).date_naive())
}
fn load(path: &Path) -> Result<Value> {
    let bytes = private_read(path, 512 * 1024)?.unwrap_or_default();
    Ok(clean(&if bytes.len() > 512 * 1024 {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or_default()
    }))
}
#[cfg(feature = "dashboard")]
pub fn simulate(history: &mut Value, rows: &[Value], took: Option<&Value>) -> Value {
    let (state, result) = record(history, rows, took, Utc::now());
    *history = state;
    result
}
pub fn status() -> Result<Value> {
    Ok(view(&load(&directory()?.join("trophies.json"))?))
}
pub fn trophies(rows: &[Value], took: Option<&Value>) -> Result<Value> {
    let path = directory()?.join("trophies.json");
    let (state, result) = record(&load(&path)?, rows, took, Utc::now());
    private_write(&path, &serde_json::to_vec(&state)?)?;
    Ok(result)
}
pub fn show(json: bool) -> Result<()> {
    let result = status()?;
    if json {
        println!("{}", serde_json::to_string_pretty(&result)?);
        return Ok(());
    }
    println!(
        "{} · {} {} {}",
        tr("Troféus"),
        result["unlocked"],
        tr("de"),
        result["total"]
    );
    for t in result["trophies"].as_array().unwrap() {
        let (icon, progress) = if let Some(at) = t["at"]
            .as_str()
            .and_then(|s| s.parse::<DateTime<Utc>>().ok())
        {
            (
                "★",
                format!(
                    "{} {}",
                    tr("conquistado em"),
                    at.with_timezone(&Local).format(
                        if diffround_core::i18n::language() == "pt-BR" {
                            "%d/%m/%Y"
                        } else {
                            "%Y-%m-%d"
                        }
                    )
                ),
            )
        } else if t["goal"] != 1 {
            ("☆", format!("{} {} {}", t["value"], tr("de"), t["goal"]))
        } else {
            ("☆", tr("ainda não"))
        };
        println!(
            "\n{icon} {}  {progress}\n  {}",
            tr(t["name"].as_str().unwrap()),
            tr(t["description"].as_str().unwrap())
        );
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
        let rows = [json!({"section":"now","lane":"again","key":"a","head":"a1"})];
        let (s, v) = record(&load(&path).unwrap(), &rows, None, at);
        assert_eq!(v["unlocked"], 0);
        for (minutes, expected) in [(60, 3), (61, 2)] {
            let (state, result) = record(
                &s,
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
