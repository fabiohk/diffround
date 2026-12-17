# Demos

[← Back to the README](../README.md) · [Português (Brasil)](demos.pt-BR.md)

## A live review round with two accounts

These recordings show a full review round. The playback speed appears in
the corner when the video skips through waiting periods.

- [▶ GitHub](https://github.com/fabiohk/diffround/releases/download/demo-github-2026-12-15/diffround-github-round-rapido.mp4)
  (41 s, MP4, 1.7 MB, [WebM](https://github.com/fabiohk/diffround/releases/download/demo-github-2026-12-15/diffround-github-round-rapido.webm),
  [real time, 2 min 26 s](https://github.com/fabiohk/diffround/releases/download/demo-github-2026-12-15/diffround-github-round-v2.webm))
- [▶ GitLab](https://github.com/fabiohk/diffround/releases/download/demo-gitlab-2026-12-15/diffround-gitlab-round-rapido.mp4)
  (45 s, MP4, 2.2 MB, [WebM](https://github.com/fabiohk/diffround/releases/download/demo-gitlab-2026-12-15/diffround-gitlab-round-rapido.webm),
  [real time, 2 min 49 s](https://github.com/fabiohk/diffround/releases/download/demo-gitlab-2026-12-15/diffround-gitlab-round-v3.webm))

The videos live outside Git history in the
[GitHub demo release](https://github.com/fabiohk/diffround/releases/tag/demo-github-2026-12-15)
and [GitLab demo release](https://github.com/fabiohk/diffround/releases/tag/demo-gitlab-2026-12-15).

Two real accounts use a test project, each with its own agent and dashboard.
The author (Claude Code) appears on the left, the reviewer (Codex) on the
right and the event log below. Each agent waits for its turn as reported by
`diffround watch`.

1. The author opens a PR (an MR on GitLab). It enters the reviewer's **Now** queue.
2. The reviewer requests changes. Within a second or two, the author sees a
   change request on the current commit.
3. The author pushes fixes and requests another review. The PR returns to the reviewer.
4. The reviewer approves. The author sees a reminder to check CI and merges the PR.

## Built-in demo

The images below use only fictional data. They require no tokens, accounts
or real PRs.

**Dashboard**. Open a returning PR, pick the next review, see what's waiting
on the author and prepare context for an agent.

![From the queue to agent context](demo/dashboard.gif)

| Dark theme | Mobile |
| --- | --- |
| ![Dashboard in dark mode](demo/dashboard-dark.png) | ![Dashboard on a phone](demo/dashboard-phone.png) |

**Agent context**. Claude Code and Claude Desktop open with the prompt filled in.
Codex and opencode run locally in read-only or plan mode. In the connected
queue, **Open in terminal** launches the selected terminal agent. The prompt
includes read-only restrictions.

![Agent context in the dashboard](demo/dashboard-agent.png)

**Connect without a terminal**. In **Connections**, choose **Sign in with GitHub**
and authorize on GitHub, or paste a read token. DiffRound verifies the
credentials with the provider, shows the account and suggests repositories
based on your PRs.

![GitHub sign-in](demo/dashboard-github-login.png)

![GitHub connection](demo/dashboard-connect.png)

**Trophies**. Track achievements locally, such as reviewing a returning PR
within an hour.

![Dashboard trophies](demo/dashboard-trophies.png)

**CLI**. See what needs your attention, with returning PRs first.

![diffround inbox now and diffround list --lane again](demo/cli-inbox.svg)

Prepare the next round for an agent in read-only mode.

![diffround inbox next and diffround explain next](demo/cli-agent.svg)

Wait for the next round with `watch` and get a command for your agent with `open`.

![diffround watch --once and diffround open next --agent codex](demo/cli-open.svg)

Check releases and metrics for PRs you opened or reviewed.

![diffround releases and diffround metrics](demo/cli-releases.svg)
