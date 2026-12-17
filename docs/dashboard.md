# Dashboard

[← Back to the README](../README.md) · [Português (Brasil)](dashboard.pt-BR.md)

Run `diffround serve --demo` and open the local URL it prints. No account is
required. The demo runs offline with fictional GitHub and GitLab data.
It leaves your connections, tokens and personal queue marks alone.
The [static demo](publicar-demo.md) runs entirely in your browser.

Use **Language** to switch between English and Brazilian Portuguese. Your
browser remembers your choice.

## Work through the queue

- **Now** shows changes that need your attention, with returning reviews
  first. Your own PRs appear here when they have a base conflict, failing CI,
  a change request on the current commit or enough approvals to merge.
  DiffRound requires evidence of approval on the current commit even if the
  repository has no approval rule. PRs awaiting review stay in **Watching**
  with a reason.
- **Pick next** selects the next review in the filtered queue. Choose
  **Start review** to move it to **Watching**. **Return to queue** undoes
  that local mark.
- **Watching** keeps track of changes waiting on the author, your own work
  and open releases. Open the details to check coverage and approvals.
  DiffRound never publishes releases or submits approvals.
- **Out of queue** lists changes that require no action and hidden items
  you can restore. **Agent context** lets you choose between reviewing and
  explaining a change, inspect the prompt, copy a command or open an agent.
  The native dashboard can also copy JSON. See [Open in an agent](agentes.md#open-in-an-agent).
- **Simulate new commit** brings `atlas/infra #16` back in the demo.
  Try your own data with **Data source → Open snapshot**.
- **Connections** lets you sign in to GitHub, GitLab and Bitbucket and
  choose repositories. See [Connections](conexoes.md). The demo simulates
  sign-in without sending data.
- **Trophies** tracks [local achievements](#trophies). See the
  [architecture overview](../ARCHITECTURE.md) for storage details.

The server keeps demo data and imported snapshots in memory until you
switch sources or stop the server. The static demo stores queue marks in the
browser. Exporting from **Data source** gives you the source snapshot for
the CLI without your personal marks.

## Trophies

DiffRound counts five achievements locally using data it already reads.
It never publishes achievements or sends them to providers.

| Trophy | How to earn it |
| --- | --- |
| First round | Start your first review with **Start review** or `diffround inbox take`. |
| Quick turnaround | Start reviewing a returning PR less than an hour after it appears in **Now**. |
| Queue cleared | Clear all pending reviews in **Now** after starting a review in DiffRound. |
| Streak | Review on five consecutive weekdays. Weekends neither count nor break the streak. |
| Unblocker | Approve ten PRs by other people, as reported by the provider. |

The connected dashboard and CLI share `trophies.json` in your DiffRound
configuration directory. Run `diffround trophies` or `diffround trophies --json`
to check progress. Demo trophies stay in the current demo or browser.
