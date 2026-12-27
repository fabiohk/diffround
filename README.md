# DiffRound

English · [Português (Brasil)](README.pt-BR.md)

DiffRound brings your GitHub pull requests, GitLab merge requests, and
Bitbucket pull requests into one personal review queue. See whose turn it is,
pick your next review, and find changes that came back after your last review.
The CLI and dashboard share a local queue. You can prepare context for an
agent without posting comments or changing anything on the Git host.

## Quick start

With `diffround` on your `PATH`, try the sample queue. The first command
works without a server. The second opens the dashboard in your browser.

```sh
diffround inbox now --demo
diffround serve --demo --open
```

To use your own accounts, run `diffround start`. Open **Connections**, choose
a provider, sign in, and save your repositories. Click **Refresh**. The server
listens only on `127.0.0.1`. Press Ctrl+C to stop it.

## Language

The CLI detects your system language and the dashboard uses your browser
language. Both fall back to English. Set `DIFFROUND_LANG` to `en` or `pt-BR`
for the CLI and its agent prompts. Use `--lang` to override that setting
for a single command.

```sh
diffround inbox now --demo --lang en
DIFFROUND_LANG=pt-BR diffround inbox now --demo
```

In PowerShell, set the variable before running the command. It applies to the
rest of that session.

```powershell
$env:DIFFROUND_LANG = "pt-BR"
diffround inbox now --demo
```

In the dashboard, use **Language** to choose **EN** or **PT-BR**. Your browser
remembers your choice. PR titles and other repository data keep their original
language.

## Install from source

The standard build includes the CLI and dashboard in one executable. Install
stable Rust, Node.js 24, and pnpm 10. Linux also requires pkg-config and
OpenSSL headers. Once built, the executable runs without Node.js or pnpm.

```sh
git clone https://github.com/fabiohk/diffround.git
cd diffround
rustup target add wasm32-unknown-unknown
pnpm --dir apps/dashboard install --frozen-lockfile
pnpm --dir apps/dashboard build
cargo install --locked --path crates/cli
```

For the CLI alone, run `cargo install --locked --path crates/cli --no-default-features`
from the repository root. You can skip the WebAssembly target and pnpm steps.
This build still includes the provider integrations, `watch`, and MCP.
See [build instructions and packages](CONTRIBUTING.md#build-the-native-executable).

## See it in action

Run `diffround serve --demo`, pick a change, and open the agent context.

![From the dashboard queue to an agent prompt](docs/demo/dashboard.gif)

Run `diffround inbox now --demo` to see what needs your attention in the terminal.

![Review queue in the terminal](docs/demo/cli-inbox.svg)

[More screenshots and recordings with GitHub and GitLab](docs/demos.md).

## Common commands

```sh
diffround start                       # Open the dashboard in a browser
diffround serve --port 8080           # Run the server in the foreground
diffround inbox now                   # See what needs your attention
diffround watch                       # Get notified when a change enters Now
diffround open next --agent codex     # Prepare an agent command for the next review
```

## Documentation

- [Dashboard](docs/dashboard.md) covers the queue and trophies.
- [Connections](docs/conexoes.md) covers GitHub, GitLab, Bitbucket, tokens, `gh`, `glab`, and twg.
- [CLI](docs/cli.md) lists commands for the queue and review context.
- [Agents](docs/agentes.md) covers Claude Code, Codex, opencode, `watch`, and MCP.
- [Troubleshooting](docs/problemas.md)
- [Snapshot v1 JSON format](docs/snapshot.md)
- [Architecture](ARCHITECTURE.md) and [MCP setup](HARNESS.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE).
