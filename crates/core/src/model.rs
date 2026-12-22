//! Validated snapshot data and review decisions shared by every client.
use serde::{Deserialize, Serialize};

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Deserialize, Serialize)]
pub struct Snapshot {
    #[serde(default, rename = "asOf")]
    pub as_of: String,
    pub viewer: String,
    pub prs: Vec<Change>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub identity: Identity,
    pub size: Option<ChangeSize>,
    pub web_url: Option<String>,
    pub release: Option<Release>,
    pub approvals_required: Option<u64>,
    pub base: String,
    pub ci: CiStatus,
    pub merge: MergeStatus,
    pub instance: String,
    pub repo: String,
    pub number: u64,
    pub title: String,
    pub stack: String,
    pub author: String,
    pub author_label: String,
    pub viewer: Option<String>,
    pub draft: Option<bool>,
    pub state: ChangeState,
    pub head: String,
    pub linear_commits: Vec<String>,
    pub reviewers: Vec<String>,
    pub reviews_complete: bool,
    pub reviews: Vec<Review>,
    pub ready_at: String,
    pub created_at: String,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub by: String,
    pub actor_type: ActorType,
    pub state: ReviewState,
    pub at: String,
    pub commit: Option<String>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Deserialize, Serialize)]
pub struct Identity {
    pub provider: String,
    pub project: String,
    pub id: String,
    pub host: String,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Deserialize, Serialize)]
pub struct ChangeSize {
    pub files: u64,
    pub additions: u64,
    pub deletions: u64,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Deserialize, Serialize)]
pub struct Release {
    pub complete: bool,
    pub changes: Vec<ReleaseChange>,
    pub outside: Vec<String>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Deserialize, Serialize)]
pub struct ReleaseChange {
    pub number: u64,
    pub title: String,
    pub covered: Option<bool>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum ChangeState {
    Open,
    Closed,
    Merged,
    Unknown,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CiStatus {
    Passed,
    Pending,
    Failed,
    Unknown,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MergeStatus {
    Ready,
    Conflict,
    Changes,
    Approvals,
    Unknown,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ActorType {
    Human,
    Bot,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ReviewState {
    Approved,
    ChangesRequested,
    Commented,
    Pending,
    Dismissed,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Lane {
    Again,
    First,
    Author,
    Other,
}

impl Lane {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Again => "again",
            Self::First => "first",
            Self::Author => "author",
            Self::Other => "other",
        }
    }
}

impl ActorType {
    pub fn from_json(value: &serde_json::Value) -> Option<Self> {
        Self::deserialize(value).ok()
    }
}

impl ReviewState {
    pub fn from_json(value: &serde_json::Value) -> Option<Self> {
        Self::deserialize(value).ok()
    }
}

impl Lane {
    pub fn from_json(value: &serde_json::Value) -> Option<Self> {
        Self::deserialize(value).ok()
    }
}
