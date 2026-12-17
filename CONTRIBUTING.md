# Contribuir com o DiffRound

Issues e pull requests são bem-vindos. Para mudanças grandes, abra uma issue
antes para combinar o caminho.

## Compilar a versão nativa

Use Rust estável com Cargo e rustfmt. No Linux, instale também um compilador
C, pkg-config e os cabeçalhos do OpenSSL. Por exemplo, em Ubuntu use
`sudo apt install build-essential pkg-config libssl-dev`.

Para compilar só a CLI, rode estes comandos na raiz do repositório.

```sh
cargo build --locked --release -p diffround --no-default-features
./target/release/diffround inbox now --demo
```

Para incluir o dashboard, use Node.js 24 e pnpm 10 (a versão exata está em
`apps/dashboard/package.json`). Gere os arquivos da interface antes de
compilar o executável. Repita os dois passos quando mudar a interface.

```sh
cd apps/dashboard
pnpm install --frozen-lockfile
pnpm build
cd ../..
cargo build --locked --release -p diffround
./target/release/diffround serve --demo
```

Os dois comandos de build gravam no mesmo arquivo. No Windows, o nome do
executável é `diffround.exe`. O servidor local só inicia quando solicitado.

## Testes

A suíte de compatibilidade usa Node.js e Chromium. Aponte `CHROMIUM` para
o executável do navegador caso ele esteja fora de `/usr/bin/chromium`.

```sh
cargo fmt --all --check
cargo test --locked --workspace --no-default-features
cd apps/dashboard
pnpm install --frozen-lockfile
pnpm check
pnpm test
cd ../..
cargo test --locked --workspace
cargo build --locked -p diffround
node scripts/check-native.mjs
npm test
```

A implementação de referência continua disponível com `node cli.mjs serve --demo`.
Use dados fictícios para comparar as filas, sem conectar contas pessoais.

## Antes de abrir o PR

- Confira a suíte de testes acima.
- **`npm run build`** depois de mudar `app.js`, `template.html`, `style.css`,
  `feed.css`, `theme.js` ou o que entra no dashboard. O `demo.html` gerado vai
  no commit.
- **`npm run demo:cli`** depois de mudar a saída da CLI. As imagens em
  `docs/demo/cli-*.svg` vão no commit.
- **Sem dependências novas em runtime.** Ferramentas de desenvolvimento, como
  o Playwright, ficam fora do executável.
- **Só dados fictícios** em testes de CI, demos e imagens. Evite tokens, contas ou
  repositórios reais.

## O que o CI confere

- **CI** verifica as duas variantes Rust e a interface Svelte. Também testa a
  implementação de referência no Node 22 e 24, se o `demo.html` e as imagens da CLI estão
  em dia, e se a instalação global a partir do `npm pack` funciona.
- **Demos** refaz as imagens do dashboard (`docs/demo/dashboard*`) com
  Playwright e ffmpeg e, na `main`, faz o commit delas sozinho. Também roda
  `scripts/layout-check.mjs`, que abre cada tela e janela de 1440px a 360px e
  falha se algo sair da caixa. Não precisa gerar essas imagens à mão.

Para regenerar as imagens, instale ffmpeg e Chromium, compile o dashboard
e rode `cargo build --locked -p diffround`. Use `npm run demo:cli`,
`npm run demo:dashboard` e `node scripts/layout-check.mjs`. Para testar o
executável de distribuição, defina `DIFFROUND_BIN` com o caminho absoluto
do binário compilado em modo release.

## Pacotes nativos

O workflow **Native packages** roda manualmente ou ao enviar uma tag
`v*`. Ele compila as duas variantes em Linux, macOS e Windows, verifica a
fila da demo e guarda os arquivos `.tar.gz` e os hashes SHA-256 nos artefatos
do GitHub Actions. Em tags, o workflow também verifica os seis arquivos e
gera atestados de proveniência. Para conferir um pacote baixado, use
`gh attestation verify arquivo.tar.gz --repo fabiohk/diffround`. A publicação
de uma release é separada.

## Commits

Assine cada commit com `git commit -S` e confira com `git verify-commit HEAD`.

Mensagens curtas em inglês, no imperativo, no formato
[Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`,
`docs:`, `test:`, `refactor:`, `ci:`, com escopo opcional, como
`fix(dashboard):`. O corpo explica o porquê quando não for óbvio.

## Publicar a demo

A demo estática com dados fictícios sai de `npm run site`. Veja
[docs/publicar-demo.md](docs/publicar-demo.md).
