# DiffRound

English · [Português (Brasil)](README.pt-BR.md)

DiffRound brings your GitHub pull requests, GitLab merge requests, and
Bitbucket pull requests into one personal review queue. See whose turn it is,
pick your next review, and find changes that came back after your last review.
The CLI and dashboard share a local queue. You can prepare context for an
agent without posting comments or changing anything on the Git host.

## Quick start

[Install a prebuilt package](#install-a-prebuilt-package), then try the sample
queue in the same terminal. The first command works without a server. The
second opens the dashboard in your browser.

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
for a single command. v0.9.0 does not detect the display language on Windows, or
on macOS when `LANG` is not set. There it starts in English unless you set one.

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

## Install a prebuilt package

The [v0.9.0 release](https://github.com/fabiohk/diffround/releases/tag/v0.9.0)
has packages with the CLI and dashboard in one executable. The commands below
download a package, check its SHA-256, and extract it into the current folder.
If every step works, they add it to `PATH` for the current terminal only. To
keep `diffround` available, add the extracted folder to your `PATH`.

**Windows (x86_64, PowerShell)**

The package needs the
[Microsoft Visual C++ Redistributable (x64)](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist).
Many PCs already have it. Install it if Windows reports that `VCRUNTIME140.dll`
is missing.

```powershell
$name = "diffround-v0.9.0-x86_64-pc-windows-msvc"
$url = "https://github.com/fabiohk/diffround/releases/download/v0.9.0"
curl.exe -fLO "$url/$name.tar.gz" -O "$url/$name.tar.gz.sha256"
if ($? -and (Get-FileHash "$name.tar.gz" -ea 0).Hash -eq "$(Get-Content "$name.tar.gz.sha256" -ea 0)".Split(" ")[0]) {
  tar -xzf "$name.tar.gz"
  if ($?) {
    & "$PWD\$name\diffround.exe" --version
    if ($?) { $env:Path = "$PWD\$name;$env:Path" }
  }
} else { Write-Error "Download or SHA-256 check failed" }
```

**macOS**

These commands are for Apple Silicon. On an Intel Mac, replace `aarch64`
with `x86_64` in the first line.

```sh
name="diffround-v0.9.0-aarch64-apple-darwin"
url="https://github.com/fabiohk/diffround/releases/download/v0.9.0"
curl -fLO "$url/$name.tar.gz" -O "$url/$name.tar.gz.sha256" &&
  shasum -a 256 -c "$name.tar.gz.sha256" &&
  tar -xzf "$name.tar.gz" &&
  "$PWD/$name/diffround" --version &&
  export PATH="$PWD/$name:$PATH"
```

**Linux (x86_64 and ARM64)**

The packages require glibc 2.39 or later and OpenSSL 3, as in Ubuntu 24.04.
On older distributions, [install from source](#install-from-source).

```sh
name="diffround-v0.9.0-$(uname -m)-unknown-linux-gnu"
url="https://github.com/fabiohk/diffround/releases/download/v0.9.0"
curl -fLO "$url/$name.tar.gz" -O "$url/$name.tar.gz.sha256" &&
  sha256sum -c "$name.tar.gz.sha256" &&
  tar -xzf "$name.tar.gz" &&
  "$PWD/$name/diffround" --version &&
  export PATH="$PWD/$name:$PATH"
```

The executables have no Windows code signature or Apple notarization. Your
system may show a warning, especially if you download them with a browser.
The archives do have a build provenance attestation. To check it with the
[GitHub CLI](https://cli.github.com/), use the name of the file you downloaded.

```sh
gh attestation verify archive.tar.gz --repo fabiohk/diffround
```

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

## Feedback and help for teams

[Send feedback or report a problem](https://github.com/fabiohk/diffround/issues/new?template=feedback.yml). If you want help setting up
DiffRound with your team, [tell us how you review code](https://github.com/fabiohk/diffround/issues/new?template=team-setup.yml).
Both forms create public issues, so leave out private information.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE).
