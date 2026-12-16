# DiffRound

Mesa pessoal de revisão para PRs e MRs, com dashboard e CLI que leem as mesmas
origens e compartilham a fila local. O DiffRound mostra de quem é a vez em cada
PR, a sua ou a do autor, do mesmo jeito no GitHub, no GitLab e no Bitbucket.
Escolha o que revisar, acompanhe o que voltou e prepare o contexto
para um agente sem publicar comentários nem alterar o servidor Git.

## Comece em 2 minutos

Precisa do Node 22 ou mais novo.

```sh
git clone https://github.com/fabiohk/diffround.git
cd diffround
npm install -g "./$(npm pack --silent)"
diffround start
```

`start` abre o dashboard no navegador. Em **Conexões**, entre no GitHub,
GitLab ou Bitbucket e escolha os repositórios; a fila aparece na hora.

Para atualizar, pare o `diffround start` e rode `git pull` e as duas últimas
linhas de novo na mesma pasta. Não use `npm install -g github:fabiohk/diffround`:
no npm 11 o comando `diffround` fica quebrado mesmo com a instalação dizendo que deu certo.

Para experimentar sem conta, com dados fictícios: `diffround serve --demo`.

## Veja funcionando

Uma rodada completa com duas contas reais, cada uma com um agente (Claude Code e Codex)
que só age quando o `diffround watch` diz que é a vez dele:

- [▶ GitHub](https://github.com/fabiohk/diffround/releases/download/demo-github-2026-12-15/diffround-github-round-rapido.mp4)
  (41 s, mp4, 1,7 MB; [webm](https://github.com/fabiohk/diffround/releases/download/demo-github-2026-12-15/diffround-github-round-rapido.webm),
  [versão em tempo real, 2 min 26 s](https://github.com/fabiohk/diffround/releases/download/demo-github-2026-12-15/diffround-github-round-v2.webm))
- [▶ GitLab](https://github.com/fabiohk/diffround/releases/download/demo-gitlab-2026-12-15/diffround-gitlab-round-rapido.mp4)
  (45 s, mp4, 2,2 MB; [webm](https://github.com/fabiohk/diffround/releases/download/demo-gitlab-2026-12-15/diffround-gitlab-round-rapido.webm),
  [versão em tempo real, 2 min 49 s](https://github.com/fabiohk/diffround/releases/download/demo-gitlab-2026-12-15/diffround-gitlab-round-v3.webm))

![Dashboard: da fila ao contexto pro agente](docs/demo/dashboard.gif)

Mais imagens do dashboard e da CLI em [docs/demos.md](docs/demos.md).

## Uso rápido

```sh
diffround start                       # dashboard no navegador
diffround inbox now                   # o que pede você agora, na CLI
diffround watch                       # avisa quando algo entra em Agora
diffround open next --agent codex     # comando pronto pra revisar com um agente
```

## Documentação

- [Dashboard](docs/dashboard.md): Agora, Acompanhando, Fora da fila e troféus.
- [Conexões](docs/conexoes.md): GitHub, GitLab e Bitbucket, tokens, `gh`, `glab` e twg.
- [CLI](docs/cli.md): comandos da fila e do contexto.
- [Agentes](docs/agentes.md): abrir no Claude Code, Codex ou opencode, `watch` e MCP.
- [Problemas comuns](docs/problemas.md).
- [Snapshot v1](docs/snapshot.md): o formato JSON da fila.
- [Arquitetura](ARCHITECTURE.md) e [MCP](HARNESS.md).

## Contribuir

Veja [CONTRIBUTING.md](CONTRIBUTING.md).

## Licença

[MIT](LICENSE).
