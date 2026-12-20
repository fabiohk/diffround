//! Review decisions for normalized DiffRound snapshots.
use chrono::DateTime;
use serde::Deserialize;

pub mod agents;
pub mod i18n;
pub mod snapshot;
pub mod trophies;
pub mod workspace;

mod model;
pub use model::*;

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Filters {
    pub origin: String,
    pub repo: String,
    pub stack: String,
    pub lane: String,
    pub query: String,
}

pub struct Row<'a> {
    pub change: &'a Change,
    pub lane: Lane,
    pub reason: &'static str,
}

fn timestamp_ms(value: &str) -> i64 {
    DateTime::parse_from_rfc3339(value)
        .map(|date| date.timestamp_millis())
        .unwrap_or(0)
}

fn normalized_login(value: &str) -> String {
    value.trim().to_lowercase()
}

enum ReviewHistory<'a> {
    NoHumanActivity,
    NoCurrentViewerReview,
    LastViewerDecision(&'a Review),
}

enum HeadComparison {
    SameCommit,
    NewCommits,
    Unknown,
}

impl Change {
    pub fn key(&self) -> String {
        let id = &self.identity.id;
        format!("{}/{}#{id}", self.instance, self.repo)
    }

    fn ready_since(&self) -> i64 {
        // Changes without a usable timestamp sort after all dated changes.
        [timestamp_ms(&self.ready_at), timestamp_ms(&self.created_at)]
            .into_iter()
            .find(|time| *time != 0)
            .unwrap_or(i64::MAX)
    }

    fn viewer_login(&self, snapshot: &Snapshot) -> String {
        normalized_login(self.viewer.as_deref().unwrap_or(&snapshot.viewer))
    }

    fn requests_review_from(&self, viewer: &str) -> bool {
        self.reviewers
            .iter()
            .any(|name| normalized_login(name) == viewer)
    }

    fn review_history(&self, author: &str, viewer: &str) -> ReviewHistory<'_> {
        let mut has_human_review = false;
        let mut latest: Option<&Review> = None;
        for review in &self.reviews {
            let reviewer = normalized_login(&review.by);
            if review.actor_type != ActorType::Human || reviewer.is_empty() || reviewer == author {
                continue;
            }
            if !matches!(
                review.state,
                ReviewState::Approved
                    | ReviewState::Commented
                    | ReviewState::ChangesRequested
                    | ReviewState::Dismissed
            ) {
                continue;
            }

            has_human_review = true;
            // Keep the provider's first entry on timestamp ties.
            if reviewer == viewer
                && latest.is_none_or(|old| timestamp_ms(&review.at) > timestamp_ms(&old.at))
            {
                latest = Some(review);
            }
        }

