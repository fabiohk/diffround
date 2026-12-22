use super::*;

impl Provider<'_> {
    async fn github_author_status(&self, repo: &str, path: &str, head: &str, change: &mut Value) {
        let detail = self.get(path).await.unwrap_or_default();
        if detail["head"]["sha"] == head {
            change["merge"] = json!(match text(&detail["mergeable_state"]) {
                "dirty" => "conflict",
                "clean" | "has_hooks" => "ready",
                _ => "unknown",
            });
        }
        let api = format!("/repos/{repo}/commits/{head}");
        let checks = self
            .get(&format!("{api}/check-runs?per_page=100"))
            .await
            .unwrap_or_default();
        let statuses = self
            .get(&format!("{api}/status?per_page=100"))
            .await
            .unwrap_or_default();
        let mut states: Vec<_> = items(&statuses["statuses"])
            .iter()
            .map(|s| text(&s["state"]))
            .collect();
        if checks["total_count"] == items(&checks["check_runs"]).len() {
            states.extend(items(&checks["check_runs"]).iter().map(|s| {
                if s["status"] == "completed" {
                    text(&s["conclusion"])
                } else {
                    "pending"
                }
            }))
        }
        change["ci"] = json!(ci(states));
    }

    pub(super) async fn github(
        &self,
        repo: &str,
        path: &str,
        viewer: &str,
        own: bool,
        change: &mut Value,
    ) -> Result<()> {
        let head = text(&change["head"]).to_owned();
        if own && is_commit_hash(&head) {
            self.github_author_status(repo, path, &head, change).await;
        }
        let mut reviews = vec![];
        for review in self.pages(&format!("{path}/reviews"), 3).await? {
            if review["state"] == "PENDING" {
                continue;
            }
            ensure!(matches!(
                text(&review["user"]["type"]),
                "User" | "Bot" | "Mannequin"
            ));
            reviews.push(event(
                &review["user"],
                "login",
                text(&review["state"]),
                &review["submitted_at"],
                text(&review["commit_id"]),
            ));
        }
        if let Some(commits) = self.github_ancestry(repo, viewer, &reviews, &head).await {
            change["linearCommits"] = json!(commits);
        }
        change["reviews"] = json!(reviews);
        change["reviewsComplete"] = json!(true);
        Ok(())
    }

    // Only report commits since review when the entire comparison is available
    // and every commit is a direct, detail-parent successor of the previous one.
    async fn github_ancestry(
        &self,
        repo: &str,
        viewer: &str,
        reviews: &[Value],
        head: &str,
    ) -> Option<Value> {
        let last_review = reviews
            .iter()
            .filter(|review| text(&review["by"]).eq_ignore_ascii_case(viewer))
            .max_by_key(|review| text(&review["at"]))?;
        let from = text(&last_review["commit"]);
        if last_review["state"] == "DISMISSED"
            || !is_commit_hash(from)
            || !is_commit_hash(head)
            || from == head
        {
            return None;
        }
        let comparison = self
            .get(&format!("/repos/{repo}/compare/{from}...{head}"))
            .await
            .ok()?;
        let commits = items(&comparison["commits"]);
        if comparison["status"] != "ahead"
            || comparison["behind_by"] != 0
            || comparison["merge_base_commit"]["sha"] != from
            || comparison["total_commits"] != commits.len()
            || comparison["ahead_by"] != commits.len()
        {
            return None;
        }

        let mut chain = vec![from];
        let mut previous = from;
        for commit in commits {
            let sha = text(&commit["sha"]);
            let [parent] = items(&commit["parents"]) else {
                return None;
            };
            if sha.len() != 40
                || !is_commit_hash(sha)
                || chain.contains(&sha)
                || parent["sha"] != previous
            {
                return None;
            }
            chain.push(sha);
            previous = sha;
        }
        (previous == head).then(|| json!(chain))
    }
}
