# Contributing to DiffRound

English · [Português (Brasil)](CONTRIBUTING.pt-BR.md)

Issues and pull requests are welcome. For large changes, open an issue first
to discuss the approach.

## Build the native executable

Use stable Rust with Cargo and rustfmt. Linux also requires a C compiler,
pkg-config, and OpenSSL headers. On Ubuntu, run
`sudo apt install build-essential pkg-config libssl-dev`.

For a CLI-only build, run these commands from the repository root.

```sh
cargo build --locked --release -p diffround --no-default-features
./target/release/diffround inbox now --demo
```

To include the dashboard, install Node.js 24 and pnpm 10. The exact pnpm
version is in `apps/dashboard/package.json`. Build the interface before the
executable. Repeat both builds whenever the interface changes.

```sh
rustup target add wasm32-unknown-unknown
cd apps/dashboard
pnpm install --frozen-lockfile
pnpm build
cd ../..
cargo build --locked --release -p diffround
./target/release/diffround serve --demo
```

Both builds write to the same file. On Windows the executable is
`diffround.exe`. The server only starts when requested.

## Tests

The compatibility suite uses Node.js and Chromium. Set `CHROMIUM` to the
browser executable if it is outside `/usr/bin/chromium`.

```sh
rustup target add wasm32-unknown-unknown
pnpm --dir apps/dashboard install --frozen-lockfile
pnpm check
cargo test --locked --workspace --no-default-features
pnpm test
```

`pnpm test` builds the site, tests the static page with network access
blocked, runs Rust tests, and checks the dashboard served by the CLI.
To test both modes with a local snapshot of public repositories, set
`DIFFROUND_PUBLIC_SNAPSHOT` to the absolute path of the JSON file.

Run `pnpm format` from the repository root to format Rust, Svelte, CSS, and TypeScript.

## Translating messages

The JSON files under `locales/` map Brazilian Portuguese source text to
English. Both the Rust engine and the dashboard use `core.json`. Keep each
`{}` placeholder in the same order in both languages. Translate display
messages before combining them with user data. Keep provider IDs, imported
titles, and custom prompt text unchanged.

Run `pnpm test` to check the catalogs and both dashboard languages.
Rebuild the dashboard after changing a shared catalog.

## Before opening a pull request

- Run the tests above.
- Write code and comments in English. Check user-facing changes in both
  English and Brazilian Portuguese. Keep the `.pt-BR.md` translations in sync
  with their English counterparts.
- After changing CLI output, run `pnpm run demo:cli` and commit the updated
  `docs/demo/cli-*.svg` files.
- Avoid new runtime dependencies. Keep development tools such as Playwright
  out of the executable.
- Use only fictional data for CI tests, demos, and images. Keep real tokens,
  accounts, and repositories out of them.

## CI checks

- **CI** checks both Rust builds, the Svelte interface, the static site,
  and the CLI images. It also tests the CLI on Windows and macOS.
- **Demos** regenerates `docs/demo/dashboard*` using Playwright and ffmpeg.
  On `main`, it commits the results automatically. It also runs
  `scripts/layout-check.ts` to open each view and dialog at widths from
  1440px to 360px and check for overflow.

To regenerate the images locally, install ffmpeg and Chromium, build the
dashboard, and run `cargo build --locked -p diffround`. Then run
`pnpm run demo:cli`, `pnpm run demo:dashboard`, and `node scripts/layout-check.ts`.
To test a release build, set `DIFFROUND_BIN` to the absolute path of the
release executable.

## Native packages

Use SemVer for the distributed executable. Set the version in
`crates/cli/Cargo.toml`, update `Cargo.lock` with `cargo check -p diffround --no-default-features`
and commit both files. Use a patch for fixes and a minor for features.
Before 1.0, announce breaking changes in a minor release.

Run **Native packages** manually on the release commit. It tests the extracted
CLI and embedded dashboard on Linux and macOS (x64 and ARM64) and Windows
(x64). Each target produces `diffround-v<version>-<target>.tar.gz` and a
SHA-256 checksum. To build locally without the dashboard, use
`cargo build --release --locked -p diffround --no-default-features`.

After all five checks pass, create a signed tag matching the CLI version
with `git tag -s vX.Y.Z -m "Release vX.Y.Z"` and push it with
`git push origin vX.Y.Z`. The tag workflow verifies the checksums and
attests the archives. Verify downloads with
`gh attestation verify archive.tar.gz --repo fabiohk/diffround`.
Publishing a GitHub Release remains a separate step.

## Commits

Sign each commit with `git commit -S` and check it with `git verify-commit HEAD`.

Write short, imperative messages in English following
[Conventional Commits](https://www.conventionalcommits.org/).
Use a type such as `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, or `ci:`.
An optional scope can identify the component, as in `fix(dashboard):`.
Explain the reason in the body when it is not obvious.

## Publish the demo

Run `pnpm run site` to build the static demo with sample data.
See the [publishing guide](docs/publicar-demo.md).

## Changing the queue contract

After changing a serialized row in Rust, run
`UPDATE_TYPES=1 cargo test -p diffround-core dashboard_types` and review
`apps/dashboard/generated/queue.ts`. Commit it with the model. CI checks
the generated file without rewriting it. Keep JSON and MCP compatible.

Run `pnpm check` and `pnpm test`. The native test compares full rows against
WASM, including absent and null review fields. It also checks keyboard
focus and local marks during refresh. Keep provider retries limited to
transient reads and test cancellation while waiting for Retry-After.
