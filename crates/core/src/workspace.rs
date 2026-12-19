//! Combine the provider queue with local review marks and author actions.
use super::{Change, Filters, Review, Row, Snapshot, normalized_login, queue, timestamp_ms};
use chrono::DateTime;
use serde_json::{Value, json};
use std::cmp::Reverse;
use std::collections::HashSet;

const DAY_MS: i64 = 86_400_000;

fn reviewer_names(list: &[&Review]) -> String {
    let mut parts = list
        .iter()
        .map(|review| review.by.as_str())
        .collect::<Vec<_>>();
    let last = parts.pop().unwrap_or_default();
    if parts.is_empty() {
        last.to_string()
    } else {
        format!("{} e {last}", parts.join(", "))
    }
}

fn author_step(change: &Change, decisions: &[&Review], approval_count: usize) -> Value {
    let step = |kind: &str, label: &str, text: &str| {
        json!({
            "kind": kind,
            "label": label,
            "text": text,
            "yours": kind != "waiting",
        })
    };
    let wait = |s: &str| step("waiting", "Esperando revisão", s);
    let changes = |s: &str| step("changes", "Pediram mudanças", s);
    let merge = &change.extra["merge"];
    let ci = &change.extra["ci"];
    if merge == "conflict" {
        return step(
            "conflict",
            "Conflito com a base",
            "Tem conflito com a base. Atualize o branch para seguir.",
        );
    }
    if ci == "failed" {
        return step("ci", "CI falhou", "O CI falhou no commit atual.");
    }
    let requests = decisions
        .iter()
        .copied()
        .filter(|review| review.state == "CHANGES_REQUESTED")
        .collect::<Vec<_>>();
    let current_requests = requests
        .iter()
        .copied()
        .filter(|review| review.commit.as_ref() == Some(&change.head))
        .collect::<Vec<_>>();
    if !current_requests.is_empty() {
        return changes(&format!(
            "{} {} mudanças no commit atual.",
            reviewer_names(&current_requests),
            if current_requests.len() > 1 {
                "pediram"
            } else {
                "pediu"
            }
        ));
    }
    if !requests.is_empty() {
        return wait(&format!(
            "Você enviou commits depois do pedido de mudanças de {}. Falta nova revisão.",
            reviewer_names(&requests)
        ));
    }
    if merge == "changes" {
        return changes("A origem diz que há pedido de mudanças.");
    }
    if ci == "pending" {
        return wait("Esperando o CI terminar.");
    }
    let required = change.extra["approvalsRequired"].as_u64().unwrap_or(1);
    if merge != "approvals" && change.reviews_complete && approval_count as u64 >= required {
        return step(
            "ready",
            "Pronto pra merge",
            if ci == "passed" {
                "Aprovado e com CI verde: pronto pra merge."
            } else {
                "Aprovado. Confira o CI antes do merge."
            },
        );
    }
    if approval_count > 0 {
        return wait(&format!(
            "Esperando aprovação: {approval_count} de {required}."
        ));
    }
    let prior_approvals = decisions
        .iter()
        .copied()
        .filter(|review| review.state == "APPROVED")
        .collect::<Vec<_>>();
    if !prior_approvals.is_empty() {
        return wait(&format!(
            "A aprovação de {} foi num commit anterior.",
            reviewer_names(&prior_approvals)
        ));
    }
    if !change.reviews_complete {
        return wait("Esperando revisão. Não consegui ler o histórico de revisões.");
    }
    if merge == "approvals"
        || change.reviews.iter().any(|review| {
            review.actor_type == "human"
                && normalized_login(&review.by) != normalized_login(&change.author)
        })
    {
        wait("Esperando aprovação.")
    } else {
        wait("Esperando a primeira revisão.")
    }
}

pub fn key(change: &Change) -> String {
    change.key()
}

#[derive(Default)]
struct ReviewSummary<'a> {
    last: Option<&'a Review>,
    watching: bool,
    decisions: Vec<&'a Review>,
    approvals: Vec<&'a Review>,
}

