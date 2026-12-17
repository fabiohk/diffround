use super::*;
impl Provider<'_> {
    pub(super) fn discover(&self) -> Result<Vec<V>> {
        let mut counts: HashMap<String, [usize; 2]> = HashMap::new();
        let mut tally = |repo: &str, i: usize| {
            if let Ok(key) = project(self.id, repo) {
                counts.entry(key).or_default()[i] += 1
            }
        };
        match self.id {
            "github" => {
                for (i, q) in ["author", "review-requested"].iter().enumerate() {
                    let data = self.get(&format!(
                        "/search/issues?q=is:pr+is:open+archived:false+{q}:@me&per_page=100"
                    ))?;
                    for item in items(&data["items"]) {
                        if let Some(repo) = text(&item["repository_url"])
                            .strip_prefix("https://api.github.com/repos/")
                        {
                            tally(repo, i)
                        }
                    }
                }
            }
            "gitlab" => {
                let me = self.viewer()?;
                ensure!(
                    me.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                );
                for (i, query) in [
                    "scope=created_by_me".to_owned(),
                    format!("scope=all&reviewer_username={me}"),
                ]
                .iter()
                .enumerate()
                {
                    let data = self.get(&format!(
                        "/merge_requests?state=opened&per_page=100&{query}"
                    ))?;
                    for row in items(&data) {
                        if let Some(repo) = text(&row["web_url"])
                            .strip_prefix("https://gitlab.com/")
                            .and_then(|s| s.split_once("/-/merge_requests/"))
                        {
                            tally(repo.0, i)
                        }
                    }
                }
            }
            _ => {
                let me: String =
                    url::form_urlencoded::byte_serialize(self.viewer()?.as_bytes()).collect();
                let data = self.get("/user/workspaces?pagelen=100")?;
                for row in items(&data["values"]).iter().take(10) {
                    let slug = text(&row["workspace"]["slug"]);
                    if slug.is_empty()
                        || !slug
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
                    {
                        continue;
                    }
                    let pulls = self.get(&format!(
                        "/workspaces/{slug}/pullrequests/{me}?state=OPEN&pagelen=50"
                    ))?;
                    for p in items(&pulls["values"]) {
                        tally(text(&p["destination"]["repository"]["full_name"]), 0)
                    }
                }
            }
        }
        let mut pairs: Vec<_> = counts.into_iter().collect();
        pairs.sort_by_key(|(k, v)| (std::cmp::Reverse(v[0] + v[1]), k.clone()));
        Ok(pairs.into_iter().take(50).map(|(repo,[authored,review])|json!({"repo":repo,"authored":authored,"review":review})).collect())
    }
}
