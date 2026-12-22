//! Count open PRs per repository for the connection picker.
use super::*;
use std::cmp::Reverse;

#[derive(Default)]
struct Counts {
    authored: usize,
    review: usize,
}

#[derive(Clone, Copy)]
enum Role {
    Author,
    Reviewer,
}

impl Provider<'_> {
    pub(super) async fn discover(&self) -> Result<Vec<Value>> {
        let mut counts: HashMap<String, Counts> = HashMap::new();
        let mut tally = |repo: &str, role: Role| {
            if let Ok(key) = project(self.id, repo) {
                let activity = counts.entry(key).or_default();
                match role {
                    Role::Author => activity.authored += 1,
                    Role::Reviewer => activity.review += 1,
                }
            }
        };
        match self.id {
            "github" => self.discover_github(&mut tally).await?,
            "gitlab" => self.discover_gitlab(&mut tally).await?,
            _ => self.discover_bitbucket(&mut tally).await?,
        }

        let mut ranked: Vec<_> = counts.into_iter().collect();
        ranked
            .sort_by_key(|(repo, counts)| (Reverse(counts.authored + counts.review), repo.clone()));
        Ok(ranked
            .into_iter()
            .take(50)
            .map(|(repo, counts)| {
                json!({
                    "repo": repo,
                    "authored": counts.authored,
                    "review": counts.review
                })
            })
            .collect())
    }

    async fn discover_github(&self, tally: &mut impl FnMut(&str, Role)) -> Result<()> {
        for (role, query) in [
            (Role::Author, "author"),
            (Role::Reviewer, "review-requested"),
        ] {
            let data = self
                .get(&format!(
                    "/search/issues?q=is:pr+is:open+archived:false+{query}:@me&per_page=100"
                ))
                .await?;
            for item in items(&data["items"]) {
                if let Some(repo) =
                    text(&item["repository_url"]).strip_prefix("https://api.github.com/repos/")
                {
                    tally(repo, role)
                }
            }
        }
        Ok(())
    }

    async fn discover_gitlab(&self, tally: &mut impl FnMut(&str, Role)) -> Result<()> {
        let me = self.viewer().await?;
        ensure!(
            me.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        );
        for (role, query) in [
            (Role::Author, "scope=created_by_me".to_owned()),
            (Role::Reviewer, format!("scope=all&reviewer_username={me}")),
        ] {
            let data = self
                .get(&format!(
                    "/merge_requests?state=opened&per_page=100&{query}"
                ))
                .await?;
            for row in items(&data) {
                if let Some((repo, _)) = text(&row["web_url"])
                    .strip_prefix("https://gitlab.com/")
                    .and_then(|s| s.split_once("/-/merge_requests/"))
                {
                    tally(repo, role)
                }
            }
        }
        Ok(())
    }

    async fn discover_bitbucket(&self, tally: &mut impl FnMut(&str, Role)) -> Result<()> {
        let me: String =
            url::form_urlencoded::byte_serialize(self.viewer().await?.as_bytes()).collect();
        let data = self.get("/user/workspaces?pagelen=100").await?;
        for row in items(&data["values"]).iter().take(10) {
            let slug = text(&row["workspace"]["slug"]);
            if slug.is_empty()
                || !slug
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
            {
                continue;
            }
            let pulls = self
                .get(&format!(
                    "/workspaces/{slug}/pullrequests/{me}?state=OPEN&pagelen=50"
                ))
                .await?;
            for pull in items(&pulls["values"]) {
                tally(
                    text(&pull["destination"]["repository"]["full_name"]),
                    Role::Author,
                )
            }
        }
        Ok(())
    }
}