impl<'a> ReviewSummary<'a> {
    fn for_viewer(change: &'a Change, viewer: &str) -> Self {
        if !change.reviews_complete {
            return Self::default();
        }
        let author = normalized_login(&change.author);
        let mut reviews: Vec<_> = change
            .reviews
            .iter()
            .filter(|review| review.actor_type == "human" && normalized_login(&review.by) != author)
            .collect();
        reviews.sort_by_cached_key(|review| Reverse(timestamp_ms(&review.at)));

        let last = reviews
            .iter()
            .copied()
            .find(|review| normalized_login(&review.by) == viewer && review.state != "PENDING")
            .filter(|review| review.state != "DISMISSED");
        let watching = reviews
            .iter()
            .any(|review| review.state == "PENDING" && normalized_login(&review.by) == viewer);

        // Keep one decision per reviewer. A dismissal cancels earlier approvals,
        // while a comment alone does not.
        let mut seen = HashSet::new();
        let decisions: Vec<_> = reviews
            .into_iter()
            .filter(|review| {
                matches!(
                    review.state.as_str(),
                    "APPROVED" | "CHANGES_REQUESTED" | "DISMISSED"
                ) && seen.insert(normalized_login(&review.by))
            })
            .collect();
        let approvals = decisions
            .iter()
            .copied()
            .filter(|review| {
                review.state == "APPROVED" && review.commit.as_ref() == Some(&change.head)
            })
            .collect();
        Self {
            last,
            watching,
            decisions,
            approvals,
        }
    }
}

fn estimate_effort(change: &Change) -> (Option<u64>, &'static str) {
    let size = &change.extra["size"];
    let files = size["files"].as_u64().unwrap_or(0);
    let churn = size["additions"]
        .as_u64()
        .map(|added| added + size["deletions"].as_u64().unwrap_or(0));
    let effort = match churn {
        _ if change.extra["ci"] == "failed" => "attention",
        None => "unknown",
        Some(lines) if lines >= 280 || files >= 8 => "attention",
        Some(lines) if lines <= 90 && files <= 4 => "quick",
        Some(_) => "normal",
    };
    (churn, effort)
}

struct Placement {
    hidden: bool,
    taken: bool,
    active: bool,
    pending: bool,
    own: bool,
    yours: bool,
    approved: bool,
    open: bool,
    release: bool,
}

impl Placement {
    fn section_and_group(&self, lane: &str) -> (&'static str, &'static str) {
        if self.hidden {
            return ("archive", "hidden");
        }
        if self.yours {
            return ("now", "mine");
        }
        if self.pending {
            let group = if lane == "again" {
                "returning"
            } else {
                "first"
            };
            return ("now", group);
        }
        if self.active || (self.open && (self.own || (self.release && !self.approved))) {
            let group = if self.taken {
                "owned"
            } else if lane == "author" {
                "waiting"
            } else if self.own {
                "authored"
            } else if self.release {
                "release"
            } else {
                "reviewing"
            };
            return ("watch", group);
        }
        (
            "archive",
            if self.approved { "approved" } else { "outside" },
        )
    }
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Priority {
    Returning,
    AuthorAction,
    Requested,
    Quick,
    Normal,
}

fn workspace_row(
    row: Row<'_>,
    snapshot: &Snapshot,
    local: &Value,
) -> ((Priority, Reverse<Option<i64>>), Value) {
    let change = row.change;
    let key = change.key();
    let mark = &local[&key];
    let viewer = change.viewer_login(snapshot);
    let reviews = ReviewSummary::for_viewer(change, &viewer);
    let own = normalized_login(&change.author) == viewer;
    let open = change.state == "OPEN";
    let requested = change.requests_review_from(&viewer);
    let taken = mark["taken"] == true;
    let hidden = mark["hidden"] == true;
    let release = !change.extra["release"].is_null();
    let local_approval =
        release && !change.head.is_empty() && mark["approved"]["head"] == change.head;
    let approved = local_approval
        || reviews
            .approvals
            .iter()
            .any(|review| normalized_login(&review.by) == viewer);

    let active = !approved
        && open
        && change.draft != Some(true)
        && !own
        && (taken || reviews.last.is_some() || reviews.watching);
    let returned = row.lane == "again" && !taken;
    let needs_first_look = !active && (row.lane == "first" || requested);
    let pending = open
        && change.draft == Some(false)
        && !change.author.is_empty()
        && !own
        && !release
        && !approved
        && (returned || needs_first_look);

    let step = if own && open && change.draft == Some(false) {
        author_step(change, &reviews.decisions, reviews.approvals.len())
    } else {
        Value::Null
    };
    let yours = step["yours"] == true;
    let placement = Placement {
        hidden,
        taken,
        active,
        pending,
        own,
        yours,
        approved,
        open,
        release,
    };
    let (section, group) = placement.section_and_group(row.lane);

    let ready = change.ready_since();
    let age = (ready != i64::MAX).then(|| (timestamp_ms(&snapshot.as_of) - ready).max(0) / DAY_MS);
    let (churn, effort) = estimate_effort(change);
    let priority = if row.lane == "again" {
        Priority::Returning
    } else if yours {
        Priority::AuthorAction
    } else if requested {
        Priority::Requested
    } else if effort == "quick" {
        Priority::Quick
    } else {
        Priority::Normal
    };

    let mut value = json!(change);
    let fields = json!({
        "key": key,
        "lane": row.lane,
        "reason": step["text"].as_str().unwrap_or(row.reason),
        "step": step,
        "own": own,
        "yours": yours,
        "hidden": hidden,
        "taken": taken,
        "approved": approved,
        "active": active,
        "pending": pending,
        "decision": local_approval,
        "section": section,
        "group": group,
        "requested": requested,
        "watching": reviews.watching,
        "age": age,
        "churn": churn,
        "effort": effort,
        "open": open,
        "approvals": change.reviews_complete.then_some(reviews.approvals),
    });
    if let Value::Object(fields) = fields {
        value.as_object_mut().unwrap().extend(fields);
    }
    if let Some(last) = reviews.last {
        value["last"] = json!(last);
        value["seenHead"] = json!(last.commit.as_ref() == Some(&change.head));
    } else if !change.reviews_complete {
        value["last"] = Value::Null;
        value["seenHead"] = Value::Null;
    }
    ((priority, Reverse(age)), value)
}

pub fn rows(
    snapshot: &Snapshot,
    filters: &Filters,
    local: &Value,
) -> Result<Vec<Value>, &'static str> {
    let mut ranked: Vec<_> = queue(snapshot, filters)?
        .into_iter()
        .map(|row| workspace_row(row, snapshot, local))
        .collect();
    // Keep the queue's stable provider ordering for equal priority and age.
    ranked.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(ranked.into_iter().map(|(_, row)| row).collect())
}

