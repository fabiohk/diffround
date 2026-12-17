//! Review decisions for normalized DiffRound snapshots.
pub mod i18n;
use chrono::DateTime;
use serde::Deserialize;

#[derive(Deserialize, serde::Serialize)]
pub struct Snapshot {
    #[serde(default, rename = "asOf")]
    pub as_of: String,
    pub viewer: String,
    pub prs: Vec<Change>,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
    pub instance: String,
    pub repo: String,
    pub number: u64,
    pub title: String,
    pub stack: String,
    pub author: String,
    pub author_label: String,
    pub viewer: Option<String>,
    pub draft: Option<bool>,
    pub state: String,
    pub head: String,
    pub linear_commits: Vec<String>,
    pub reviewers: Vec<String>,
    pub reviews_complete: bool,
    pub reviews: Vec<Review>,
    pub ready_at: String,
    pub created_at: String,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub by: String,
    pub actor_type: String,
    pub state: String,
    pub at: String,
    pub commit: Option<String>,
}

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
    pub lane: &'static str,
    pub reason: &'static str,
}

fn stamp(value: &str) -> i64 {
    DateTime::parse_from_rfc3339(value)
        .map(|d| d.timestamp_millis())
        .unwrap_or(0)
}

fn actor(value: &str) -> String {
    value.trim().to_lowercase()
}

impl Change {
    fn ready_since(&self) -> i64 {
        [stamp(&self.ready_at), stamp(&self.created_at)]
            .into_iter()
            .find(|t| *t != 0)
            .unwrap_or(i64::MAX)
    }

    pub fn classify(&self, viewer: &str) -> Row<'_> {
        let row = |lane, reason| Row {
            change: self,
            lane,
            reason,
        };
        let other = |reason| row("other", reason);
        let author = actor(&self.author);
        let viewer = actor(viewer);
        if self.draft.is_none() || author.is_empty() {
            return other("Autoria ou estado de rascunho não confirmado.");
        }
        if self.draft == Some(true) {
            return other("Rascunho: ainda não foi enviado para revisão.");
        }
        if self.state != "OPEN" {
            return other("O PR não está aberto.");
        }
        if author == viewer {
            return other("Você é a pessoa autora.");
        }
        if !self.reviews_complete {
            return other("Histórico de revisões incompleto.");
        }
        let mut human = false;
        let mut latest: Option<&Review> = None;
        for review in &self.reviews {
            let by = actor(&review.by);
            if review.actor_type != "human"
                || by.is_empty()
                || by == author
                || !matches!(
                    review.state.as_str(),
                    "APPROVED" | "COMMENTED" | "CHANGES_REQUESTED" | "DISMISSED"
                )
            {
                continue;
            }
            human = true;
            // Keep the provider's first entry on timestamp ties.
            if by == viewer && latest.is_none_or(|old| stamp(&review.at) > stamp(&old.at)) {
                latest = Some(review)
            }
        }
        let Some(last) = latest.filter(|r| r.state != "DISMISSED") else {
            return if human {
                other("Já houve revisão humana de outra pessoa.")
            } else {
                row("first", "Ainda não houve revisão humana nesta mudança.")
            };
        };
        if self.reviewers.iter().any(|name| actor(name) == viewer) {
            return row("again", "Pediram sua revisão de novo.");
        }
        let commit = last.commit.as_deref().unwrap_or_default();
        let index = |id: &str| self.linear_commits.iter().position(|c| c == id);
        if commit.is_empty()
            || self.head.is_empty()
            || (commit != self.head
                && !matches!((index(commit),index(&self.head)),(Some(a),Some(b)) if a<b))
        {
            return other("Não foi possível confirmar o que mudou desde sua revisão.");
        }
        if commit != self.head {
            return row("again", "Há commits novos desde a sua última revisão.");
        }
        if last.state == "CHANGES_REQUESTED" {
            return row("author", "Você pediu mudanças e não há commits novos.");
        }
        other("Você já revisou o commit atual.")
    }
}

// Normalized project and instance IDs use ASCII. Node's default collation
// compares punctuation before digits, then letters, resolving case last.
fn identifier_key(value: &str) -> (Vec<u8>, Vec<bool>) {
    let primary = value
        .bytes()
        .map(|b| match b {
            b'_' => 0,
            b'-' => 1,
            b':' => 2,
            b'.' => 3,
            b'@' => 4,
            b'/' => 5,
            _ => b.to_ascii_lowercase(),
        })
        .collect();
    (
        primary,
        value.bytes().map(|b| b.is_ascii_uppercase()).collect(),
    )
}

pub fn queue<'a>(data: &'a Snapshot, f: &Filters) -> Result<Vec<Row<'a>>, &'static str> {
    if data.viewer.trim().is_empty() {
        return Err("A pessoa revisora precisa ser definida.");
    }
    let query = actor(&f.query);
    let matches = |filter: &str, value: &str| filter.is_empty() || filter == value;
    let mut rows: Vec<_> = data
        .prs
        .iter()
        .filter(|p| {
            matches(&f.origin, &p.instance)
                && matches(&f.repo, &p.repo)
                && matches(&f.stack, &p.stack)
                && (query.is_empty()
                    || format!(
                        "{} #{} {} {} {} {}",
                        p.repo, p.number, p.title, p.stack, p.author, p.author_label
                    )
                    .to_lowercase()
                    .contains(&query))
        })
        .map(|p| p.classify(p.viewer.as_deref().unwrap_or(&data.viewer)))
        .filter(|r| matches(&f.lane, r.lane))
        .collect();
    rows.sort_by_cached_key(|row| {
        let p = row.change;
        (
            p.ready_since(),
            identifier_key(&p.repo),
            p.number,
            identifier_key(&p.instance),
        )
    });
    Ok(rows)
}
pub mod agents;
pub mod snapshot;
pub mod trophies;
pub mod workspace;
