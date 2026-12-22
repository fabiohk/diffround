//! Map provider records to review queue entries, then enrich non-drafts with
//! review history. A history failure leaves the change visible but incomplete.
use super::*;

fn is_commit_hash(s: &str) -> bool {
    (7..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn ci(states: Vec<&str>) -> &'static str {
    let mut pending = false;
    let mut unknown = states.is_empty();
    for state in states {
        match state {
            "failed" | "failure" | "error" | "timed_out" | "cancelled" | "action_required"
            | "startup_failure" | "stale" | "FAILED" | "STOPPED" => return "failed",
            "success" | "neutral" | "skipped" | "SUCCESSFUL" => (),
            "pending" | "running" | "in_progress" | "queued" | "INPROGRESS" | "created" => {
                pending = true
            }
            _ => unknown = true,
        }
    }
    if pending {
        "pending"
    } else if unknown {
        "unknown"
    } else {
        "passed"
    }
}

/// Borrow the fields used by the queue. Never copy an entire provider response
/// into a snapshot, which would also expose descriptions and other private data.
struct ChangeFields<'a> {
    number: &'a Value,
    author: &'a Value,
    head: &'a Value,
    base: &'a Value,
    url_segment: &'static str,
    reviewers: &'a Value,
    login_key: &'static str,
    created_at: &'a Value,
    draft: Option<bool>,
}

fn change_fields<'a>(id: &str, repo: &str, raw: &'a Value) -> Result<ChangeFields<'a>> {
    let fields = match id {
        "github" => {
            ensure!(
                raw["state"] == "open"
                    && text(&raw["base"]["repo"]["full_name"]).eq_ignore_ascii_case(repo)
            );
            ChangeFields {
                number: &raw["number"],
                author: &raw["user"]["login"],
                head: &raw["head"]["sha"],
                base: &raw["base"]["ref"],
                url_segment: "pull",
                reviewers: &raw["requested_reviewers"],
                login_key: "login",
                created_at: &raw["created_at"],
                draft: raw["draft"].as_bool(),
            }
        }
        "gitlab" => {
            ensure!(raw["state"] == "opened");
            ChangeFields {
                number: &raw["iid"],
                author: &raw["author"]["username"],
                head: &raw["sha"],
                base: &raw["target_branch"],
                url_segment: "-/merge_requests",
                reviewers: &raw["reviewers"],
                login_key: "username",
                created_at: &raw["created_at"],
                draft: raw["draft"].as_bool().or(raw["work_in_progress"].as_bool()),
            }
        }
        _ => {
            ensure!(
                raw["state"] == "OPEN"
                    && text(&raw["destination"]["repository"]["full_name"])
                        .eq_ignore_ascii_case(repo)
            );
            ChangeFields {
                number: &raw["id"],
                author: &raw["author"]["uuid"],
                head: &raw["source"]["commit"]["hash"],
                base: &raw["destination"]["branch"]["name"],
                url_segment: "pull-requests",
                reviewers: &raw["reviewers"],
                login_key: "uuid",
                created_at: &raw["created_on"],
                draft: raw["draft"].as_bool(),
            }
        }
    };

    Ok(fields)
}

fn row(id: &str, host: &str, repo: &str, raw: &Value) -> Result<Value> {
    let fields = change_fields(id, repo, raw)?;
    let number = fields.number;
    let title = text(&raw["title"]);
    ensure!(
        number.as_u64().unwrap_or(0) > 0 && !title.trim().is_empty(),
        "Registro inválido."
    );

    let reviewers: Vec<_> = items(fields.reviewers)
        .iter()
        .filter_map(|reviewer| reviewer[fields.login_key].as_str())
        .collect();
    let head = text(fields.head);
    let head = if is_commit_hash(head) {
        head.to_lowercase()
    } else {
        String::new()
    };
    let author_label = if id == "bitbucket" {
        text(&raw["author"]["display_name"])
    } else {
        ""
    };
    let url_segment = fields.url_segment;

    Ok(json!({
        "identity": {
            "provider": id,
            "host": host,
            "project": repo,
            "id": number.to_string()
        },
        "number": number,
        "author": fields.author,
        "authorLabel": author_label,
        "head": head,
        "base": fields.base,
        "title": title.chars().take(400).collect::<String>(),
        "state": "OPEN",
        "createdAt": fields.created_at,
        "draft": fields.draft,
        "reviewers": reviewers,
        "webUrl": format!("https://{host}/{repo}/{url_segment}/{number}"),
        "reviewsComplete": false,
        "reviews": [],
        "linearCommits": [],
        "capabilities": { "reviews": true, "commitAncestry": true }
    }))
}

