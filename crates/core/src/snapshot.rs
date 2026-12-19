//! Validate snapshot identity before trusting optional provider metadata.
//! Invalid optional evidence is discarded so it cannot trigger a review.
use super::{Change, Review, Snapshot};
use chrono::DateTime;
use serde_json::{Map, Value, json};
use std::collections::HashSet;

pub const MAX_BYTES: u64 = 5 * 1024 * 1024;
const MAX_CHANGES: usize = 10_000;
const MAX_RELEASE_CHANGES: usize = 250;
const MAX_OUTSIDE_COMMITS: usize = 100;
const MAX_REVIEWERS: usize = 100;
// The same snapshots must round-trip through a browser's Number type.
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn array(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn valid_timestamp(value: &Value) -> bool {
    DateTime::parse_from_rfc3339(text(value)).is_ok()
}

fn timestamp_or_empty(value: &Value) -> String {
    if valid_timestamp(value) {
        text(value).to_owned()
    } else {
        String::new()
    }
}

fn count(value: &Value) -> Option<u64> {
    value.as_u64().filter(|&number| number <= MAX_SAFE_INTEGER)
}

fn identifier(value: &str, punctuation: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || punctuation.contains(byte as char))
}

fn valid_host(host: &str) -> bool {
    let (domain, port) = match host.split_once(':') {
        Some((domain, port)) => (domain, Some(port)),
        None => (host, None),
    };
    identifier(domain, ".-")
        && domain.starts_with(|ch: char| ch.is_ascii_alphanumeric())
        && domain.ends_with(|ch: char| ch.is_ascii_alphanumeric())
        && port
            .is_none_or(|port| !port.is_empty() && port.bytes().all(|byte| byte.is_ascii_digit()))
}

fn web_url(value: &Value, host: &str) -> Option<String> {
    let url = url::Url::parse(text(value)).ok()?;
    let authority = &url[url::Position::BeforeHost..url::Position::AfterPort];
    let safe = matches!(url.scheme(), "https" | "http")
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && authority == host;
    safe.then(|| url.into())
}

fn release_metadata(release: &Value) -> Option<Value> {
    let changes = release["changes"].as_array()?;
    if changes.len() > MAX_RELEASE_CHANGES {
        return None;
    }
    let mut included = Vec::with_capacity(changes.len());
    for change in changes {
        let number = count(&change["number"])?;
        let title = text(&change["title"]);
        if number == 0 || title.is_empty() {
            return None;
        }
        included.push(json!({
            "number": number,
            "title": title.chars().take(250).collect::<String>(),
            "covered": change["covered"].as_bool(),
        }));
    }
    let outside = array(&release["outside"]);
    let complete = release["complete"] == true
        && release["outside"].is_array()
        && outside.len() <= MAX_OUTSIDE_COMMITS
        && outside.iter().all(|commit| !text(commit).trim().is_empty());
    let commits: Vec<_> = outside
        .iter()
        .take(MAX_OUTSIDE_COMMITS)
        .map(|commit| text(commit).chars().take(180).collect::<String>())
        .filter(|commit| !commit.is_empty())
        .collect();
    Some(json!({
        "complete": complete,
        "changes": included,
        "outside": commits,
    }))
}

fn parse_review(value: &Value) -> Option<Review> {
    let by = text(&value["by"]);
    let actor_type = text(&value["actorType"]);
    let state = text(&value["state"]);
    if by.trim().is_empty()
        || !matches!(actor_type, "human" | "bot")
        || !matches!(
            state,
            "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "PENDING" | "DISMISSED"
        )
        || !valid_timestamp(&value["at"])
    {
        return None;
    }
    Some(Review {
        by: by.into(),
        actor_type: actor_type.into(),
        state: state.into(),
        at: text(&value["at"]).into(),
        commit: value["commit"]
            .as_str()
            .filter(|hash| !hash.is_empty())
            .map(str::to_owned),
    })
}

/// A missing or malformed entry makes the entire history unreliable.
/// An explicitly empty history, however, is evidence of no prior review.
fn review_history(change: &Value) -> Option<Vec<Review>> {
    if change["capabilities"]["reviews"] != true || change["reviewsComplete"] != true {
        return None;
    }
    change["reviews"]
        .as_array()?
        .iter()
        .map(parse_review)
        .collect()
}

fn linear_commits(change: &Value, head: &str) -> Vec<String> {
    let commits = array(&change["linearCommits"]);
    let mut seen = HashSet::new();
    let trusted = change["capabilities"]["commitAncestry"] == true
        && commits.last().is_some_and(|commit| commit == head)
        && commits
            .iter()
            .map(text)
            .all(|hash| !hash.is_empty() && seen.insert(hash));
    if trusted {
        commits
            .iter()
            .map(|commit| text(commit).to_owned())
            .collect()
    } else {
        Vec::new()
    }
}

