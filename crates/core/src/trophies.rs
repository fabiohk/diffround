//! Trophy history shared by the CLI and browser. The caller supplies both the
//! UTC instant for elapsed time and the local date for weekday streaks.
use crate::{Lane, ReviewState};
use chrono::{DateTime, Datelike, Days, Duration, NaiveDate, SecondsFormat, Utc, Weekday};
use serde_json::{Value, json};
use std::collections::HashSet;

const MAX_SEEN: usize = 400;
const MAX_TAKES: usize = 200;
const MAX_DAYS: usize = 60;
const MAX_APPROVALS: usize = 200;

enum Milestone {
    TakeReview,
    QuickReturn,
    ClearQueue,
    WeekdayStreak,
    ApproveChanges,
}

struct Trophy {
    milestone: Milestone,
    id: &'static str,
    name: &'static str,
    description: &'static str,
    goal: usize,
}

// IDs are persisted in v1 history. Display names can change independently.
const TROPHIES: &[Trophy] = &[
    Trophy {
        milestone: Milestone::TakeReview,
        id: "primeira-rodada",
        name: "Primeira rodada",
        description: "Começou a primeira revisão pelo DiffRound.",
        goal: 1,
    },
    Trophy {
        milestone: Milestone::QuickReturn,
        id: "volta-rapida",
        name: "Volta rápida",
        description: "Revisou em menos de 1 hora um PR que voltou pra você.",
        goal: 1,
    },
    Trophy {
        milestone: Milestone::ClearQueue,
        id: "fila-zerada",
        name: "Fila zerada",
        description: "Deixou o Agora sem nenhuma revisão esperando.",
        goal: 1,
    },
    Trophy {
        milestone: Milestone::WeekdayStreak,
        id: "sequencia",
        name: "Sequência",
        description: "Revisou em 5 dias úteis seguidos.",
        goal: 5,
    },
    Trophy {
        milestone: Milestone::ApproveChanges,
        id: "desbloqueador",
        name: "Desbloqueador",
        description: "Aprovou 10 PRs de outras pessoas.",
        goal: 10,
    },
];

fn valid_key(key: &str) -> bool {
    key.encode_utf16().count() <= 700
}

fn timestamp(value: &Value) -> Option<DateTime<Utc>> {
    value.as_str()?.parse().ok()
}

