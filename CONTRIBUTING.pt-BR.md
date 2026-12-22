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
  e as imagens da CLI.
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

A demo estática com dados fictícios sai de `pnpm run site`. Veja
[docs/publicar-demo.pt-BR.md](docs/publicar-demo.pt-BR.md).

## Próximas melhorias

Siga a ordem abaixo, com um pull request por etapa. Execute `pnpm check` e
`pnpm test` a cada etapa. Preserve a compatibilidade dos formatos JSON e MCP.

1. Gere os tipos de resposta do dashboard a partir dos modelos de serialização
   em Rust. Compare respostas nativas e WASM em `apps/dashboard/parity.ts`,
   incluindo campos ausentes e nulos. Faça a CI detectar tipos desatualizados.
2. Adicione códigos de erro estáveis às respostas. Traduza as mensagens nos
   dois idiomas e teste se falhas de autenticação expõem credenciais na
   interface ou nos logs.
3. Separe os adaptadores em `crates/cli/src/providers`. Use os códigos para
   repetir leituras apenas em falhas transitórias. Respeite Retry-After e os
   prazos. Teste cancelamento durante a espera, falha parcial e ordenação.
4. Use estados de revisão tipados nas métricas, nos troféus e na CLI.
   Confira se os mesmos dados geram totais e IDs iguais nos dois idiomas.
5. Extraia a sincronização de App.svelte. Em `scripts/check-native.ts`,
   verifique foco do teclado, anúncios de estado e marcações em respostas
   atrasadas, canceladas e fora de ordem.
6. Teste os pacotes de lançamento no Linux, macOS e Windows. Compile com e
   sem dashboard, confira a saída da CLI e abra o dashboard empacotado sem
   rede. Exija sucesso nas três plataformas antes da publicação.
