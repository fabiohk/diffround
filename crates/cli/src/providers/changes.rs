use super::*;

fn hash(s: &str) -> bool {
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
fn row(id: &str, host: &str, repo: &str, r: &V) -> Result<V> {
    let (n, author, head, base, url, reviewers, login, created, draft) = match id {
        "github" => {
            ensure!(
                r["state"] == "open"
                    && text(&r["base"]["repo"]["full_name"]).eq_ignore_ascii_case(repo)
            );
            (
                &r["number"],
                &r["user"]["login"],
                &r["head"]["sha"],
                &r["base"]["ref"],
                "pull",
                &r["requested_reviewers"],
                "login",
                &r["created_at"],
                r["draft"].as_bool(),
            )
        }
        "gitlab" => {
            ensure!(r["state"] == "opened");
            (
                &r["iid"],
                &r["author"]["username"],
                &r["sha"],
                &r["target_branch"],
                "-/merge_requests",
                &r["reviewers"],
                "username",
                &r["created_at"],
                r["draft"].as_bool().or(r["work_in_progress"].as_bool()),
            )
        }
        _ => {
            ensure!(
                r["state"] == "OPEN"
                    && text(&r["destination"]["repository"]["full_name"])
                        .eq_ignore_ascii_case(repo)
            );
            (
                &r["id"],
                &r["author"]["uuid"],
                &r["source"]["commit"]["hash"],
                &r["destination"]["branch"]["name"],
                "pull-requests",
                &r["reviewers"],
                "uuid",
                &r["created_on"],
                r["draft"].as_bool(),
            )
        }
    };
    ensure!(
        n.as_u64().unwrap_or(0) > 0 && !text(&r["title"]).trim().is_empty(),
        "Registro inválido."
    );
    let reviewers: Vec<_> = items(reviewers)
        .iter()
        .filter_map(|x| x[login].as_str())
        .collect();
    let head = if hash(text(head)) {
        text(head).to_lowercase()
    } else {
        String::new()
    };
    Ok(
        json!({"identity":{"provider":id,"host":host,"project":repo,"id":n.to_string()},"number":n,"author":author,"authorLabel":if id=="bitbucket"{text(&r["author"]["display_name"])}else{""},"head":head,"base":base,"title":text(&r["title"]).chars().take(400).collect::<String>(),"state":"OPEN","createdAt":created,"draft":draft,"reviewers":reviewers,"webUrl":format!("https://{host}/{repo}/{url}/{n}"),"reviewsComplete":false,"reviews":[],"linearCommits":[],"capabilities":{"reviews":true,"commitAncestry":true}}),
    )
}
fn event(user: &V, login: &str, state: &str, at: &V, commit: &str) -> V {
    let by = text(&user[login]);
    let bot = matches!(text(&user["type"]), "Bot" | "AppUser" | "app_user")
        || by.ends_with("[bot]")
        || by.ends_with("-bot");
    json!({"by":by,"state":state,"at":at,"commit":commit,"actorType":if bot{"bot"}else{"human"}})
}
impl Provider<'_> {
    pub(super) fn changes(
        &self,
        repo: &str,
        viewer: &str,
        limit: usize,
        warnings: &mut Vec<String>,
    ) -> Result<Vec<V>> {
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
        let data = self.get(&format!("{route}?{query}={limit}"))?;
        let rows = if self.id == "bitbucket" {
            &data["values"]
        } else {
            &data
        };
        let rows = rows.as_array().context("Lista inválida.")?;
        if rows.len() >= limit {
            warnings.push(format!("Limite de {limit} mudanças em {repo}."))
        }
        let mut out = vec![];
        for r in rows.iter().take(limit) {
            let mut p = row(self.id, self.host(), repo, r)?;
            if self.id == "bitbucket" {
                p["author"] = json!(uuid(text(&p["author"])).unwrap_or_default());
                p["reviewers"] = json!(
                    items(&p["reviewers"])
                        .iter()
                        .filter_map(|v| uuid(text(v)))
                        .collect::<Vec<_>>()
                );
            }
            let path = format!("{route}/{}", p["number"]);
            if p["draft"] == false {
                let own = text(&p["author"]).eq_ignore_ascii_case(viewer);
                let result = match self.id {
                    "github" => self.github(repo, &path, viewer, own, &mut p),
                    "gitlab" => self.gitlab(&path, own, &mut p),
                    _ => self.bitbucket(&path, r, own, &mut p),
                };
                if self.id == "gitlab" && p["reviewsComplete"] == true && needs_chain(&p, viewer) {
                    if let Ok(commits) = self.pages(&format!("{path}/commits"), 3) {
                        p["linearCommits"] =
                            json!(chain(&commits, text(&p["head"]), "id", "parent_ids"));
                    }
                }
                if result.is_err() {
                    warnings.push(format!("Histórico incompleto em {repo}#{}.", p["number"]));
                }
            }
            if self.id == "bitbucket" {
                if let Some(reviews) = p["reviews"].as_array_mut() {
                    for review in reviews {
                        review["by"] = json!(uuid(text(&review["by"])).unwrap_or_default());
                    }
                }
                let reviews = p["reviews"].take();
                if let Some(names) = p["reviewers"].as_array_mut() {
                    names.retain(|n| !items(&reviews).iter().any(|r| r["by"] == *n));
                }
                p["reviews"] = reviews;
            }
            out.push(p);
        }
        Ok(out)
    }
    fn pages(&self, path: &str, max: usize) -> Result<Vec<V>> {
        let mut out = vec![];
        let param = if self.id == "bitbucket" {
            "pagelen"
        } else {
            "per_page"
        };
        for page in 1..=max {
            let data = self.get(&format!("{path}?{param}=100&page={page}"))?;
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
    fn github(&self, repo: &str, path: &str, viewer: &str, own: bool, p: &mut V) -> Result<()> {
        let head = text(&p["head"]).to_owned();
        if own && hash(&head) {
            let single = self.get(path).unwrap_or_default();
            if single["head"]["sha"] == head {
                p["merge"] = json!(match text(&single["mergeable_state"]) {
                    "dirty" => "conflict",
                    "clean" | "has_hooks" => "ready",
                    _ => "unknown",
                });
            }
            let api = format!("/repos/{repo}/commits/{head}");
            let checks = self
                .get(&format!("{api}/check-runs?per_page=100"))
                .unwrap_or_default();
            let statuses = self
                .get(&format!("{api}/status?per_page=100"))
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
            p["ci"] = json!(ci(states));
        }
        let mut reviews = vec![];
        for r in self.pages(&format!("{path}/reviews"), 3)? {
            if r["state"] == "PENDING" {
                continue;
            }
            ensure!(matches!(
                text(&r["user"]["type"]),
                "User" | "Bot" | "Mannequin"
            ));
            reviews.push(event(
                &r["user"],
                "login",
                text(&r["state"]),
                &r["submitted_at"],
                text(&r["commit_id"]),
            ));
        }
        if let Some(last) = reviews
            .iter()
            .filter(|r| text(&r["by"]).eq_ignore_ascii_case(viewer))
            .max_by_key(|r| text(&r["at"]))
        {
            let from = text(&last["commit"]);
            if last["state"] != "DISMISSED" && hash(from) && hash(&head) && from != head {
                if let Ok(c) = self.get(&format!("/repos/{repo}/compare/{from}...{head}")) {
                    let mut chain = vec![from];
                    for commit in items(&c["commits"]) {
                        if text(&commit["sha"]).len() != 40
                            || !hash(text(&commit["sha"]))
                            || chain.contains(&text(&commit["sha"]))
                            || commit["parents"][0]["sha"] != *chain.last().unwrap()
                            || items(&commit["parents"]).len() != 1
                        {
                            break;
                        }
                        chain.push(text(&commit["sha"]));
                    }
                    if chain.last() == Some(&head.as_str())
                        && c["status"] == "ahead"
                        && c["behind_by"] == 0
                        && c["merge_base_commit"]["sha"] == from
                        && c["total_commits"] == chain.len() - 1
                        && items(&c["commits"]).len() == chain.len() - 1
                        && c["ahead_by"] == chain.len() - 1
                    {
                        p["linearCommits"] = json!(chain)
                    }
                }
            }
        }
        p["reviews"] = json!(reviews);
        p["reviewsComplete"] = json!(true);
        Ok(())
    }
    fn gitlab(&self, path: &str, own: bool, p: &mut V) -> Result<()> {
        if own {
            if let Ok(detail) = self.get(path) {
                if detail["sha"] == p["head"] {
                    p["merge"] = json!(match text(&detail["detailed_merge_status"]) {
                        "conflict" => "conflict",
                        "mergeable" => "ready",
                        "not_approved" => "approvals",
                        "requested_changes" => "changes",
                        _ => "unknown",
                    });
                    if detail["head_pipeline"]["sha"] == p["head"] {
                        p["ci"] = json!(ci(vec![text(&detail["head_pipeline"]["status"])]))
                    }
                }
            }
        }
        if let Ok(rev) = self.get(&format!("{path}/reviewers")) {
            p["reviewers"] = json!(
                items(&rev)
                    .iter()
                    .filter(|r| r["state"] == "unreviewed")
                    .map(|r| &r["user"]["username"])
                    .collect::<Vec<_>>()
            );
        }
        ensure!(!self.token.is_empty());
        let versions = self.pages(&format!("{path}/versions"), 3)?;
        let mut reviews = vec![];
        for r in self.pages(&format!("{path}/notes"), 5)? {
            let state = if r["system"] == true {
                match text(&r["body"]) {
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
                .filter(|v| text(&v["created_at"]) <= text(&r["created_at"]))
                .max_by_key(|v| text(&v["created_at"]))
                .map(|v| text(&v["head_commit_sha"]))
                .unwrap_or("");
            reviews.push(event(
                &r["author"],
                "username",
                state,
                &r["created_at"],
                r["position"]["head_sha"].as_str().unwrap_or(commit),
            ));
        }
        let mut withdrawn = HashMap::new();
        for r in &reviews {
            if r["state"] == "DISMISSED" {
                withdrawn.insert(text(&r["by"]).to_lowercase(), text(&r["at"]).to_string());
            }
        }
        reviews.retain(|r| r["state"] != "DISMISSED");
        for r in &mut reviews {
            if r["state"] == "APPROVED"
                && withdrawn
                    .get(&text(&r["by"]).to_lowercase())
                    .is_some_and(|at| at.as_str() >= text(&r["at"]))
            {
                r["state"] = json!("COMMENTED")
            }
        }
        p["reviews"] = json!(reviews);
        p["reviewsComplete"] = json!(true);
        Ok(())
    }
    fn bitbucket(&self, path: &str, row: &V, own: bool, p: &mut V) -> Result<()> {
        ensure!(!self.token.is_empty());
        let commits = self.pages(&format!("{path}/commits"), 3)?;
        let expand = |short: &str| {
            commits
                .iter()
                .map(|c| text(&c["hash"]))
                .find(|sha| hash(short) && sha.starts_with(short))
                .unwrap_or("")
        };
        let head = expand(text(&p["head"]));
        ensure!(!head.is_empty());
        p["head"] = json!(head);
        p["linearCommits"] = json!(chain(&commits, head, "hash", "parents"));
        if own {
            if let Ok(statuses) = self.pages(&format!("{path}/statuses"), 1) {
                p["ci"] = json!(ci(statuses
                    .iter()
                    .filter(|s| s["commit"]["hash"] == head)
                    .map(|s| text(&s["state"]))
                    .collect()));
            }
        }
        let activity = self.pages(&format!("{path}/activity"), 5)?;
        let mut reviews = vec![];
        for entry in &activity {
            for (k, state) in [
                ("approval", "APPROVED"),
                ("changes_requested", "CHANGES_REQUESTED"),
                ("comment", "COMMENTED"),
            ] {
                let r = &entry[k];
                if !r.is_object() || r["deleted"] == true || r["pending"] == true {
                    continue;
                }
                let at = if k == "comment" {
                    &r["created_on"]
                } else {
                    &r["date"]
                };
                let participant = items(&row["participants"])
                    .iter()
                    .find(|a| a["user"]["uuid"] == r["user"]["uuid"]);
                let withdrawn = match k {
                    "approval" => !participant.is_some_and(|a| a["approved"] == true),
                    "changes_requested" => {
                        !participant.is_some_and(|a| a["state"] == "changes_requested")
                    }
                    _ => false,
                };
                let updates = activity.iter().filter_map(|a| a.get("update"));
                let commit = if updates.clone().next().is_none() {
                    text(&p["head"])
                } else {
                    updates
                        .filter(|u| text(&u["date"]) <= text(at))
                        .max_by_key(|u| text(&u["date"]))
                        .map(|u| text(&u["source"]["commit"]["hash"]))
                        .unwrap_or("")
                };
                reviews.push(event(
                    &r["user"],
                    "uuid",
                    if withdrawn { "COMMENTED" } else { state },
                    at,
                    expand(commit),
                ));
            }
        }
        if let Some(names) = p["reviewers"].as_array_mut() {
            names.retain(|name| !reviews.iter().any(|r| r["by"] == *name));
        }
        p["reviews"] = json!(reviews);
        p["reviewsComplete"] = json!(true);
        Ok(())
    }
}
fn needs_chain(p: &V, viewer: &str) -> bool {
    items(&p["reviews"])
        .iter()
        .any(|r| text(&r["by"]).eq_ignore_ascii_case(viewer) && r["commit"] != p["head"])
}
// Stop at a branch point, missing parent or cycle. Never infer ancestry from dates.
fn chain<'a>(commits: &'a [V], head: &'a str, field: &str, parents: &str) -> Vec<&'a str> {
    let mut result = vec![head];
    let mut current = head;
    while let Some(c) = commits.iter().find(|c| c[field] == current) {
        let [parent] = items(&c[parents]) else { break };
        let sha = parent.as_str().unwrap_or_else(|| text(&parent["hash"]));
        if !hash(sha) || result.len() > 250 || result.contains(&sha) {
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
    pub(super) fn mock(id: &str, routes: &[(&str, V)]) -> Provider<'static> {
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
                    json!([{"created_at":"2025-02-01T00:00:00Z","head_commit_sha":"12345678"}]),
                ),
                (
                    "/1/notes?per_page=100&page=1",
                    json!([{"author":{"username":"alice"},"system":true,"body":"approved this merge request","created_at":"2025-02-02T00:00:00Z"}]),
                ),
            ],
        );
        let mut row = json!({});
        p.gitlab("/1", false, &mut row).unwrap();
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
                    json!({"values":[{"hash":"123456789ab","parents":[{"hash":"a12345678"}]}]}),
                ),
                (
                    "/1/activity?pagelen=100&page=1",
                    json!({"values":[{"approval":{"user":{"uuid":"alice"},"date":"2025-02-01T00:00:00Z"}}]}),
                ),
            ],
        );
        let mut row = json!({"head":"1234567","reviewers":["alice"]});
        p.bitbucket("/1", &json!({"participants":[]}), false, &mut row)
            .unwrap();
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
                json!([{"state":"PENDING"}]),
            )],
        );
        let mut row = json!({});
        p.github("owner/repo", "/1", "alice", false, &mut row)
            .unwrap();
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
        let commits = json!([{"id":"aaaaaaa","parent_ids":["bbbbbbb","ccccccc"]}]);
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
        let review = json!({"user":{"login":"viewer","type":"User"},"state":"COMMENTED","commit_id":from,"submitted_at":"2025-01-01T00:00:00Z"});
        let compare = json!({"status":"ahead","behind_by":0,"ahead_by":1,"merge_base_commit":{"sha":from},"total_commits":1,"commits":[{"sha":head,"parents":[{"sha":from}]}]});
        for (k, v) in [
            ("", json!(null)),
            ("total_commits", json!(3)),
            ("status", json!("diverged")),
            ("behind_by", json!(1)),
            ("merge_base_commit", json!({"sha":"different"})),
            (
                "commits",
                json!([{"sha":head,"parents":[{"sha":from},{"sha":"second"}]}]),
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
            let mut row = json!({"head":head,"linearCommits":[]});
            p.github("owner/repo", "/1", "viewer", false, &mut row)
                .unwrap();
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
        let response = json!([{"number":1,"title":"PR","state":"open","base":{"repo":{"full_name":"org/repo"}},"head":{"sha":"a".repeat(40)},"draft":false,"requested_reviewers":[{"login":"me"}],"body":"never forward this"}]);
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
        let rows = p.changes("org/repo", "me", 10, &mut warnings).unwrap();
        assert_eq!(rows[0]["reviewers"], json!(["me"]));
        assert_eq!(rows[0]["reviewsComplete"], false);
        assert!(!warnings.is_empty());
        assert!(!rows[0].to_string().contains("never forward"));
        assert!(p.changes("other/repo", "me", 10, &mut vec![]).is_err());
    }
    #[test]
    fn bitbucket_canonical_ids_and_unknown_drafts() {
        let s = "12345678-abcd-0123-abcd-123456789abc";
        assert_eq!(
            uuid(&format!("{{{}}}", s.to_uppercase())).as_deref(),
            Some(s)
        );
        assert!(uuid("alice").is_none());
        let raw = json!({"id":1,"state":"OPEN","title":"Untitled","destination":{"repository":{"full_name":"owner/repo"}}});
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
