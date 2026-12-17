//! Trophy state v1. Only dates, change identifiers and earned milestones persist.
use super::{directory, private_read, private_write};
use anyhow::Result;
use chrono::{DateTime, Datelike, Local, NaiveDate, SecondsFormat, Utc, Weekday};
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path};

fn list() -> Vec<Value> {
    serde_json::from_str(include_str!("trophies.json")).unwrap()
}
fn valid(v: &Value) -> bool {
    v.as_str().is_some_and(|s| s.encode_utf16().count() <= 700)
}
fn date(v: &Value) -> Option<DateTime<Utc>> {
    v.as_str()?.parse().ok()
}
fn values(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}

fn clean(raw: &Value) -> Value {
    let mut s = json!({"v":1,"seen":{},"takes":[],"days":[],"approved":[],"unlocked":{}});
    if raw["v"] != 1 {
        return s;
    }
    if let Some(seen) = raw["seen"].as_object() {
        for (k, v) in seen.iter().skip(seen.len().saturating_sub(400)) {
            if k.encode_utf16().count() <= 700 && date(v).is_some() {
                s["seen"][k] = v.clone()
            }
        }
    }
    let mut takes: Vec<_> = values(&raw["takes"])
        .filter(|t| valid(&t["key"]) && date(&t["at"]).is_some())
        .map(|t| json!({"key":t["key"],"at":t["at"],"quick":t["quick"]==true}))
        .collect();
    takes.drain(..takes.len().saturating_sub(200));
    s["takes"] = Value::Array(takes);
    let mut days: Vec<_> = values(&raw["days"])
        .filter_map(Value::as_str)
        .filter(|d| d.len() == 10 && d.parse::<NaiveDate>().is_ok())
        .collect();
    days.sort_unstable();
    days.dedup();
    s["days"] = json!(&days[days.len().saturating_sub(60)..]);
    let mut seen = HashSet::new();
    let approved: Vec<_> = values(&raw["approved"])
        .filter(|v| valid(v) && seen.insert(v.as_str().unwrap()))
        .collect();
    s["approved"] = json!(&approved[approved.len().saturating_sub(200)..]);
    for t in list() {
        let id = t["id"].as_str().unwrap();
        if date(&raw["unlocked"][id]).is_some() {
            s["unlocked"][id] = raw["unlocked"][id].clone()
        }
    }
    s
}
fn streak(days: &Value) -> usize {
    let (mut run, mut best, mut next) = (0, 0, None);
    for d in values(days).filter_map(|v| v.as_str()?.parse::<NaiveDate>().ok()) {
        if matches!(d.weekday(), Weekday::Sat | Weekday::Sun) {
            continue;
        }
        run = if next == Some(d) { run + 1 } else { 1 };
        next = d.checked_add_days(chrono::Days::new(if d.weekday() == Weekday::Fri {
            3
        } else {
            1
        }));
        best = best.max(run)
    }
    best
}

fn view(state: &Value) -> Value {
    let mut items = list();
    let mut won = 0;
    for item in &mut items {
        let id = item["id"].as_str().unwrap();
        let at = &state["unlocked"][id];
        let goal = item["goal"].as_u64().unwrap() as usize;
        let progress = match id {
            "primeira-rodada" => values(&state["takes"]).count(),
            "volta-rapida" => values(&state["takes"]).any(|v| v["quick"] == true) as usize,
            "sequencia" => streak(&state["days"]),
            "desbloqueador" => values(&state["approved"]).count(),
            _ => 0,
        };
        let unlocked = !at.is_null();
        won += usize::from(unlocked);
        item["value"] = json!(if unlocked { goal } else { goal.min(progress) });
        item["unlocked"] = json!(unlocked);
        item["at"] = at.clone();
    }
    json!({"unlocked":won,"total":items.len(),"trophies":items})
}

