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
  and the CLI images.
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

The **Native packages** workflow runs manually or when you push a `v*` tag.
It builds both variants on Linux, macOS, and Windows, checks the demo queue,
and stores the `.tar.gz` files and SHA-256 checksums as GitHub Actions artifacts.
On tags, it also verifies all six archives and generates provenance attestations.
To verify a download, run
`gh attestation verify archive.tar.gz --repo fabiohk/diffround`.
Publishing a release is a separate step.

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

## Next improvements

Work in order, one change per pull request. Run `pnpm check` and `pnpm test`
after each step. Keep the public JSON and MCP formats compatible.

1. Generate dashboard response types from Rust serialization models. Compare
   native and WASM fixtures in `apps/dashboard/parity.ts`, including missing
   and null fields. Fail CI if generated types drift.
2. Add stable error codes to those responses. Map codes to both locales and
   test that authentication failures expose no credentials in logs or UI.
3. Separate provider adapters under `crates/cli/src/providers`. Use the error
   codes to retry transient reads only. Respect Retry-After and deadlines.
   Test cancellation during backoff, partial failure and stable ordering.
4. Use typed review states in metrics, trophies and CLI output. Compare both
   languages against the same fixtures and verify identical totals and IDs.
5. Extract synchronization from App.svelte. In `scripts/check-native.ts`,
   verify keyboard focus, status announcements and marks survive delayed,
   cancelled and out-of-order responses.
6. Run release smoke tests on Linux, macOS and Windows. Build with and without
   the dashboard, check CLI output and load the packaged dashboard offline.
   Require all three platforms to pass before publishing.