pub fn next(rows: &[Value]) -> Option<&Value> {
    rows.iter()
        .find(|row| row["section"] == "now" && row["yours"] == false)
}

fn period_metrics(rows: &[Value], start: i64, end: i64, label: &str) -> Value {
    let in_period = |date: &Value| {
        let time = timestamp_ms(date.as_str().unwrap_or_default());
        time > start && time <= end
    };
    let opened = rows
        .iter()
        .filter(|row| row["own"] == true && in_period(&row["createdAt"]))
        .count();
    let reviewed = rows
        .iter()
        .filter(|row| {
            if row["own"] != false {
                return false;
            }
            let viewer = normalized_login(row["viewer"].as_str().unwrap_or_default());
            row["reviews"].as_array().unwrap().iter().any(|review| {
                review["actorType"] == "human"
                    && normalized_login(review["by"].as_str().unwrap()) == viewer
                    && matches!(
                        review["state"].as_str(),
                        Some("APPROVED" | "COMMENTED" | "CHANGES_REQUESTED")
                    )
                    && in_period(&review["at"])
            })
        })
        .count();
    json!({
        "label": label,
        "opened": opened,
        "reviewed": reviewed,
    })
}

pub fn metrics(snapshot: &Snapshot, rows: &[Value]) -> Value {
    let end = timestamp_ms(&snapshot.as_of);
    let weeks = (0..4)
        .rev()
        .map(|weeks_ago| {
            let week_end = end - weeks_ago * 7 * DAY_MS;
            let label = DateTime::from_timestamp_millis(week_end)
                .unwrap()
                .format("%d/%m")
                .to_string();
            period_metrics(rows, week_end - 7 * DAY_MS, week_end, &label)
        })
        .collect::<Vec<_>>();
    json!({
        "recent": period_metrics(rows, end - 30 * DAY_MS, end, "Últimos 30 dias"),
        "weeks": weeks,
    })
}

pub fn checklist(row: &Value) -> Value {
    let release = &row["release"];
    let Some(changes) = release["changes"].as_array() else {
        return Value::Null;
    };
    let mut warnings = Vec::new();
    if release["complete"] != true || changes.is_empty() {
        warnings.push(
            "Cobertura incompleta: não foi possível verificar todos os PRs da release.".to_string(),
        );
    }
    let mut covered = Vec::new();
    for change in changes {
        if change["covered"] == true {
            covered.push(change);
            continue;
        }
        let reason = if change["covered"].is_null() {
            "cobertura não informada"
        } else {
            "você não aprovou"
        };
        let title = change["title"].as_str().unwrap_or_default();
        warnings.push(format!("#{} {title} · {reason}", change["number"]));
    }
    for commit in release["outside"].as_array().unwrap() {
        let title = commit.as_str().unwrap_or_default();
        warnings.push(format!("Commit fora dos PRs: {title}"));
    }
    match row["ci"].as_str() {
        Some("passed") => (),
        Some("failed") => warnings.push("O CI da release está falhando.".into()),
        _ => warnings.push("CI da release não confirmado como verde.".into()),
    }
    json!({
        "warnings": warnings,
        "covered": covered,
        "total": changes.len(),
    })
}
