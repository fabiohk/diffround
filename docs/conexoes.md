# Connect once for the CLI and dashboard

[← Back to the README](../README.md) · [Português (Brasil)](conexoes.pt-BR.md)

Follow the [quick start](../README.md#quick-start) to install DiffRound.
If you built it from source, you can also run `./target/release/diffround`
from the repository root.

## From the dashboard

1. Run `diffround start` to open the dashboard in your browser. Use
   `diffround serve` to print the URL without opening the browser.
2. Open **Connections** and choose a provider. For GitHub, select
   **Sign in with GitHub** if available, visit
   [github.com/login/device](https://github.com/login/device), enter the
   displayed code and authorize the app. You don't need to create a token.
   For any provider, you can paste a token with read access and select
   **Test and sign in**. DiffRound checks the token's owner with the provider
   and saves the token only after successful verification.
3. Enter up to five repositories per provider, one per line, or use
   **Discover repositories** to find suggestions based on your PRs. Select
   **Save repositories**, close the dialog and select **Refresh**.
4. The connected queue refreshes every two minutes while the tab is visible
   and no dialog is open. Turn off automatic refresh under **Data source**.

| Provider | Where to create a token | Permissions |
| --- | --- | --- |
| GitHub | [Classic tokens](https://github.com/settings/tokens/new?scopes=repo&description=DiffRound) | `repo`. You can also use a fine-grained token with read access to Pull requests, Contents and Commit statuses. Check results may be unavailable and CI may appear as unknown. |
| GitLab | [Access tokens](https://gitlab.com/-/user_settings/personal_access_tokens?name=DiffRound&scopes=read_api) | `read_api` |
| Bitbucket | [Atlassian API tokens](https://id.atlassian.com/manage-profile/security/api-tokens) | `read:user:bitbucket`, `read:workspace:bitbucket`, `read:repository:bitbucket` and `read:pullrequest:bitbucket`, with your Atlassian account email |

DiffRound saves the token in `credentials.json` in your local profile.
Restrict access to your account. The server never returns tokens to the
browser. **Sign out** removes a saved token, as does `diffround logout github`
for GitHub. Both the CLI and the dashboard use saved credentials. An
environment variable takes precedence over a saved token.

Without an explicit or saved token, DiffRound tries your existing CLI login.
Use `gh auth login` for GitHub or
[`glab auth login`](https://docs.gitlab.com/cli/auth/login/) for GitLab.
You can sign in to glab with browser OAuth or a personal token. DiffRound
requests the token from glab on each read, so a refreshed login works while
the dashboard stays open.

For Bitbucket, DiffRound also accepts an API token configured for
[twg](https://atlassian.github.io/twg-cli/), Atlassian's CLI. Set
`TWG_BBC_TOKEN` and `TWG_USER` (your account email). The token needs all four
read permissions above. Browser sign-in to twg doesn't grant Bitbucket access.

### Sign in with GitHub

This button uses GitHub's
[device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)
with the `repo` scope. It requires an OAuth app's public client ID.
No client secret or additional DiffRound server is required. The device
code and token stay in the local process. The page sees only the user code
you enter on GitHub.

The button appears when a client ID is available. To use your own app, follow
these steps.

1. In GitHub, open **Settings > Developer settings > OAuth Apps > New OAuth App**.
2. Enter a name and a homepage URL you control, select **Enable Device Flow**
   and save.
3. Start the dashboard with the app's client ID.

```sh
DIFFROUND_GITHUB_CLIENT_ID=Ov23li... diffround serve
```

## From the terminal

```sh
# Reuse your GitHub CLI login.
gh auth login --hostname github.com
diffround discover github          # find your PRs and review requests
diffround connect github owner/repo

# Reuse your glab login.
glab auth login --hostname gitlab.com
diffround connect gitlab group/project

# Load Bitbucket credentials into your local environment first.
diffround connect bitbucket workspace/repo

diffround connections --check
diffround inbox now
diffround serve
```

`diffround discover` finds repositories without saving anything. On GitHub,
it searches for PRs with `author:@me` and `review-requested:@me`. On GitLab,
it checks MRs you opened or need to review. On Bitbucket, it checks PRs
you opened in each workspace because the API lacks review request search.

`connect` verifies read access **before** replacing the repository list for
a provider. Pass up to five repositories together. Running the command again
replaces the previous selection. `diffround disconnect bitbucket` removes the
Bitbucket selection from your local profile and keeps the saved token.

DiffRound stores selections and dashboard credentials in
`$XDG_CONFIG_HOME/diffround` or `~/.config/diffround` on Unix, and in
`%APPDATA%/diffround` on Windows. Override the directory with an absolute
path in `DIFFROUND_CONFIG_DIR`. An existing `review-baton` profile remains
active until the `diffround` directory exists. Provider settings also accept
`REVIEWBATON_*` variables when the corresponding `DIFFROUND_*` variable is unset.

```sh
diffround inbox take next           # moves the item to Watching
diffround inbox watch --json
# Override the profile for one command.
diffround serve --github octocat/Hello-World --public --viewer YOUR_LOGIN --limit 3
```

`serve` prints the local URL. Select **Refresh** after changing settings in
the terminal. Passing providers on the command line overrides your profile
and disables connection editing for that session. To work offline, open a
v1 snapshot under **Data source** or use `--input file.json` in the CLI.

## Provider evidence

| Source | Local credentials | What the queue can verify |
| --- | --- | --- |
| GitHub.com | [GitHub CLI login](https://docs.github.com/en/github-cli/github-cli/authenticating-with-github-cli) or `DIFFROUND_GITHUB_TOKEN` with read access to the selected repositories | Review requests, reviews (comments, approvals and change requests) tied to a commit, and new commits when ancestry proves their order. For your PRs, CI and base conflicts. |
| GitLab.com | `glab auth login` or `DIFFROUND_GITLAB_TOKEN` with [`read_api`](https://docs.gitlab.com/security/tokens/access_token_scopes/) | Comments, approvals and change requests tied to the MR version at the time. A reviewer returning to an unreviewed state counts as a new request. For your MRs, the current commit's pipeline and merge blockers such as conflicts or change requests. |
| Bitbucket Cloud | `DIFFROUND_BITBUCKET_EMAIL` and `DIFFROUND_BITBUCKET_TOKEN` with the four [Atlassian API token](https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/) permissions above, or a user OAuth token without an email | Comments, approvals and change requests tied to a push. For your PRs, builds on the current commit. Only new commits bring a PR back for review. |

For public reads, supply one provider and `--viewer`. Use your GitHub or
GitLab login, or your Bitbucket account UUID with or without braces.
Keep token variables in your shell or secret manager. Never put them in URLs,
pages, snapshots or the repository. The server listens only on `127.0.0.1`.

You can browse the queue while providers respond. Cancelling stops the
shared refresh for every tab in this session. If some providers fail,
the dashboard shows the available results with a warning. If all fail,
the previous queue stays visible. Select **Refresh** to retry.

The hosted demo always uses fictional data. Use the local dashboard for
connected accounts. Shared multi-user browser installations, self-managed
GitLab, GitHub Enterprise Server and Bitbucket Data Center are currently
unsupported.
