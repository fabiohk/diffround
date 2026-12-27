# Contribuir com o DiffRound

[English](CONTRIBUTING.md) · Português (Brasil)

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
rustup target add wasm32-unknown-unknown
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
rustup target add wasm32-unknown-unknown
pnpm --dir apps/dashboard install --frozen-lockfile
pnpm check
cargo test --locked --workspace --no-default-features
pnpm test
```

O comando `pnpm test` compila o site, testa a página estática sem acesso
à rede, executa os testes Rust e verifica o dashboard servido pela CLI.
Para incluir um snapshot público local nos testes dos dois modos, defina
`DIFFROUND_PUBLIC_SNAPSHOT` com o caminho absoluto do arquivo JSON.

Rode `pnpm format` na raiz do repositório para formatar Rust, Svelte, CSS e TypeScript.

## Traduzir mensagens

Os arquivos JSON em `locales/` associam cada texto em português do Brasil à
tradução em inglês. O motor Rust e o dashboard compartilham `core.json`.
Mantenha os marcadores `{}` na mesma ordem nos dois idiomas. Traduza as
mensagens antes de combiná-las com dados do usuário. Preserve os IDs dos
provedores, os títulos importados e as instruções personalizadas.

Rode `pnpm test` para verificar os catálogos e os dois idiomas do dashboard.
Recompile o dashboard depois de alterar um catálogo compartilhado.

## Antes de abrir o PR

- Confira a suíte de testes acima.
- Escreva o código e os comentários em inglês. Ao mudar textos da interface,
  confira as versões em inglês e português do Brasil. Atualize também os
  arquivos `.pt-BR.md` ao editar a documentação em inglês.
- Rode **`pnpm run demo:cli`** depois de mudar a saída da CLI. As imagens em
  `docs/demo/cli-*.svg` vão no commit.
- **Sem dependências novas em runtime.** Ferramentas de desenvolvimento, como
  o Playwright, ficam fora do executável.
- **Só dados fictícios** em testes de CI, demos e imagens. Evite tokens, contas ou
  repositórios reais.

## O que o CI confere

- **CI** verifica as duas variantes Rust, a interface Svelte, o site estático
  e as imagens da CLI. Também testa a CLI no Windows e no macOS.
- **Demos** refaz as imagens do dashboard (`docs/demo/dashboard*`) com
  Playwright e ffmpeg e, na `main`, faz o commit delas sozinho. Também roda
  `scripts/layout-check.ts`, que abre cada tela e janela de 1440px a 360px e
  falha se algo sair da caixa. Não precisa gerar essas imagens à mão.

Para regenerar as imagens, instale ffmpeg e Chromium, compile o dashboard
e rode `cargo build --locked -p diffround`. Use `pnpm run demo:cli`,
`pnpm run demo:dashboard` e `node scripts/layout-check.ts`. Para testar o
executável de distribuição, defina `DIFFROUND_BIN` com o caminho absoluto
do binário compilado em modo release.

## Pacotes nativos

Use SemVer para o executável distribuído. Defina a versão em
`crates/cli/Cargo.toml`, atualize `Cargo.lock` com
`cargo check -p diffround --no-default-features` e inclua ambos no commit.
Use patch para correções e minor para funcionalidades. Antes da 1.0,
anuncie mudanças incompatíveis em uma versão minor.

Execute **Native packages** manualmente no commit da versão. O fluxo testa
a CLI e o dashboard embarcado após a extração em Linux e macOS (x64 e ARM64)
e Windows (x64). Cada plataforma gera `diffround-v<versão>-<target>.tar.gz`
e um hash SHA-256. Para compilar localmente sem dashboard, use
`cargo build --release --locked -p diffround --no-default-features`.

Após os cinco testes passarem, crie uma tag assinada com a versão da CLI
usando `git tag -s vX.Y.Z -m "Release vX.Y.Z"` e envie com
`git push origin vX.Y.Z`. O fluxo de tags verifica os hashes e gera atestados
de proveniência. Confira o download com
`gh attestation verify arquivo.tar.gz --repo fabiohk/diffround`.
A publicação no GitHub Releases é uma etapa separada.

## Commits

Assine cada commit com `git commit -S` e confira com `git verify-commit HEAD`.

Mensagens curtas em inglês, no imperativo, no formato
[Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`,
`docs:`, `test:`, `refactor:`, `ci:`, com escopo opcional, como
`fix(dashboard):`. O corpo explica o porquê quando não for óbvio.

## Publicar a demo

A demo estática com dados fictícios sai de `pnpm run site`. Veja
[docs/publicar-demo.pt-BR.md](docs/publicar-demo.pt-BR.md).

## Alterações no contrato da fila

Ao alterar uma linha serializada em Rust, execute
`UPDATE_TYPES=1 cargo test -p diffround-core dashboard_types` e revise
`apps/dashboard/generated/queue.ts`. Inclua o arquivo no commit do modelo.
A CI confere os tipos sem reescrever o arquivo. Preserve os formatos JSON e MCP.

Execute `pnpm check` e `pnpm test`. O teste nativo compara as linhas completas
com o WASM, incluindo campos ausentes e nulos. Também verifica o foco do
teclado e as marcações locais durante a atualização. Repita leituras apenas
em falhas transitórias e teste o cancelamento durante a espera por Retry-After.
