use super::*;

impl Provider<'_> {
    pub(super) async fn bitbucket(
        &self,
        path: &str,
        raw: &Value,
        own: bool,
        change: &mut Value,
    ) -> Result<()> {
        ensure!(!self.token.is_empty());
        let commits = self.pages(&format!("{path}/commits"), 3).await?;
        let expand = |short: &str| {
            commits
                .iter()
                .map(|c| text(&c["hash"]))
                .find(|sha| is_commit_hash(short) && sha.starts_with(short))
                .unwrap_or("")
        };
        let head = expand(text(&change["head"]));
        ensure!(!head.is_empty());
        change["head"] = json!(head);
        change["linearCommits"] = json!(chain(&commits, head, "hash", "parents"));
        if own && let Ok(statuses) = self.pages(&format!("{path}/statuses"), 1).await {
            let head_statuses = statuses
                .iter()
                .filter(|status| status["commit"]["hash"] == head)
                .map(|status| text(&status["state"]))
                .collect();
            change["ci"] = json!(ci(head_statuses));
        }
        let activity = self.pages(&format!("{path}/activity"), 5).await?;
        let mut reviews = vec![];
        for entry in &activity {
            for (kind, state) in [
                ("approval", "APPROVED"),
                ("changes_requested", "CHANGES_REQUESTED"),
                ("comment", "COMMENTED"),
            ] {
                let action = &entry[kind];
                if !action.is_object() || action["deleted"] == true || action["pending"] == true {
                    continue;
                }
                let at = if kind == "comment" {
                    &action["created_on"]
                } else {
                    &action["date"]
                };
                let participant = items(&raw["participants"])
                    .iter()
                    .find(|a| a["user"]["uuid"] == action["user"]["uuid"]);
                let withdrawn = match kind {
                    "approval" => !participant.is_some_and(|a| a["approved"] == true),
                    "changes_requested" => {
                        !participant.is_some_and(|a| a["state"] == "changes_requested")
                    }
                    _ => false,
                };
                let updates = activity.iter().filter_map(|a| a.get("update"));
                let commit = if updates.clone().next().is_none() {
                    text(&change["head"])
                } else {
                    updates
                        .filter(|u| text(&u["date"]) <= text(at))
                        .max_by_key(|u| text(&u["date"]))
                        .map(|u| text(&u["source"]["commit"]["hash"]))
                        .unwrap_or("")
                };
                reviews.push(event(
                    &action["user"],
                    "uuid",
                    if withdrawn { "COMMENTED" } else { state },
                    at,
                    expand(commit),
                ));
            }
        }
        if let Some(names) = change["reviewers"].as_array_mut() {
            names.retain(|name| !reviews.iter().any(|action| action["by"] == *name));
        }
        change["reviews"] = json!(reviews);
        change["reviewsComplete"] = json!(true);
        Ok(())
    }
}