fn token(row: &Value) -> String {
    format!(
        "{}@{}",
        row["key"].as_str().unwrap_or_default(),
        row["head"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("?")
    )
}
fn record(
    mut state: Value,
    rows: &[Value],
    took: Option<&Value>,
    at: DateTime<Utc>,
) -> (Value, Value) {
    let iso = json!(at.to_rfc3339_opts(SecondsFormat::Millis, true));
    let mut waiting = false;
    for row in rows {
        if row["section"] == "now" && row["yours"] != true {
            let token = token(row);
            if state["seen"][&token].is_null() {
                state["seen"][token] = iso.clone()
            }
            waiting |= took.is_none_or(|p| p["key"] != row["key"]);
        }
        if row["last"]["state"] == "APPROVED" && row["own"] != true {
            state["approved"]
                .as_array_mut()
                .unwrap()
                .push(row["key"].clone());
        }
    }
    if let Some(row) = took {
        let quick = row["lane"] == "again"
            && date(&state["seen"][token(row)])
                .is_some_and(|first| at - first <= chrono::Duration::hours(1));
        state["takes"]
            .as_array_mut()
            .unwrap()
            .push(json!({"at":iso,"key":row["key"],"quick":quick}));
        state["days"].as_array_mut().unwrap().push(json!(
            at.with_timezone(&Local).format("%Y-%m-%d").to_string()
        ));
    }
    let mut state = clean(&state);
    let empty = !rows.is_empty() && !waiting && values(&state["takes"]).next().is_some();
    let mut fresh = Vec::new();
    for t in values(&view(&state)["trophies"]) {
        if t["unlocked"] == false
            && (t["value"] == t["goal"] || (empty && t["id"] == "fila-zerada"))
        {
            state["unlocked"][t["id"].as_str().unwrap()] = iso.clone();
            fresh.push(t["id"].clone());
        }
    }
    let mut result = view(&state);
    result["fresh"] = Value::Array(
        values(&result["trophies"])
            .filter(|t| fresh.contains(&t["id"]))
            .cloned()
            .collect(),
    );
    (state, result)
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
    let (state, result) = record(clean(history), rows, took, Utc::now());
    *history = state;
    result
}
pub fn status() -> Result<Value> {
    Ok(view(&load(&directory()?.join("trophies.json"))?))
}
pub fn trophies(rows: &[Value], took: Option<&Value>) -> Result<Value> {
    let path = directory()?.join("trophies.json");
    let (state, result) = record(load(&path)?, rows, took, Utc::now());
    private_write(&path, &serde_json::to_vec(&state)?)?;
    Ok(result)
}
pub fn show(json: bool) -> Result<()> {
    let result = status()?;
    if json {
        println!("{}", serde_json::to_string_pretty(&result)?);
        return Ok(());
    }
    println!("Troféus · {} de {}", result["unlocked"], result["total"]);
    for t in values(&result["trophies"]) {
        let (icon, progress) = if let Some(at) = date(&t["at"]) {
            (
                "★",
                format!(
                    "conquistado em {}",
                    at.with_timezone(&Local).format("%d/%m/%Y")
                ),
            )
        } else if t["goal"] != 1 {
            ("☆", format!("{} de {}", t["value"], t["goal"]))
        } else {
            ("☆", "ainda não".into())
        };
        println!(
            "\n{icon} {}  {progress}\n  {}",
            t["name"].as_str().unwrap(),
            t["description"].as_str().unwrap()
        );
    }
    println!("\nContados só neste computador, a partir da sua fila conectada.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_streak_skips_weekends() {
        let days = json!([
            "2026-12-03",
            "2026-12-04",
            "2026-12-05",
            "2026-12-07",
            "2026-12-08",
            "2026-12-09"
        ]);
        assert_eq!(streak(&days), 5);
        assert_eq!(
            streak(&json!(["2026-12-03", "2026-12-05", "2026-12-07"])),
            1
        );
    }
    #[test]
    fn review_timing_and_unlocks_survive_reload() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("trophies.json");
        private_write(&path, b"{oops").unwrap();
        let at = "2026-12-07T13:00:00Z".parse().unwrap();
        let rows = [json!({"section":"now","lane":"again","key":"a","head":"a1"})];
        let (s, v) = record(load(&path).unwrap(), &rows, None, at);
        assert_eq!(v["unlocked"], 0);
        for (minutes, expected) in [(60, 3), (61, 2)] {
            let (state, result) = record(
                s.clone(),
                &rows,
                Some(&rows[0]),
                at + chrono::Duration::minutes(minutes),
            );
            assert_eq!(result["unlocked"], expected);
            private_write(&path, &serde_json::to_vec(&state).unwrap()).unwrap();
            let (_, next) = record(load(&path).unwrap(), &rows, None, at);
            assert_eq!(next["unlocked"], expected);
            assert_eq!(next["fresh"], json!([]));
        }
    }
    #[test]
    fn approvals_count_once_and_exclude_own() {
        let mut rows: Vec<_> = (0..10)
            .map(|i| json!({"key":i.to_string(),"last":{"state":"APPROVED"}}))
            .collect();
        let at = Utc::now();
        rows[0]["own"] = json!(true);
        rows.push(rows[1].clone());
        let (state, v) = record(clean(&Value::Null), &rows, None, at);
        assert_eq!(v["unlocked"], 0);
        rows[0]["own"] = json!(false);
        let (_, v) = record(state, &rows, None, at);
        assert_eq!(v["fresh"][0]["id"], "desbloqueador");
    }
}
