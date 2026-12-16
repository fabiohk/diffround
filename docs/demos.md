# Demos

[← Voltar ao README](../README.md)

## Uma rodada de verdade, com duas contas

Vídeos de uma rodada completa, acelerados nas esperas (o canto mostra a velocidade):

- [▶ GitHub](https://github.com/fabiohk/diffround/releases/download/demo-github-2026-12-15/diffround-github-round-rapido.mp4)
  (41 s, mp4, 1,7 MB; [webm](https://github.com/fabiohk/diffround/releases/download/demo-github-2026-12-15/diffround-github-round-rapido.webm),
  [versão em tempo real, 2 min 26 s](https://github.com/fabiohk/diffround/releases/download/demo-github-2026-12-15/diffround-github-round-v2.webm))
- [▶ GitLab](https://github.com/fabiohk/diffround/releases/download/demo-gitlab-2026-12-15/diffround-gitlab-round-rapido.mp4)
  (45 s, mp4, 2,2 MB; [webm](https://github.com/fabiohk/diffround/releases/download/demo-gitlab-2026-12-15/diffround-gitlab-round-rapido.webm),
  [versão em tempo real, 2 min 49 s](https://github.com/fabiohk/diffround/releases/download/demo-gitlab-2026-12-15/diffround-gitlab-round-v3.webm))

Os vídeos ficam nas releases [demo-github-2026-12-15](https://github.com/fabiohk/diffround/releases/tag/demo-github-2026-12-15)
e [demo-gitlab-2026-12-15](https://github.com/fabiohk/diffround/releases/tag/demo-gitlab-2026-12-15), fora do histórico do git.

Duas contas reais num projeto de teste, cada uma com um agente e o próprio
dashboard. À esquerda o autor (Claude Code), à direita o revisor (Codex),
embaixo o log da rodada. Cada agente só age quando o `diffround watch` diz que
é a vez dele:

1. O autor abre o PR (MR no GitLab) e o DiffRound põe o revisor em **Agora**.
2. O revisor pede mudanças; em 1 ou 2 segundos a vez volta para o autor
   ("pediu mudanças no commit atual").
3. O autor envia os ajustes e pede revisão de novo; o PR volta para o revisor.
4. O revisor aprova, o autor vê "Aprovado. Confira o CI antes do merge." e faz
   o merge.

O roteiro que monta as rodadas fica no repositório
[diffround-lab](https://github.com/fabiohk/diffround-lab/tree/lab-runner).

## Demo embutida

As imagens abaixo usam só os dados fictícios da demo embutida: nenhum token, conta ou PR real.

**O dashboard**: abrir um PR que voltou, pegar o próximo, ver o que está com o
autor e montar o contexto pro agente.

![Dashboard: da fila ao contexto pro agente](demo/dashboard.gif)

| Tema escuro | Celular |
| --- | --- |
| ![Dashboard no tema escuro](demo/dashboard-dark.png) | ![Dashboard no celular](demo/dashboard-phone.png) |

**Abrir no agente**: Claude Code e Claude Desktop abrem com a instrução já
preenchida; Codex e opencode abrem num terminal deste computador, em modo de
leitura ou de plano. **Iniciar revisão** marca o PR e já abre o agente que
você escolher. A instrução já vem com os limites de somente leitura.

![Dashboard: contexto pro agente](demo/dashboard-agent.png)

**Conectar sem terminal**: em **Conexões**, clique em **Entrar com GitHub**
e aprove no próprio GitHub, ou cole um token de leitura. O DiffRound testa
com o provedor, mostra com qual conta entrou e sugere os repositórios pelos
seus PRs.

![Dashboard: Entrar com GitHub](demo/dashboard-github-login.png)

![Dashboard: conectar o GitHub](demo/dashboard-connect.png)

**Troféus**: conquistas contadas só no seu computador, como revisar em menos
de 1 hora um PR que voltou.

![Dashboard: troféus](demo/dashboard-trophies.png)

**Na CLI**, o mesmo que pede você agora, com os PRs que voltaram pra você primeiro:

![CLI: diffround inbox now e diffround list --lane again](demo/cli-inbox.svg)

**A próxima rodada pronta para um agente**, em modo somente leitura:

![CLI: diffround inbox next e diffround explain next](demo/cli-agent.svg)

**Pela CLI**, `watch` espera a próxima rodada e `open` entrega o comando
pronto para o agente que você usa:

![CLI: diffround watch --once e diffround open next --agent codex](demo/cli-open.svg)

**Releases e métricas** de PRs abertos e revisados:

![CLI: diffround releases e diffround metrics](demo/cli-releases.svg)
