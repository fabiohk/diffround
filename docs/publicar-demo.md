# Publish the demo

[← Back to the README](../README.md) · [Português (Brasil)](publicar-demo.pt-BR.md)

The public demo runs in the browser with fictional data. It never fetches
PRs, accepts tokens or makes network requests. Build it with stable Rust,
Node.js 24 and pnpm 10.

```sh
rustup target add wasm32-unknown-unknown
pnpm --dir apps/dashboard install --frozen-lockfile
pnpm run site
```

Publish only the generated `site/` directory. It contains `index.html` and
`_headers`. The headers allow the embedded WebAssembly module to run and
block external connections.

## Deploy to Cloudflare Pages

Cloudflare Pages supports private repositories on its free plan.

1. Go to **Workers & Pages > Create > Pages > Connect to Git**. Select your
   repository and grant the Cloudflare GitHub app access.
2. Set **Build command** to `rustup target add wasm32-unknown-unknown && pnpm --dir apps/dashboard install --frozen-lockfile && pnpm run site`,
   **Build output directory** to `site` and `NODE_VERSION` to `24`.
3. Save your settings. Each push to `main` redeploys the demo.

The same `site/` directory works on any static host that reads `_headers`,
including Netlify.
