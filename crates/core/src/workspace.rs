//! Combine the provider queue with local review marks and author actions.
use super::model::*;
use super::{Filters, Row, normalized_login, queue, timestamp_ms};
use chrono::DateTime;
use serde::Serialize;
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

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum StepKind {
    Waiting,
    Changes,
    Conflict,
    Ci,
    Ready,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Serialize)]
struct AuthorStep {
    kind: StepKind,
    label: &'static str,
    text: String,
    yours: bool,
}

impl AuthorStep {
    fn new(kind: StepKind, text: &str) -> Self {
        let label = match kind {
            StepKind::Waiting => "Esperando revisão",
            StepKind::Changes => "Pediram mudanças",
            StepKind::Conflict => "Conflito com a base",
            StepKind::Ci => "CI falhou",
            StepKind::Ready => "Pronto pra merge",
        };
        Self {
            kind,
            label,
            text: text.into(),
            yours: kind != StepKind::Waiting,
        }
    }
}

fn author_step(change: &Change, decisions: &[&Review], approval_count: usize) -> AuthorStep {
    let wait = |text: &str| AuthorStep::new(StepKind::Waiting, text);
    let changes = |text: &str| AuthorStep::new(StepKind::Changes, text);
    let merge = change.merge;
    let ci = change.ci;
    if merge == MergeStatus::Conflict {
        return AuthorStep::new(
            StepKind::Conflict,
            "Tem conflito com a base. Atualize o branch para seguir.",
        );
    }
    if ci == CiStatus::Failed {
        return AuthorStep::new(StepKind::Ci, "O CI falhou no commit atual.");
    }
    let requests = decisions
        .iter()
        .copied()
        .filter(|review| review.state == ReviewState::ChangesRequested)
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
    if merge == MergeStatus::Changes {
        return changes("A origem diz que há pedido de mudanças.");
    }
    if ci == CiStatus::Pending {
        return wait("Esperando o CI terminar.");
    }
    let required = change.approvals_required.unwrap_or(1);
    if merge != MergeStatus::Approvals
        && change.reviews_complete
        && approval_count as u64 >= required
    {
        return AuthorStep::new(
            StepKind::Ready,
            if ci == CiStatus::Passed {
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
        .filter(|review| review.state == ReviewState::Approved)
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
    if merge == MergeStatus::Approvals
        || change.reviews.iter().any(|review| {
            review.actor_type == ActorType::Human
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
            .filter(|review| {
                review.actor_type == ActorType::Human && normalized_login(&review.by) != author
            })
            .collect();
        reviews.sort_by_cached_key(|review| Reverse(timestamp_ms(&review.at)));

        let last = reviews
            .iter()
            .copied()
            .find(|review| {
                normalized_login(&review.by) == viewer && review.state != ReviewState::Pending
            })
            .filter(|review| review.state != ReviewState::Dismissed);
        let watching = reviews.iter().any(|review| {
            review.state == ReviewState::Pending && normalized_login(&review.by) == viewer
        });

        // Keep one decision per reviewer. A dismissal cancels earlier approvals,
        // while a comment alone does not.
        let mut seen = HashSet::new();
        let decisions: Vec<_> = reviews
            .into_iter()
            .filter(|review| {
                matches!(
                    review.state,
                    ReviewState::Approved | ReviewState::ChangesRequested | ReviewState::Dismissed
                ) && seen.insert(normalized_login(&review.by))
            })
            .collect();
        let approvals = decisions
            .iter()
            .copied()
            .filter(|review| {
                review.state == ReviewState::Approved
                    && review.commit.as_ref() == Some(&change.head)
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

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Effort {
    Attention,
    Unknown,
    Quick,
    Normal,
}

fn estimate_effort(change: &Change) -> (Option<u64>, Effort) {
    let files = change.size.as_ref().map_or(0, |size| size.files);
    let churn = change
        .size
        .as_ref()
        .map(|size| size.additions + size.deletions);
    let effort = match churn {
        _ if change.ci == CiStatus::Failed => Effort::Attention,
        None => Effort::Unknown,
        Some(lines) if lines >= 280 || files >= 8 => Effort::Attention,
        Some(lines) if lines <= 90 && files <= 4 => Effort::Quick,
        Some(_) => Effort::Normal,
    };
    (churn, effort)
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Serialize)]
struct Placement {
    own: bool,
    yours: bool,
    hidden: bool,
    taken: bool,
    approved: bool,
    active: bool,
    pending: bool,
    #[serde(skip)]
    open: bool,
    #[serde(skip)]
    release: bool,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum Group {
    Hidden,
    Mine,
    Returning,
    First,
    Owned,
    Waiting,
    Authored,
    Release,
    Reviewing,
    Approved,
    Outside,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum Section {
    Now,
    Watch,
    Archive,
}

impl Placement {
    fn section_and_group(&self, lane: Lane) -> (Section, Group) {
        if self.hidden {
            return (Section::Archive, Group::Hidden);
        }
        if self.yours {
            return (Section::Now, Group::Mine);
        }
        if self.pending {
            let group = if lane == Lane::Again {
                Group::Returning
            } else {
                Group::First
            };
            return (Section::Now, group);
        }
        if self.active || (self.open && (self.own || (self.release && !self.approved))) {
            let group = if self.taken {
                Group::Owned
            } else if lane == Lane::Author {
                Group::Waiting
            } else if self.own {
                Group::Authored
            } else if self.release {
                Group::Release
            } else {
                Group::Reviewing
            };
            return (Section::Watch, group);
        }
        (
            Section::Archive,
            if self.approved {
                Group::Approved
            } else {
                Group::Outside
            },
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

/// These fields are omitted when a complete history has no viewer review.
/// Incomplete history is different: both fields must be explicitly null.
#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LastReview<'a> {
    last: Option<&'a Review>,
    seen_head: Option<bool>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Serialize)]
struct WorkspaceRow<'a> {
    #[serde(flatten)]
    change: &'a Change,
    key: String,
    lane: Lane,
    reason: String,
    step: Option<AuthorStep>,
    #[serde(flatten)]
    placement: Placement,
    decision: bool,
    section: Section,
    group: Group,
    requested: bool,
    watching: bool,
    age: Option<i64>,
    churn: Option<u64>,
    effort: Effort,
    open: bool,
    approvals: Option<Vec<&'a Review>>,
    #[serde(flatten)]
    #[cfg_attr(test, ts(skip))]
    last_review: Option<LastReview<'a>>,
}

impl WorkspaceRow<'_> {
    fn priority(&self) -> Priority {
        if self.lane == Lane::Again {
            Priority::Returning
        } else if self.placement.yours {
            Priority::AuthorAction
        } else if self.requested {
            Priority::Requested
        } else if self.effort == Effort::Quick {
            Priority::Quick
        } else {
            Priority::Normal
        }
    }
}

/// Marks come from either browser storage or the local CLI profile.
/// Ignore malformed fields individually so a bad flag cannot hide a review.
struct LocalMark<'a> {
    taken: bool,
    hidden: bool,
    approved_head: Option<&'a str>,
}

impl<'a> LocalMark<'a> {
    fn read(value: &'a Value) -> Self {
        Self {
            taken: value["taken"] == true,
            hidden: value["hidden"] == true,
            approved_head: value["approved"]["head"].as_str(),
        }
    }
}

fn workspace_row<'a>(row: Row<'a>, snapshot: &Snapshot, local: &Value) -> WorkspaceRow<'a> {
    let change = row.change;
    let key = change.key();
    let mark = LocalMark::read(&local[&key]);
    let viewer = change.viewer_login(snapshot);
    let reviews = ReviewSummary::for_viewer(change, &viewer);
    let own = normalized_login(&change.author) == viewer;
    let open = change.state == ChangeState::Open;
    let requested = change.requests_review_from(&viewer);
    let taken = mark.taken;
    let hidden = mark.hidden;
    let release = change.release.is_some();
    let local_approval =
        release && !change.head.is_empty() && mark.approved_head == Some(change.head.as_str());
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
    let returned = row.lane == Lane::Again && !taken;
    let needs_first_look = !active && (row.lane == Lane::First || requested);
    let pending = open
        && change.draft == Some(false)
        && !change.author.is_empty()
        && !own
        && !release
        && !approved
        && (returned || needs_first_look);

    let step = (own && open && change.draft == Some(false))
        .then(|| author_step(change, &reviews.decisions, reviews.approvals.len()));
    let yours = step.as_ref().is_some_and(|step| step.yours);
    let reason = step
        .as_ref()
        .map_or(row.reason, |step| step.text.as_str())
        .to_owned();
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
    let last_review = match reviews.last {
        Some(last) => Some(LastReview {
            last: Some(last),
            seen_head: Some(last.commit.as_ref() == Some(&change.head)),
        }),
        None if change.reviews_complete => None,
        None => Some(LastReview {
            last: None,
            seen_head: None,
        }),
    };

    WorkspaceRow {
        change,
        key,
        lane: row.lane,
        reason,
        step,
        placement,
        decision: local_approval,
        section,
        group,
        requested,
        watching: reviews.watching,
        age,
        churn,
        effort,
        open,
        approvals: change.reviews_complete.then_some(reviews.approvals),
        last_review,
    }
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
    ranked.sort_by_key(|row| (row.priority(), Reverse(row.age)));
    Ok(ranked.into_iter().map(|row| json!(row)).collect())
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
                ActorType::from_json(&review["actorType"]) == Some(ActorType::Human)
                    && normalized_login(review["by"].as_str().unwrap()) == viewer
                    && matches!(
                        ReviewState::from_json(&review["state"]),
                        Some(
                            ReviewState::Approved
                                | ReviewState::Commented
                                | ReviewState::ChangesRequested
                        )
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

#[cfg(test)]
#[test]
fn dashboard_types_match_serialization() {
    use ts_rs::{Config, TS};
    let config = Config::default().with_large_int("number");
    let mut output = String::from(
        "// Generated by UPDATE_TYPES=1 cargo test -p diffround-core dashboard_types\n",
    );
    macro_rules! declare {
        ($($model:ty),+) => {
            $(output.push_str(&format!("export {}\n", <$model>::decl(&config)));)+
        };
    }
    declare!(
        Identity,
        ChangeSize,
        ReleaseChange,
        Release,
        ChangeState,
        CiStatus,
        MergeStatus,
        ActorType,
        ReviewState,
        Review,
        Change,
        Lane,
        StepKind,
        AuthorStep,
        Effort,
        Section,
        Group,
        LastReview,
        WorkspaceRow
    );
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/dashboard/generated/queue.ts"
    );
    if std::env::var("UPDATE_TYPES").as_deref() == Ok("1") {
        std::fs::write(path, &output).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap().replace("\r\n", "\n"),
        output
    );
}
