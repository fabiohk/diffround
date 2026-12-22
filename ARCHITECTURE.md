# DiffRound architecture

English · [Português (Brasil)](ARCHITECTURE.pt-BR.md)

The same Rust executable reads from configured providers, manages credentials
locally, and displays the queue in the terminal or the local dashboard.
Connected accounts need no import step.

```mermaid
flowchart TD
    GH["GitHub.com"] --> Adapter
    GL["GitLab.com"] --> Adapter
    BB["Bitbucket Cloud"] --> Adapter
    Adapter["Read-only local adapters"] --> Contract["Shared PR/MR model"]
    File["Demo or optional file"] --> Contract
    Contract --> Engine["Engine decides whose turn it is and why"]
    Engine --> CLI["CLI"]
    Engine --> Dashboard["Local dashboard"]
    Engine --> MCP["Optional MCP over stdio"]
    State["Local profile with repositories, saved tokens, marks and prompts"] --- Engine
    CLI --> Handoff["Prompt or JSON context"]
    Dashboard --> Handoff
```

- **Provider adapters** live in `crates/cli/src/providers/`. The `connect` command
  validates the provider and repositories. Adapters only read from specific
  official hosts. The browser has no general-purpose proxy.
- **Snapshot v1** passes through `crates/core/src/snapshot.rs`. Each change has
  an identity of the form `provider@host/namespace/repo#id`. Each source
  identifies the reviewer and declares its capabilities. JSON is the exchange
  format for this model.
- **The engine** in `crates/core/src/lib.rs` and `workspace.rs` separates changes
  awaiting your review from those you are following. It requires evidence of
  ancestry before it reports a new commit. An explicit assignment can appear
  with incomplete history without implying that this is the first review.
- **The local service** in `crates/cli/src/server.rs` binds to `127.0.0.1`,
  checks the host and origin, and keeps results in memory until the next
  refresh. It validates tokens from **Connections** or the GitHub device
  flow with the provider. The device flow uses only a public client ID.
  The service saves tokens to `credentials.json` in the local profile
  (file mode 0600, directory mode 0700). It never returns tokens to the
  browser or logs them. A token supplied in the terminal takes precedence.
  PR content stays in memory. The server shares one refresh across tabs
  and releases the session lock while it waits for providers. A partial
  refresh publishes available results with a warning. A total failure
  preserves the last queue. The offline dashboard runs WASM in a web worker.
- **The CLI and dashboard** share local marks for connected queues. Marks
  are specific to the source, account, and PR. They do not affect Git.
  The local profile also stores custom instructions for reviews and explanations.
- **Agent integrations** use the CLI directly or MCP over stdio. Both read
  from providers without writing to them. Context excludes diffs, files, and
  credentials. The integration never runs prompts automatically.
- **The public demo** uses a static page and sample data. It cannot configure
  live providers or tokens.

## Follow one PR through the code

Start with `diffround inbox now --demo`. To find out why a PR appears there,
follow these decisions in order.

1. [Snapshot validation](crates/core/src/snapshot.rs) turns provider data into
   a `Snapshot`. Start at `normalize` to see what evidence the engine accepts.
   The [domain model](crates/core/src/model.rs) defines the data that survives
   validation. An unknown CI result becomes `CiStatus::Unknown`. An unknown
   review state makes the whole review history incomplete, so the queue
   cannot mistake missing evidence for a first review.
2. [Review classification](crates/core/src/lib.rs) decides whether the PR needs
   a first review or another look. Read `Change::classify` before the helpers
   that compare commits and inspect review history.
3. [Workspace rows](crates/core/src/workspace.rs) combine that decision with
   author actions and local marks. Check `section_and_group` if a PR appears
   under the wrong heading.
4. [CLI output](crates/cli/src/output.rs) renders the inbox. The dashboard
   gets rows from the [local service](crates/cli/src/server.rs) or the
   [offline engine](crates/browser/src/lib.rs). Its [filters](apps/dashboard/src/queue.ts)
   and [grouped list](apps/dashboard/src/QueueGroups.svelte) decide what you see.

## Distribution

The `dashboard` feature includes the Axum server and the assets Vite builds
in `apps/dashboard/dist`. Without that feature, terminal commands work without
the frontend. Run `serve` or `start` to launch the server. The CLI and server
load sources in separate processes and share the local profile. Refresh the
queue to see a mark made in the CLI.

The native dashboard uses Svelte to read `/api/rows`. The static page embeds
the same Rust core compiled to WebAssembly by the `diffround-browser` crate.
The browser processes sample data and imported snapshots locally. The CLI
build strips the WebAssembly module from the embedded page because the local
server already runs the Rust core.
