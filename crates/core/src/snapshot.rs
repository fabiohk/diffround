use super::{DateTime, Snapshot};
use serde_json::{Value as V, json};
use std::collections::HashSet;

pub const MAX_BYTES: u64 = 5 * 1024 * 1024;
fn text(v: &V) -> &str {
    v.as_str().unwrap_or("")
}
fn time(v: &V) -> bool {
    DateTime::parse_from_rfc3339(text(v)).is_ok()
}
fn nat(v: &V) -> bool {
    v.as_u64().is_some_and(|n| n <= 9007199254740991)
}
fn valid(s: &str, extra: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || extra.contains(b as char))
}
fn arr(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn short(v: &V, n: usize) -> String {
    text(v).chars().take(n).collect()
}
fn release(v: &V) -> V {
    let changes = &v["changes"];
    let outside = &v["outside"];
    if !changes.is_array()
        || arr(changes).len() > 250
        || arr(changes)
            .iter()
            .any(|c| !nat(&c["number"]) || c["number"] == 0 || text(&c["title"]).is_empty())
    {
        return V::Null;
    }
    let complete = v["complete"] == true
        && outside.is_array()
        && arr(outside).len() <= 100
        && arr(outside).iter().all(|s| !text(s).trim().is_empty());
    let changes:Vec<_>=arr(changes).iter().map(|c|json!({"number":c["number"],"title":short(&c["title"],250),"covered":c["covered"].as_bool()})).collect();
    let outside: Vec<_> = arr(outside)
        .iter()
        .take(100)
        .map(|s| short(s, 180))
        .filter(|s| !s.is_empty())
        .collect();
    json!({ "complete":complete,"changes":changes,"outside":outside })
}

pub fn normalize(raw: &V) -> Result<Snapshot, String> {
    let viewer = text(&raw["viewer"]).trim();
    let input = &raw["prs"];
    if raw["schemaVersion"] != 1
        || viewer.is_empty()
        || !time(&raw["asOf"])
        || !input.is_array()
        || arr(input).len() > 10000
    {
        return Err("Snapshot v1 inválido.".into());
    }
    let mut seen = HashSet::new();
    let mut prs = Vec::new();
    for (i, p) in arr(input).iter().enumerate() {
        let id = &p["identity"];
        let provider = text(&id["provider"]);
        let host = text(&id["host"]).to_ascii_lowercase();
        let repo = text(&id["project"]);
        let mut parts = host.split(':');
        let domain = parts.next().unwrap();
        let port = parts.next();
        let instance = format!("{provider}@{host}");
        let user = raw["viewers"]
            .get(&instance)
            .map(|v| text(v).trim())
            .unwrap_or(viewer);
        if !valid(provider, "-")
            || !provider.as_bytes()[0].is_ascii_lowercase()
            || provider != provider.to_ascii_lowercase()
            || !valid(domain, ".-")
            || !domain.as_bytes()[0].is_ascii_alphanumeric()
            || !domain.as_bytes().last().unwrap().is_ascii_alphanumeric()
            || port.is_some_and(|s| s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()))
            || parts.next().is_some()
            || !repo.contains('/')
            || !repo.split('/').all(|s| valid(s, "_.-"))
            || !valid(text(&id["id"]), "_-")
            || !nat(&p["number"])
            || p["number"] == 0
            || text(&p["title"]).trim().is_empty()
            || user.is_empty()
        {
            return Err(format!(
                "Identidade ou registro inválido na mudança {}.",
                i + 1
            ));
        }
        if !seen.insert(format!("{instance}/{repo}#{}", text(&id["id"]))) {
            return Err(format!("Identidade duplicada na mudança {}.", i + 1));
        }
        let history = &p["reviews"];
        let complete = p["capabilities"]["reviews"] == true
            && p["reviewsComplete"] == true
            && history.is_array()
            && arr(history).iter().all(|r| {
                !text(&r["by"]).trim().is_empty()
                    && matches!(text(&r["actorType"]), "human" | "bot")
                    && matches!(
                        text(&r["state"]),
                        "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "PENDING" | "DISMISSED"
                    )
                    && time(&r["at"])
            });
        let reviews:Vec<_>=arr(history).iter().filter(|_|complete).map(|r|json!({"by":r["by"],"at":r["at"],"state":r["state"],"actorType":r["actorType"],"commit":r["commit"].as_str().filter(|s|!s.is_empty())})).collect();
        let mut unique = HashSet::new();
        let chain = arr(&p["linearCommits"]);
        let head = text(&p["head"]);
        let chain = if p["capabilities"]["commitAncestry"] == true
            && chain.last().is_some_and(|c| c == head)
            && chain
                .iter()
                .all(|c| !text(c).is_empty() && unique.insert(text(c)))
        {
            chain
        } else {
            &[]
        };
        let size = &p["size"];
        let size=["files","additions","deletions"].iter().all(|k|nat(&size[*k])).then(||json!({"files":size["files"],"additions":size["additions"],"deletions":size["deletions"]}));
        let url = url::Url::parse(text(&p["webUrl"]))
            .ok()
            .filter(|u| {
                matches!(u.scheme(), "https" | "http")
                    && u.username().is_empty()
                    && u.password().is_none()
                    && u.query().is_none()
                    && u.fragment().is_none()
                    && u[url::Position::BeforeHost..url::Position::AfterPort] == host
            })
            .map(String::from);
        let reviewers: Vec<_> = arr(&p["reviewers"])
            .iter()
            .take(100)
            .map(text)
            .filter(|s| !s.is_empty())
            .collect();
        let mut item = json!({"identity":{"provider":provider,"project":repo,"id":id["id"],"host":host},"instance":instance,"viewer":user,"size":size,"webUrl":url,"release":release(&p["release"]),"reviewers":reviewers,"approvalsRequired":nat(&p["approvalsRequired"]).then_some(&p["approvalsRequired"]),"base":text(&p["base"]),"repo":repo,"number":p["number"],"title":p["title"],"stack":text(&p["stack"]),"author":text(&p["author"]),"authorLabel":text(&p["authorLabel"]).trim().chars().take(160).collect::<String>(),"draft":p["draft"].as_bool(),"head":head,"reviewsComplete":complete,"reviews":reviews,"linearCommits":chain});
        for k in ["readyAt", "createdAt"] {
            item[k] = if time(&p[k]) { p[k].clone() } else { json!("") }
        }
        for (k, allowed, default) in [
            ("state", &["OPEN", "CLOSED", "MERGED"][..], "UNKNOWN"),
            ("ci", &["passed", "pending", "failed"], "unknown"),
            (
                "merge",
                &["ready", "conflict", "changes", "approvals"],
                "unknown",
            ),
        ] {
            item[k] = if allowed.contains(&text(&p[k])) {
                p[k].clone()
            } else {
                json!(default)
            }
        }
        prs.push(serde_json::from_value(item).map_err(|e| e.to_string())?);
    }
    Ok(Snapshot {
        viewer: viewer.into(),
        as_of: text(&raw["asOf"]).into(),
        prs,
    })
}