        // A dismissal supersedes the viewer's earlier review, but it still
        // establishes that a person has already reviewed the change.
        match latest {
            Some(review) if review.state != ReviewState::Dismissed => {
                ReviewHistory::LastViewerDecision(review)
            }
            _ if has_human_review => ReviewHistory::NoCurrentViewerReview,
            _ => ReviewHistory::NoHumanActivity,
        }
    }

    fn compare_head(&self, review: &Review) -> HeadComparison {
        let reviewed = review.commit.as_deref().unwrap_or_default();
        if reviewed.is_empty() || self.head.is_empty() {
            return HeadComparison::Unknown;
        }
        if reviewed == self.head {
            return HeadComparison::SameCommit;
        }

        // Different hashes alone cannot establish ancestry after a force push.
        let position = |hash: &str| self.linear_commits.iter().position(|commit| commit == hash);
        match (position(reviewed), position(&self.head)) {
            (Some(previous), Some(current)) if previous < current => HeadComparison::NewCommits,
            _ => HeadComparison::Unknown,
        }
    }

    /// Decide the review lane from provider evidence alone. Local marks and
    /// author actions affect the workspace section later.
    pub fn classify(&self, viewer: &str) -> Row<'_> {
        let row = |lane, reason| Row {
            change: self,
            lane,
            reason,
        };
        let other = |reason| row(Lane::Other, reason);
        let author = normalized_login(&self.author);
        let viewer = normalized_login(viewer);

        if self.draft.is_none() || author.is_empty() {
            return other("Autoria ou estado de rascunho não confirmado.");
        }
        if self.draft == Some(true) {
            return other("Rascunho: ainda não foi enviado para revisão.");
        }
        if self.state != ChangeState::Open {
            return other("O PR não está aberto.");
        }
        if author == viewer {
            return other("Você é a pessoa autora.");
        }
        if !self.reviews_complete {
            return other("Histórico de revisões incompleto.");
        }

        let last = match self.review_history(&author, &viewer) {
            ReviewHistory::NoHumanActivity => {
                return row(Lane::First, "Ainda não houve revisão humana nesta mudança.");
            }
            ReviewHistory::NoCurrentViewerReview => {
                return other("Já houve revisão humana de outra pessoa.");
            }
            ReviewHistory::LastViewerDecision(review) => review,
        };
        if self.requests_review_from(&viewer) {
            return row(Lane::Again, "Pediram sua revisão de novo.");
        }
        match self.compare_head(last) {
            HeadComparison::Unknown => {
                other("Não foi possível confirmar o que mudou desde sua revisão.")
            }
            HeadComparison::NewCommits => {
                row(Lane::Again, "Há commits novos desde a sua última revisão.")
            }
            HeadComparison::SameCommit if last.state == ReviewState::ChangesRequested => {
                row(Lane::Author, "Você pediu mudanças e não há commits novos.")
            }
            HeadComparison::SameCommit => other("Você já revisou o commit atual."),
        }
    }
}

// Stable ordering for ASCII project and instance IDs. Compare punctuation
// before digits, then letters, resolving case last.
fn identifier_key(value: &str) -> (Vec<u8>, Vec<bool>) {
    let primary = value
        .bytes()
        .map(|byte| match byte {
            b'_' => 0,
            b'-' => 1,
            b':' => 2,
            b'.' => 3,
            b'@' => 4,
            b'/' => 5,
            _ => byte.to_ascii_lowercase(),
        })
        .collect();
    let uppercase = value
        .bytes()
        .map(|byte| byte.is_ascii_uppercase())
        .collect();
    (primary, uppercase)
}

fn matches_filter(filter: &str, value: &str) -> bool {
    filter.is_empty() || filter == value
}

impl Filters {
    fn includes(&self, change: &Change, query: &str) -> bool {
        if !matches_filter(&self.origin, &change.instance)
            || !matches_filter(&self.repo, &change.repo)
            || !matches_filter(&self.stack, &change.stack)
        {
            return false;
        }
        if query.is_empty() {
            return true;
        }
        format!(
            "{} #{} {} {} {} {}",
            change.repo,
            change.number,
            change.title,
            change.stack,
            change.author,
            change.author_label
        )
        .to_lowercase()
        .contains(query)
    }
}

pub fn queue<'a>(snapshot: &'a Snapshot, filters: &Filters) -> Result<Vec<Row<'a>>, &'static str> {
    if snapshot.viewer.trim().is_empty() {
        return Err("A pessoa revisora precisa ser definida.");
    }
    let query = filters.query.trim().to_lowercase();
    let mut rows: Vec<_> = snapshot
        .prs
        .iter()
        .filter(|change| filters.includes(change, &query))
        .map(|change| change.classify(change.viewer.as_deref().unwrap_or(&snapshot.viewer)))
        .filter(|row| matches_filter(&filters.lane, row.lane.as_str()))
        .collect();
    rows.sort_by_cached_key(|row| {
        let change = row.change;
        (
            change.ready_since(),
            identifier_key(&change.repo),
            change.number,
            identifier_key(&change.instance),
        )
    });
    Ok(rows)
}
