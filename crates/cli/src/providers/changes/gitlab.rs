use super::*;

impl Provider<'_> {
    pub(super) async fn gitlab(&self, path: &str, own: bool, change: &mut Value) -> Result<()> {
        if own
            && let Ok(detail) = self.get(path).await
            && detail["sha"] == change["head"]
        {
            change["merge"] = json!(match text(&detail["detailed_merge_status"]) {
                "conflict" => "conflict",
                "mergeable" => "ready",
                "not_approved" => "approvals",
                "requested_changes" => "changes",
                _ => "unknown",
            });
            if detail["head_pipeline"]["sha"] == change["head"] {
                change["ci"] = json!(ci(vec![text(&detail["head_pipeline"]["status"])]))
            }
        }
        if let Ok(reviewers) = self.get(&format!("{path}/reviewers")).await {
            change["reviewers"] = json!(
                items(&reviewers)
                    .iter()
                    .filter(|reviewer| reviewer["state"] == "unreviewed")
                    .map(|reviewer| &reviewer["user"]["username"])
                    .collect::<Vec<_>>()
            );
        }
        ensure!(!self.token.is_empty());
        let versions = self.pages(&format!("{path}/versions"), 3).await?;
        let mut reviews = vec![];
        for note in self.pages(&format!("{path}/notes"), 5).await? {
            let state = if note["system"] == true {
                match text(&note["body"]) {
                    "approved this merge request" => "APPROVED",
                    "unapproved this merge request" => "DISMISSED",
                    s if s.starts_with("requested changes") => "CHANGES_REQUESTED",
                    _ => continue,
                }
            } else {
                "COMMENTED"
            };
            let commit = versions
                .iter()
                .filter(|v| text(&v["created_at"]) <= text(&note["created_at"]))
                .max_by_key(|v| text(&v["created_at"]))
                .map(|v| text(&v["head_commit_sha"]))
                .unwrap_or("");
            reviews.push(event(
                &note["author"],
                "username",
                state,
                &note["created_at"],
                note["position"]["head_sha"].as_str().unwrap_or(commit),
            ));
        }
        apply_gitlab_withdrawals(&mut reviews);
        change["reviews"] = json!(reviews);
        change["reviewsComplete"] = json!(true);
        Ok(())
    }
}

/// A withdrawn approval still counts as review activity.
fn apply_gitlab_withdrawals(reviews: &mut Vec<Value>) {
    let mut withdrawn = HashMap::new();
    for review in reviews.iter() {
        if review["state"] == "DISMISSED" {
            withdrawn.insert(
                text(&review["by"]).to_lowercase(),
                text(&review["at"]).to_string(),
            );
        }
    }
    reviews.retain(|review| review["state"] != "DISMISSED");
    for review in reviews.iter_mut() {
        if review["state"] == "APPROVED"
            && withdrawn
                .get(&text(&review["by"]).to_lowercase())
                .is_some_and(|at| at.as_str() >= text(&review["at"]))
        {
            review["state"] = json!("COMMENTED")
        }
    }
}