fn entries(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn last<T>(entries: &[T], limit: usize) -> &[T] {
    &entries[entries.len().saturating_sub(limit)..]
}

/// Discard unknown fields and invalid entries before using or saving history.
pub fn clean(raw: &Value) -> Value {
    let mut state = json!({
        "v": 1,
        "seen": {},
        "takes": [],
        "days": [],
        "approved": [],
        "unlocked": {},
    });
    if raw["v"] != 1 {
        return state;
    }

    if let Some(seen) = raw["seen"].as_object() {
        let start = seen.len().saturating_sub(MAX_SEEN);
        for (key, first_seen) in seen.iter().skip(start) {
            if valid_key(key) && timestamp(first_seen).is_some() {
                state["seen"][key] = first_seen.clone();
            }
        }
    }

    let mut takes: Vec<_> = entries(&raw["takes"])
        .filter(|take| {
            take["key"].as_str().is_some_and(valid_key) && timestamp(&take["at"]).is_some()
        })
        .map(|take| {
            json!({
                "key": take["key"],
                "at": take["at"],
                "quick": take["quick"] == true,
            })
        })
        .collect();
    takes.drain(..takes.len().saturating_sub(MAX_TAKES));
    state["takes"] = Value::Array(takes);

    let mut days: Vec<_> = entries(&raw["days"])
        .filter_map(Value::as_str)
        .filter(|day| day.len() == 10 && day.parse::<NaiveDate>().is_ok())
        .collect();
    days.sort_unstable();
    days.dedup();
    state["days"] = json!(last(&days, MAX_DAYS));

    let mut unique_keys = HashSet::new();
    let approved: Vec<_> = entries(&raw["approved"])
        .filter_map(Value::as_str)
        .filter(|key| valid_key(key) && unique_keys.insert(*key))
        .collect();
    state["approved"] = json!(last(&approved, MAX_APPROVALS));

    for trophy in TROPHIES {
        let earned_at = &raw["unlocked"][trophy.id];
        if timestamp(earned_at).is_some() {
            state["unlocked"][trophy.id] = earned_at.clone();
        }
    }
    state
}

fn streak(days: &Value) -> usize {
    let mut current = 0;
    let mut longest = 0;
    let mut next_workday = None;
    let dates = entries(days).filter_map(|day| day.as_str()?.parse::<NaiveDate>().ok());

    for date in dates {
        let until_next_workday = match date.weekday() {
            Weekday::Sat | Weekday::Sun => continue,
            Weekday::Fri => 3,
            _ => 1,
        };
        current = if next_workday == Some(date) {
            current + 1
        } else {
            1
        };
        next_workday = date.checked_add_days(Days::new(until_next_workday));
        longest = longest.max(current);
    }
    longest
}

impl Trophy {
    fn progress(&self, state: &Value, queue_cleared: bool) -> usize {
        match self.milestone {
            Milestone::TakeReview => entries(&state["takes"]).count(),
            Milestone::QuickReturn => {
                usize::from(entries(&state["takes"]).any(|take| take["quick"] == true))
            }
            Milestone::ClearQueue => usize::from(queue_cleared),
            Milestone::WeekdayStreak => streak(&state["days"]),
            Milestone::ApproveChanges => entries(&state["approved"]).count(),
        }
    }

    fn display(&self, state: &Value) -> Value {
        let earned_at = &state["unlocked"][self.id];
        let unlocked = !earned_at.is_null();
        // An earned trophy stays complete even when older activity expires.
        let value = if unlocked {
            self.goal
        } else {
            self.goal.min(self.progress(state, false))
        };
        json!({
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "goal": self.goal,
            "value": value,
            "unlocked": unlocked,
            "at": earned_at,
        })
    }
}

pub fn view(state: &Value) -> Value {
    let trophies: Vec<_> = TROPHIES
        .iter()
        .map(|trophy| trophy.display(state))
        .collect();
    let unlocked = trophies
        .iter()
        .filter(|item| item["unlocked"] == true)
        .count();
    json!({
        "unlocked": unlocked,
        "total": trophies.len(),
        "trophies": trophies,
    })
}

/// Each new head starts a separate timer, even on an existing PR.
fn review_round(row: &Value) -> String {
    let key = row["key"].as_str().unwrap_or_default();
    let head = row["head"]
        .as_str()
        .filter(|head| !head.is_empty())
        .unwrap_or("?");
    format!("{key}@{head}")
}

fn observe_queue(state: &mut Value, rows: &[Value], taken: Option<&Value>, now: &Value) -> bool {
    let mut waiting = false;
    for row in rows {
        if row["section"] == "now" && row["yours"] != true {
            let round = review_round(row);
            if state["seen"][&round].is_null() {
                state["seen"][round] = now.clone();
            }
            // The queue may still contain the review that was just taken.
            if taken.is_none_or(|review| review["key"] != row["key"]) {
                waiting = true;
            }
        }

        if ReviewState::from_json(&row["last"]["state"]) == Some(ReviewState::Approved)
            && row["own"] != true
        {
            state["approved"]
                .as_array_mut()
                .unwrap()
                .push(row["key"].clone());
        }
    }
    waiting
}

fn record_take(state: &mut Value, row: &Value, at: DateTime<Utc>, day: NaiveDate, now: &Value) {
    let first_seen = timestamp(&state["seen"][review_round(row)]);
    let quick = Lane::from_json(&row["lane"]) == Some(Lane::Again)
        && first_seen.is_some_and(|first| at - first <= Duration::hours(1));
    let take = json!({
        "at": now,
        "key": row["key"],
        "quick": quick,
    });
    state["takes"].as_array_mut().unwrap().push(take);
    state["days"]
        .as_array_mut()
        .unwrap()
        .push(json!(day.to_string()));
}

/// Return the updated history for storage and a display summary for this round.
pub fn record(
    history: &Value,
    rows: &[Value],
    taken: Option<&Value>,
    at: DateTime<Utc>,
    day: NaiveDate,
) -> (Value, Value) {
    let mut state = clean(history);
    let now = json!(at.to_rfc3339_opts(SecondsFormat::Millis, true));
    let waiting = observe_queue(&mut state, rows, taken, &now);
    if let Some(review) = taken {
        record_take(&mut state, review, at, day, &now);
    }

    // A refresh can repeat approvals and several takes can share a local day.
    let mut state = clean(&state);
    let queue_cleared = !rows.is_empty() && !waiting && entries(&state["takes"]).next().is_some();
    let mut fresh = Vec::new();
    for trophy in TROPHIES {
        if state["unlocked"][trophy.id].is_null()
            && trophy.progress(&state, queue_cleared) >= trophy.goal
        {
            state["unlocked"][trophy.id] = now.clone();
            fresh.push(trophy.display(&state));
        }
    }
    let mut summary = view(&state);
    summary["fresh"] = Value::Array(fresh);
    (state, summary)
}

/// JS getTimezoneOffset is UTC minus the browser's local time in minutes.
pub fn offline(
    history: &Value,
    rows: &[Value],
    took: Option<&Value>,
    now_ms: i64,
    offset_minutes: i32,
) -> Value {
    let at = DateTime::<Utc>::from_timestamp_millis(now_ms).unwrap_or_default();
    let day = at
        .checked_sub_signed(chrono::Duration::minutes(i64::from(offset_minutes)))
        .unwrap_or(at)
        .date_naive();
    let (history, status) = record(history, rows, took, at, day);
    json!({"history": history, "trophies": status["trophies"]})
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
    fn offline_uses_browser_day_but_records_utc() {
        let at = "2026-12-07T01:00:00Z".parse::<DateTime<Utc>>().unwrap();
        let rows = [json!({"section": "now", "lane": "again", "key": "a", "head": "a1"})];
        let result = offline(
            &Value::Null,
            &rows,
            Some(&rows[0]),
            at.timestamp_millis(),
            180,
        );
        assert_eq!(result["history"]["days"], json!(["2026-12-06"]));
        assert_eq!(
            result["history"]["takes"][0]["at"],
            "2026-12-07T01:00:00.000Z"
        );
        assert_eq!(result["trophies"][0]["unlocked"], true);
        let next = offline(&result["history"], &rows, None, at.timestamp_millis(), -180);
        assert_eq!(next, result);
    }

    #[test]
    fn only_taking_the_last_waiting_review_clears_the_queue() {
        let now = DateTime::<Utc>::UNIX_EPOCH;
        let day = now.date_naive();
        let rows = [
            json!({"section": "now", "key": "first"}),
            json!({"section": "now", "key": "second"}),
        ];
        let (history, first) = record(&Value::Null, &rows, Some(&rows[0]), now, day);
        assert_eq!(first["unlocked"], 1);
        let (_, second) = record(&history, &rows[1..], Some(&rows[1]), now, day);
        assert_eq!(second["fresh"][0]["id"], "fila-zerada");
    }

    #[test]
    fn approvals_count_once_and_exclude_own() {
        let mut rows: Vec<_> = (0..10)
            .map(|i| json!({"key": i.to_string(), "last": {"state": "APPROVED"}}))
            .collect();
        let at = DateTime::<Utc>::UNIX_EPOCH;
        rows[0]["own"] = json!(true);
        rows.push(rows[1].clone());
        let (state, summary) = record(&Value::Null, &rows, None, at, at.date_naive());
        assert_eq!(summary["unlocked"], 0);
        rows[0]["own"] = json!(false);
        let (_, summary) = record(&state, &rows, None, at, at.date_naive());
        assert_eq!(summary["fresh"][0]["id"], "desbloqueador");
    }
}