fn event(user: &Value, login: &str, state: &str, at: &Value, commit: &str) -> Value {
    let by = text(&user[login]);
    let bot = matches!(text(&user["type"]), "Bot" | "AppUser" | "app_user")
        || by.ends_with("[bot]")
        || by.ends_with("-bot");
    json!({
        "by": by,
        "state": state,
        "at": at,
        "commit": commit,
        "actorType": if bot { "bot" } else { "human" }
    })
}

fn normalize_bitbucket_users(change: &mut Value) {
    change["author"] = json!(uuid(text(&change["author"])).unwrap_or_default());
    change["reviewers"] = json!(
        items(&change["reviewers"])
            .iter()
            .filter_map(|v| uuid(text(v)))
            .collect::<Vec<_>>()
    );
}

fn normalize_bitbucket_reviews(change: &mut Value) {
    if let Some(reviews) = change["reviews"].as_array_mut() {
        for review in reviews {
            review["by"] = json!(uuid(text(&review["by"])).unwrap_or_default());
        }
    }
    let reviews = change["reviews"].take();
    if let Some(names) = change["reviewers"].as_array_mut() {
        names.retain(|n| !items(&reviews).iter().any(|r| r["by"] == *n));
    }
    change["reviews"] = reviews;
}

impl Provider<'_> {
    pub(super) async fn changes(
        &self,
        repo: &str,
        viewer: &str,
        limit: usize,
        warnings: &mut Vec<String>,
    ) -> Result<Vec<Value>> {
        let (route, query) = match self.id {
            "github" => (
                format!("/repos/{repo}/pulls"),
                "state=open&sort=updated&direction=desc&per_page",
            ),
            "gitlab" => (
                format!("/projects/{}/merge_requests", repo.replace('/', "%2F")),
                "state=opened&scope=all&order_by=updated_at&sort=desc&per_page",
            ),
            _ => (
                format!("/repositories/{repo}/pullrequests"),
                "state=OPEN&sort=-updated_on&pagelen",
            ),
        };
        let data = self.get(&format!("{route}?{query}={limit}")).await?;
        let rows = if self.id == "bitbucket" {
            &data["values"]
        } else {
            &data
        };
        let rows = rows.as_array().context("Lista inválida.")?;
        if rows.len() >= limit {
            warnings.push(format!("Limite de {limit} mudanças em {repo}."))
        }
        let jobs = rows
            .iter()
            .take(limit)
            .map(|raw| self.enrich(repo, viewer, &route, raw))
            .collect::<Vec<_>>();
        let mut pending = stream::iter(jobs).buffered(HISTORIES_PER_REPO);
        let mut changes = Vec::new();
        while let Some((change, warning)) = pending.try_next().await? {
            changes.push(change);
            warnings.extend(warning);
        }
        Ok(changes)
    }

    async fn enrich(
        &self,
        repo: &str,
        viewer: &str,
        route: &str,
        raw: &Value,
    ) -> Result<(Value, Option<String>)> {
        let mut warning = None;
        let mut change = row(self.id, self.host(), repo, raw)?;
        if self.id == "bitbucket" {
            normalize_bitbucket_users(&mut change);
        }
        // A missing draft flag does not prove that this PR is ready for review.
        if change["draft"] == false {
            let path = format!("{route}/{}", change["number"]);
            let own = text(&change["author"]).eq_ignore_ascii_case(viewer);
            let history = match self.id {
                "github" => self.github(repo, &path, viewer, own, &mut change).await,
                "gitlab" => self.gitlab(&path, own, &mut change).await,
                _ => self.bitbucket(&path, raw, own, &mut change).await,
            };
            if history.is_err() {
                warning = Some(format!(
                    "Histórico incompleto em {repo}#{}.",
                    change["number"]
                ));
            }
            if self.id == "gitlab"
                && change["reviewsComplete"] == true
                && needs_chain(&change, viewer)
                && let Ok(commits) = self.pages(&format!("{path}/commits"), 3).await
            {
                change["linearCommits"] =
                    json!(chain(&commits, text(&change["head"]), "id", "parent_ids"));
            }
        }
        if self.id == "bitbucket" {
            normalize_bitbucket_reviews(&mut change);
        }
        Ok((change, warning))
    }

    async fn pages(&self, path: &str, max: usize) -> Result<Vec<Value>> {
        let mut out = vec![];
        let param = if self.id == "bitbucket" {
            "pagelen"
        } else {
            "per_page"
        };
        for page in 1..=max {
            let data = self.get(&format!("{path}?{param}=100&page={page}")).await?;
            let rows = if self.id == "bitbucket" {
                &data["values"]
            } else {
                &data
            };
            let rows = rows.as_array().context("Histórico inválido.")?;
            out.extend_from_slice(rows);
            if rows.len() < 100 && data.get("next").is_none() {
                return Ok(out);
            }
        }
        bail!("Histórico incompleto.")
    }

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

    async fn github(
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

    async fn gitlab(&self, path: &str, own: bool, change: &mut Value) -> Result<()> {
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

    async fn bitbucket(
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

fn needs_chain(change: &Value, viewer: &str) -> bool {
    items(&change["reviews"]).iter().any(|review| {
        text(&review["by"]).eq_ignore_ascii_case(viewer) && review["commit"] != change["head"]
    })
}

// Stop at a branch point, missing parent or cycle. Never infer ancestry from dates.
fn chain<'a>(commits: &'a [Value], head: &'a str, field: &str, parents: &str) -> Vec<&'a str> {
    let mut result = vec![head];
    let mut current = head;
    while let Some(c) = commits.iter().find(|c| c[field] == current) {
        let [parent] = items(&c[parents]) else { break };
        let sha = parent.as_str().unwrap_or_else(|| text(&parent["hash"]));
        if !is_commit_hash(sha) || result.len() > 250 || result.contains(&sha) {
            return vec![];
        }
        result.push(sha);
        current = sha;
    }
    result.reverse();
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    pub(super) fn mock(id: &str, routes: &[(&str, Value)]) -> Provider<'static> {
        let mut provider =
            Provider::new(IDS.into_iter().find(|s| s == &id).unwrap(), true).unwrap();
        provider.token = "test-only".into();
        provider.fixtures = Some(
            routes
                .iter()
                .map(|(k, v)| (k.to_string(), v.clone()))
                .collect(),
        );
        provider
    }

    #[test]
    fn gitlab_notes_are_bound_to_head() {
        let p = mock(
            "gitlab",
            &[
                (
                    "/1/versions?per_page=100&page=1",
                    json!([
                        {"created_at": "2025-02-01T00:00:00Z", "head_commit_sha": "12345678"}
                    ]),
                ),
                (
                    "/1/notes?per_page=100&page=1",
                    json!([
                        {
                            "author": {"username": "alice"},
                            "system": true,
                            "body": "approved this merge request",
                            "created_at": "2025-02-02T00:00:00Z"
                        }
                    ]),
                ),
            ],
        );
        let mut row = json!({});
        block_on(p.gitlab("/1", false, &mut row)).unwrap();
        assert_eq!(row["reviews"][0]["commit"], "12345678");
        assert_eq!(row["reviews"][0]["state"], "APPROVED");
    }

    #[test]
    fn bitbucket_matches_partial_hash_and_drops_outstanding_request() {
        let p = mock(
            "bitbucket",
            &[
                (
                    "/1/commits?pagelen=100&page=1",
                    json!({
                        "values": [{"hash": "123456789ab", "parents": [{"hash": "a12345678"}]}]
                    }),
                ),
                (
                    "/1/activity?pagelen=100&page=1",
                    json!({
                        "values": [{"approval": {
                            "user": {"uuid": "alice"},
                            "date": "2025-02-01T00:00:00Z"
                        }}]
                    }),
                ),
            ],
        );
        let mut row = json!({"head": "1234567", "reviewers": ["alice"]});
        block_on(p.bitbucket("/1", &json!({"participants": []}), false, &mut row)).unwrap();
        assert_eq!(row["reviews"][0]["commit"], "123456789ab");
        assert_eq!(row["reviews"][0]["state"], "COMMENTED");
        assert_eq!(row["reviewers"], json!([]));
    }

    #[test]
    fn github_pending_review_is_private() {
        let p = mock(
            "github",
            &[(
                "/1/reviews?per_page=100&page=1",
                json!([{"state": "PENDING"}]),
            )],
        );
        let mut row = json!({});
        block_on(p.github("owner/repo", "/1", "alice", false, &mut row)).unwrap();
        assert_eq!(row["reviews"], json!([]));
        assert_eq!(row["reviewsComplete"], true);
    }

    #[test]
    fn validate_path_and_parent_edges() {
        for name in [
            "http://evil/repo",
            "org/..",
            "org/a?x",
            "org%2f/foo",
            "org/a/b",
        ] {
            assert!(project("github", name).is_err())
        }
        let commits = json!([{"id": "aaaaaaa", "parent_ids": ["bbbbbbb", "ccccccc"]}]);
        assert_eq!(
            chain(items(&commits), "aaaaaaa", "id", "parent_ids"),
            vec!["aaaaaaa"]
        );
    }
}

#[cfg(test)]
mod boundaries {
    use super::tests::mock;
    use super::*;
    #[test]
    fn github_ancestry_requires_complete_linear_comparison() {
        let from = "a".repeat(40);
        let head = "b".repeat(40);
        let review = json!({
            "user": {"login": "viewer", "type": "User"},
            "state": "COMMENTED",
            "commit_id": from,
            "submitted_at": "2025-01-01T00:00:00Z"
        });
        let compare = json!({
            "status": "ahead",
            "behind_by": 0,
            "ahead_by": 1,
            "merge_base_commit": {"sha": from},
            "total_commits": 1,
            "commits": [{"sha": head, "parents": [{"sha": from}]}]
        });
        for (k, v) in [
            ("", json!(null)),
            ("total_commits", json!(3)),
            ("status", json!("diverged")),
            ("behind_by", json!(1)),
            ("merge_base_commit", json!({"sha": "different"})),
            (
                "commits",
                json!([{"sha": head, "parents": [{"sha": from}, {"sha": "second"}]}]),
            ),
        ] {
            let mut data = compare.clone();
            if !k.is_empty() {
                data[k] = v;
            }
            let p = mock(
                "github",
                &[
                    ("/1/reviews?per_page=100&page=1", json!([review])),
                    (&format!("/repos/owner/repo/compare/{from}...{head}"), data),
                ],
            );
            let mut row = json!({"head": head, "linearCommits": []});
            block_on(p.github("owner/repo", "/1", "viewer", false, &mut row)).unwrap();
            assert_eq!(row["reviewsComplete"], true);
            assert_eq!(
                items(&row["linearCommits"]).len(),
                if k.is_empty() { 2 } else { 0 },
                "{k}"
            );
        }
    }

    #[test]
    fn partial_history_cannot_turn_into_first_review() {
        let route = "/repos/org/repo/pulls?state=open&sort=updated&direction=desc&per_page=10";
        let response = json!([
            {
                "number": 1,
                "title": "PR",
                "state": "open",
                "base": {"repo": {"full_name": "org/repo"}},
                "head": {"sha": "a".repeat(40)},
                "draft": false,
                "requested_reviewers": [{"login": "me"}],
                "body": "never forward this"
            }
        ]);
        let p = mock(
            "github",
            &[
                (route, response),
                (
                    "/repos/org/repo/pulls/1/reviews?per_page=100&page=1",
                    json!(vec![json!({}); 100]),
                ),
            ],
        );
        let mut warnings = vec![];
        let rows = block_on(p.changes("org/repo", "me", 10, &mut warnings)).unwrap();
        assert_eq!(rows[0]["reviewers"], json!(["me"]));
        assert_eq!(rows[0]["reviewsComplete"], false);
        assert!(!warnings.is_empty());
        assert!(!rows[0].to_string().contains("never forward"));
        assert!(block_on(p.changes("other/repo", "me", 10, &mut vec![])).is_err());
    }

    #[test]
    fn bitbucket_canonical_ids_and_unknown_drafts() {
        let s = "12345678-abcd-0123-abcd-123456789abc";
        assert_eq!(
            uuid(&format!("{{{}}}", s.to_uppercase())).as_deref(),
            Some(s)
        );
        assert!(uuid("alice").is_none());
        let raw = json!({
            "id": 1,
            "state": "OPEN",
            "title": "Untitled",
            "destination": {"repository": {"full_name": "owner/repo"}}
        });
        let r = row("bitbucket", "bitbucket.org", "owner/repo", &raw).unwrap();
        assert!(r["draft"].is_null());
        assert_eq!(r["reviewsComplete"], false);
    }

    #[test]
    fn ci_precedence() {
        assert_eq!(ci(vec!["running", "error"]), "failed");
        assert_eq!(ci(vec!["success", "queued"]), "pending");
        assert_eq!(ci(vec!["success", "unknown"]), "unknown");
        assert_eq!(ci(vec![]), "unknown");
    }
}