fn change_size(size: &Value) -> Option<Value> {
    let files = count(&size["files"])?;
    let additions = count(&size["additions"])?;
    let deletions = count(&size["deletions"])?;
    Some(json!({
        "files": files,
        "additions": additions,
        "deletions": deletions,
    }))
}

fn known_state(value: &Value, allowed: &[&str], fallback: &str) -> String {
    let state = text(value);
    if allowed.contains(&state) {
        state.to_owned()
    } else {
        fallback.to_owned()
    }
}

fn metadata(change: &Value, host: &str) -> Map<String, Value> {
    let identity = &change["identity"];
    let mut extra = Map::new();
    extra.insert(
        "identity".into(),
        json!({
            "provider": identity["provider"],
            "project": identity["project"],
            "id": identity["id"],
            "host": host,
        }),
    );
    extra.insert("size".into(), json!(change_size(&change["size"])));
    extra.insert("webUrl".into(), json!(web_url(&change["webUrl"], host)));
    extra.insert(
        "release".into(),
        json!(release_metadata(&change["release"])),
    );
    extra.insert(
        "approvalsRequired".into(),
        json!(count(&change["approvalsRequired"])),
    );
    extra.insert("base".into(), json!(text(&change["base"])));
    extra.insert(
        "ci".into(),
        known_state(&change["ci"], &["passed", "pending", "failed"], "unknown").into(),
    );
    extra.insert(
        "merge".into(),
        known_state(
            &change["merge"],
            &["ready", "conflict", "changes", "approvals"],
            "unknown",
        )
        .into(),
    );
    extra
}

fn parse_change(change: &Value, snapshot: &Value, default_viewer: &str) -> Option<Change> {
    let identity = &change["identity"];
    let provider = text(&identity["provider"]);
    let host = text(&identity["host"]).to_ascii_lowercase();
    let repo = text(&identity["project"]);
    let instance = format!("{provider}@{host}");
    let viewer = snapshot["viewers"]
        .get(&instance)
        .map(|login| text(login).trim())
        .unwrap_or(default_viewer);
    let number = count(&change["number"])?;
    let title = text(&change["title"]);
    if !identifier(provider, "-")
        || !provider.starts_with(|ch: char| ch.is_ascii_lowercase())
        || provider.bytes().any(|byte| byte.is_ascii_uppercase())
        || !valid_host(&host)
        || !repo.contains('/')
        || !repo.split('/').all(|part| identifier(part, "_.-"))
        || !identifier(text(&identity["id"]), "_-")
        || number == 0
        || title.trim().is_empty()
        || viewer.is_empty()
    {
        return None;
    }
    let reviews = review_history(change);
    let head = text(&change["head"]);
    let reviewers = array(&change["reviewers"])
        .iter()
        .take(MAX_REVIEWERS)
        .map(text)
        .filter(|login| !login.is_empty())
        .map(str::to_owned)
        .collect();
    Some(Change {
        extra: metadata(change, &host),
        instance,
        repo: repo.into(),
        number,
        title: title.into(),
        stack: text(&change["stack"]).into(),
        author: text(&change["author"]).into(),
        author_label: text(&change["authorLabel"])
            .trim()
            .chars()
            .take(160)
            .collect(),
        viewer: Some(viewer.into()),
        draft: change["draft"].as_bool(),
        state: known_state(&change["state"], &["OPEN", "CLOSED", "MERGED"], "UNKNOWN"),
        head: head.into(),
        linear_commits: linear_commits(change, head),
        reviewers,
        reviews_complete: reviews.is_some(),
        reviews: reviews.unwrap_or_default(),
        ready_at: timestamp_or_empty(&change["readyAt"]),
        created_at: timestamp_or_empty(&change["createdAt"]),
    })
}

pub fn normalize(raw: &Value) -> Result<Snapshot, String> {
    let viewer = text(&raw["viewer"]).trim();
    let input = array(&raw["prs"]);
    if raw["schemaVersion"] != 1
        || viewer.is_empty()
        || !valid_timestamp(&raw["asOf"])
        || !raw["prs"].is_array()
        || input.len() > MAX_CHANGES
    {
        return Err("Snapshot v1 inválido.".into());
    }
    let mut seen = HashSet::new();
    let mut prs = Vec::with_capacity(input.len());
    for (index, record) in input.iter().enumerate() {
        let position = index + 1;
        let change = parse_change(record, raw, viewer)
            .ok_or_else(|| format!("Identidade ou registro inválido na mudança {position}."))?;
        if !seen.insert(change.key()) {
            return Err(format!("Identidade duplicada na mudança {position}."));
        }
        prs.push(change);
    }
    Ok(Snapshot {
        viewer: viewer.into(),
        as_of: text(&raw["asOf"]).into(),
        prs,
    })
}
