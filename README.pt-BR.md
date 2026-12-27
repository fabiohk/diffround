# DiffRound

[English](README.md) · Português (Brasil)

Mesa pessoal de revisão para PRs e MRs, com dashboard e CLI que leem as mesmas
origens e compartilham a fila local. O DiffRound mostra de quem é a vez em cada
PR, a sua ou a do autor, do mesmo jeito no GitHub, no GitLab e no Bitbucket.
Escolha o que revisar, acompanhe o que voltou e prepare o contexto
para um agente sem publicar comentários nem alterar o servidor Git.

## Comece em 2 minutos

Com o executável nativo no `PATH`, rode estes comandos para conhecer a fila
com dados fictícios. A CLI funciona sem iniciar o servidor.

```sh
diffround inbox now --demo
diffround serve --demo --open
```

Para usar suas contas, rode `diffround start`. Em **Conexões**, escolha o
provedor, faça login e salve os repositórios. Clique em **Atualizar**.
O servidor escuta apenas em `127.0.0.1`. Use Ctrl+C para encerrá-lo.

## Idioma

A CLI usa o idioma do sistema e o dashboard usa o do navegador. Se o idioma
não for compatível, o DiffRound usa inglês. Para escolher o idioma da CLI e das
instruções para agentes, use `--lang` em um comando ou defina `DIFFROUND_LANG`
no ambiente. A opção da linha de comando tem prioridade.

```sh
diffround inbox now --demo --lang pt-BR
DIFFROUND_LANG=en diffround inbox now --demo
```

No PowerShell, defina a variável antes do comando. Ela vale até o fim da sessão.

```powershell
$env:DIFFROUND_LANG = "en"
diffround inbox now --demo
```

No dashboard, use **Idioma** para escolher **PT-BR** ou **EN**. O navegador
guarda sua preferência. Títulos de PRs e outros dados do repositório
permanecem no idioma original.

## Instalar a partir do código

A versão padrão reúne CLI e dashboard em um executável. Para compilá-la,
instale Rust estável, Node.js 24 e pnpm 10. No Linux, você também precisa
de pkg-config e dos cabeçalhos do OpenSSL. Depois de compilar, o executável
funciona sem Node.js ou pnpm.

```sh
git clone https://github.com/fabiohk/diffround.git
cd diffround
rustup target add wasm32-unknown-unknown
pnpm --dir apps/dashboard install --frozen-lockfile
pnpm --dir apps/dashboard build
cargo install --locked --path crates/cli
```

Para instalar apenas a CLI, rode `cargo install --locked --path crates/cli --no-default-features`
na raiz do repositório. Essa variante dispensa o alvo WebAssembly e o pnpm e
mantém os conectores, `watch` e MCP. Veja [compilação e pacotes](CONTRIBUTING.pt-BR.md#compilar-a-versão-nativa).

## Veja funcionando

Para experimentar com dados fictícios, rode `diffround serve --demo`.
No dashboard, escolha uma mudança e abra o contexto para o agente.

![Dashboard: da fila ao contexto pro agente](docs/demo/dashboard.gif)

No terminal, rode `diffround inbox now --demo` para ver o que pede sua atenção.

![Fila de revisão no terminal](docs/demo/cli-inbox.svg)

[Mais telas e gravações de dezembro de 2026 com GitHub e GitLab](docs/demos.pt-BR.md).

## Uso rápido

```sh
diffround start                       # dashboard no navegador
diffround serve --port 8080          # servidor em primeiro plano
diffround inbox now                   # o que pede você agora, na CLI
diffround watch                       # avisa quando algo entra em Agora
diffround open next --agent codex     # comando pronto pra revisar com um agente
```

## Documentação

- [Dashboard](docs/dashboard.pt-BR.md): Agora, Acompanhando, Fora da fila e troféus.
- [Conexões](docs/conexoes.pt-BR.md): GitHub, GitLab e Bitbucket, tokens, `gh`, `glab` e twg.
- [CLI](docs/cli.pt-BR.md): comandos da fila e do contexto.
- [Agentes](docs/agentes.pt-BR.md): abrir no Claude Code, Codex ou opencode, `watch` e MCP.
- [Problemas comuns](docs/problemas.pt-BR.md).
- [Snapshot v1](docs/snapshot.pt-BR.md): o formato JSON da fila.
- [Arquitetura](ARCHITECTURE.pt-BR.md) e [MCP](HARNESS.pt-BR.md).

## Contribuir

Veja [CONTRIBUTING.md](CONTRIBUTING.pt-BR.md).

## Licença

[MIT](LICENSE).
