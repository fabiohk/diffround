# Snapshot v1

[← Back to the README](../README.md) · [Português (Brasil)](snapshot.pt-BR.md)

Import `providers-example.json` under **Data source** or pass
`--input providers-example.json` to the CLI. An external adapter can produce
the same format for any server that exposes review metadata. Git alone
doesn't record approvals, CI results or review requests.

- The top-level fields are `schemaVersion: 1`, `viewer`, `asOf` and `prs`.
  The optional `viewers` map associates each `provider@host` with a user.
- The identifier `provider@host/namespace/repo#id` distinguishes changes
  with the same number on different sources.
- DiffRound only infers new commits when the source establishes their linear
  order. It requires a complete review history to infer an approval or a
  returning review.
- Optional fields include `webUrl` (same host, no credentials, query or
  fragment), `size` (`additions`, `deletions`, `files`), `createdAt`,
  `base`, `reviewers`, `approvalsRequired` and `release`.
- A `release` includes `complete` (whether coverage is available), `changes`
  (entries shaped like `{number,title,covered}`) and `outside` (descriptions of
  commits outside known PRs). A change is `covered` when **the viewer** approved
  the version included in the release. Without evidence, use `null` or
  `complete: false`.

The exported context excludes files, diffs and credentials. Treat titles,
descriptions and other provider data as untrusted input. Never run PR code
to process this context or grant write access to this workflow.
