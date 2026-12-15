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
Enquanto o repositório for privado, o `git clone` usa o seu acesso do git a ele.

Para atualizar, pare o `diffround start` e rode na mesma pasta:

```sh
git pull
npm install -g "./$(npm pack --silent)"
diffround start
```

Não use `npm install -g github:fabiohk/diffround`. O npm 11, que vem com o
Node 24 ou mais novo, instala assim apontando para uma pasta temporária que
ele mesmo apaga, e o comando `diffround` fica quebrado mesmo com a instalação
dizendo que deu certo. O `npm pack` gera o pacote na sua pasta, e instalar
esse arquivo funciona em qualquer versão do npm.

## Veja funcionando

### Uma rodada de verdade, com duas contas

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

### Demo embutida

As imagens abaixo usam só os dados fictícios da demo embutida: nenhum token, conta ou PR real.

**O dashboard**: abrir um PR que voltou, pegar o próximo, ver o que está com o
autor e montar o contexto pro agente.

![Dashboard: da fila ao contexto pro agente](docs/demo/dashboard.gif)

| Tema escuro | Celular |
| --- | --- |
| ![Dashboard no tema escuro](docs/demo/dashboard-dark.png) | ![Dashboard no celular](docs/demo/dashboard-phone.png) |

**Abrir no agente**: Claude Code e Claude Desktop abrem com a instrução já
preenchida; Codex e opencode abrem num terminal deste computador, em modo de
leitura ou de plano. **Iniciar revisão** marca o PR e já abre o agente que
você escolher. A instrução já vem com os limites de somente leitura.

![Dashboard: contexto pro agente](docs/demo/dashboard-agent.png)

**Conectar sem terminal**: em **Conexões**, clique em **Entrar com GitHub**
e aprove no próprio GitHub, ou cole um token de leitura. O DiffRound testa
com o provedor, mostra com qual conta entrou e sugere os repositórios pelos
seus PRs.

![Dashboard: Entrar com GitHub](docs/demo/dashboard-github-login.png)

![Dashboard: conectar o GitHub](docs/demo/dashboard-connect.png)

**Troféus**: conquistas contadas só no seu computador, como revisar em menos
de 1 hora um PR que voltou.

![Dashboard: troféus](docs/demo/dashboard-trophies.png)

**Na CLI**, o mesmo que pede você agora, com os PRs que voltaram pra você primeiro:

![CLI: diffround inbox now e diffround list --lane again](docs/demo/cli-inbox.svg)

**A próxima rodada pronta para um agente**, em modo somente leitura:

![CLI: diffround inbox next e diffround explain next](docs/demo/cli-agent.svg)

**Pela CLI**, `watch` espera a próxima rodada e `open` entrega o comando
pronto para o agente que você usa:

![CLI: diffround watch --once e diffround open next --agent codex](docs/demo/cli-open.svg)

**Releases e métricas** de PRs abertos e revisados:

![CLI: diffround releases e diffround metrics](docs/demo/cli-releases.svg)

Para gerar de novo depois de mudar a CLI, rode `npm run demo:cli`. O CI confere
se as imagens batem com a saída atual. As imagens do dashboard são refeitas pelo
workflow **Demos** a cada mudança na interface e entram na `main` sozinhas
(`npm run demo:dashboard` gera localmente, com Playwright e ffmpeg).

## Dashboard

Para experimentar sem conta, execute `node cli.mjs serve --demo`
(ou `diffround serve --demo` se instalou a CLI) e abra o endereço local que o
comando imprimir. A demo funciona offline, usa dados fictícios de GitHub e
GitLab e não lê conexões, tokens ou marcações da sua fila real. Também é possível
abrir `demo.html` diretamente no navegador. Para reconstruí-lo a partir do
código, use `npm run build`.

- **Agora** mostra o que precisa de você, com retornos primeiro. Seus próprios
  PRs entram aqui quando o próximo passo é seu: conflito com a base, CI falhando,
  pedido de mudanças no commit atual ou pronto pra merge. Pronto pra merge
  pede as aprovações lidas no commit atual, em qualquer provedor: um repo sem
  regra de aprovação não põe um PR sem revisão no Agora. Os que esperam
  revisão ficam em **Acompanhando**, com o motivo. **Pegar
  próximo** assume a próxima mudança da fila visível; a mudança vai para
  **Acompanhando**. **Devolver à fila** só desfaz essa marca local.
- **Acompanhando** deixa visível o que está com o autor, suas mudanças e
  releases abertas. Cobertura da release e aprovações aparecem no detalhe,
  sem simular publicação ou aprovação no provedor.
- **Fora da fila** guarda mudanças que não pedem ação e itens ocultos, que
  podem ser restaurados. **Contexto pro agente** concentra o modo de revisão,
  o modo de explicação, a instrução, o comando e o JSON, e abre a revisão no
  agente (veja [Abrir no agente](#abrir-no-agente)).
- **Simular novo commit** faz `atlas/infra #16` voltar na demo. Para testar
  dados próprios, use **Fonte de dados → Abrir snapshot JSON**.
- **Conexões** faz o login no GitHub, GitLab e Bitbucket com um token de
  leitura e escolhe os repositórios (veja
  [Conectar](#conectar-uma-vez-usar-na-cli-e-no-dashboard)). Na demo, o login
  é de mentira e nada é enviado.
- **Troféus** mostra suas conquistas, contadas só no seu computador (veja
  [Troféus](#troféus)). A arquitetura está em [ARCHITECTURE.md](ARCHITECTURE.md).

A demo persiste ações no navegador, separadas da fila conectada. Snapshots importados
são lidos na memória da aba. A exportação em **Fonte de dados** contém o
snapshot de origem para a CLI, não as marcações pessoais.

## CLI

Requer Node 22 ou superior. Sem dependências em runtime.

```sh
node cli.mjs inbox now
node cli.mjs inbox next --json
node cli.mjs active --stack Terraform
node cli.mjs releases --json
node cli.mjs metrics --input snapshot.json
node cli.mjs context next
node cli.mjs brief 'github@github.example.invalid/atlas/api#83'
node cli.mjs explain atlas/api#83
npm test
```

`inbox now|watch|archive|next` é o fluxo enxuto do dashboard.
`list` e `next` preservam a fila por `--lane first|again|author|other` e
`--repo`, `--stack`, `--query` e `--origin`. `context` retorna sempre JSON,
enquanto `brief` e `explain` retornam texto por padrão e aceitam `--json`.
`npm test` roda a suíte; o CI roda a mesma suíte no Node 22 e 24 e confere
se `demo.html` foi reconstruído com `npm run build` depois de mudar o código.
`npm pack` gera um pacote instalável localmente com `diffround` e o alias
`review-baton`.

## Conectar uma vez, usar na CLI e no dashboard

Instale como em [Comece em 2 minutos](#comece-em-2-minutos). Dentro do
checkout, você também pode trocar `diffround` por `node cli.mjs`.

### Pelo dashboard

1. Rode `diffround start`, que abre o dashboard no navegador. `diffround serve`
   faz o mesmo sem abrir o navegador.
2. Em **Conexões**, entre no provedor:
   - **GitHub**: clique em **Entrar com GitHub**, abra github.com/login/device,
     digite o código que aparece e aprove. Sem criar token nenhum.
   - **Qualquer provedor**: cole um token de leitura e clique em
     **Testar e entrar**. O DiffRound pergunta ao provedor de quem é o token
     e só salva se ele for aceito.
3. Marque até 5 repositórios por provedor na lista, que traz os repositórios
   da sua conta e tem busca. **Sugerir pelos meus PRs** já marca os
   repositórios onde você tem PRs abertos ou pedidos de revisão. Um repositório
   que não aparece na lista pode ser digitado na busca. Clique em
   **Salvar repositórios** e a fila aparece na hora.
4. A fila se atualiza sozinha a cada 2 minutos enquanto a aba está aberta e
   visível, e espera mais se a origem limitar as leituras. Dá para desligar em
   **Fonte de dados**.

| Provedor | Onde criar o token | Permissão |
| --- | --- | --- |
| GitHub | [Tokens classic](https://github.com/settings/tokens/new?scopes=repo&description=DiffRound) | `repo`. Um token fine-grained com leitura em Pull requests, Contents e Commit statuses também serve, mas o GitHub não deixa esse tipo de token ler os checks, então o CI dos seus PRs aparece como desconhecido. |
| GitLab | [Access tokens](https://gitlab.com/-/user_settings/personal_access_tokens?name=DiffRound&scopes=read_api) | `read_api` |
| Bitbucket | [Tokens de API da Atlassian](https://id.atlassian.com/manage-profile/security/api-tokens) | `read:user:bitbucket`, `read:workspace:bitbucket`, `read:repository:bitbucket` e `read:pullrequest:bitbucket`, com o e-mail da conta Atlassian |

O token fica só neste computador, em `credentials.json` no perfil local
(legível só por você), e o navegador nunca recebe um token de volta.
**Esquecer token** apaga o token salvo; `diffround logout github` faz o
mesmo pelo terminal. Um token no terminal (variável de ambiente) sempre tem
prioridade sobre o salvo, e a CLI usa os tokens salvos pelo dashboard.

Sem token, o DiffRound usa o login das CLIs oficiais: `gh auth login` no GitHub
e [`glab auth login`](https://docs.gitlab.com/cli/auth/login/) no GitLab. Com o
glab, tanto o login pelo navegador (OAuth) quanto um token pessoal servem; o
DiffRound pede o token ao glab a cada leitura, então um login OAuth renovado
pelo glab continua valendo com o dashboard aberto.
No Bitbucket, o DiffRound também aceita o token de API configurado para o
[twg](https://atlassian.github.io/twg-cli/), a CLI da Atlassian: as variáveis
`TWG_BBC_TOKEN` e `TWG_USER` (o e-mail da conta). O login do twg pelo navegador
não dá acesso ao Bitbucket, e o token precisa das mesmas quatro permissões de
leitura da tabela acima.

#### Entrar com GitHub

O botão usa o [device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)
de um app OAuth do GitHub, com o escopo `repo`. Ele precisa só do client ID
do app, que é público; não existe client secret e nenhum servidor além do
seu computador. O código do aparelho e o token ficam no processo local, e a
página só vê o código que você digita no GitHub.

O botão aparece quando há um client ID. Para usar o seu próprio app:

1. No GitHub, abra **Settings > Developer settings > OAuth Apps > New OAuth App**.
2. Preencha nome e homepage (qualquer endereço seu), marque
   **Enable Device Flow** e salve.
3. Rode o dashboard com o client ID:

```sh
DIFFROUND_GITHUB_CLIENT_ID=Ov23li... diffround serve
```

### Pelo terminal

```sh
# GitHub: aproveite o login local do GitHub CLI.
gh auth login --hostname github.com
diffround discover github          # onde você tem PRs abertos ou pedidos de revisão
diffround connect github dono/repo

# GitLab: aproveite o login local do glab.
glab auth login --hostname gitlab.com
diffround connect gitlab grupo/projeto

# Bitbucket: carregue as credenciais no ambiente local primeiro.
diffround connect bitbucket workspace/repo

diffround connections --check
diffround inbox now
diffround serve
```

`diffround discover` faz a mesma busca na CLI e não salva nada. No GitHub ela usa
a busca de PRs (`author:@me` e `review-requested:@me`); no GitLab, seus MRs e os
que pedem sua revisão; no Bitbucket, só os PRs que você abriu em cada workspace, porque a API não
tem busca por pedidos de revisão.

`connect` verifica leitura **antes** de trocar os repositórios daquele provedor.
Passe até cinco repositórios no mesmo comando; repetir o comando substitui a lista
da origem. `diffround disconnect bitbucket` tira apenas o provedor do perfil
local. O app guarda a seleção, e os tokens colados no dashboard, em `$XDG_CONFIG_HOME/diffround`
ou `~/.config/diffround` no Unix, `%APPDATA%/diffround` no Windows.
É possível escolher um diretório com `DIFFROUND_CONFIG_DIR` absoluto.
Um perfil antigo em `review-baton` continua sendo usado enquanto não existir
a pasta `diffround`, e as variáveis `REVIEWBATON_*` valem quando a
equivalente `DIFFROUND_*` não estiver definida.

```sh
diffround inbox take next           # o dashboard mostra em Acompanhando
diffround inbox watch --json
# Flags explícitas substituem o perfil só para este comando:
diffround serve --github octocat/Hello-World --public --viewer SEU_LOGIN --limit 3
```

`serve` imprime a página local. Ela consulta as mesmas origens e lê as
marcações ao atualizar ou ao voltar para a janela. Conexões salvas em
**Conexões** valem na hora; as feitas por `diffround connect` valem ao
reiniciar `serve`. Com flags de provedor, a tela Conexões fica oculta. JSON é opcional para exportar ou trabalhar offline.
Para experimentar no dashboard sem usar o perfil, execute `diffround serve --demo`.
Para snapshots, use **Fonte de dados → Abrir snapshot JSON** no navegador
ou passe `--input arquivo.json` a um comando de fila da CLI.

| Origem | Credencial local | O que a fila consegue provar |
| --- | --- | --- |
| GitHub.com | Login no [GitHub CLI](https://docs.github.com/en/github-cli/github-cli/authenticating-with-github-cli) ou `DIFFROUND_GITHUB_TOKEN` com acesso de leitura aos repositórios escolhidos | Pedido de revisão, reviews (comentário, aprovação, pedido de mudanças) com o commit revisado, e commits novos desde a sua revisão quando a cadeia de commits prova. Nos seus PRs, também CI e conflito com a base. |
| GitLab.com | `glab auth login` ou `DIFFROUND_GITLAB_TOKEN` com [`read_api`](https://docs.gitlab.com/security/tokens/access_token_scopes/) | O mesmo que no GitHub. Comentários e as notas de aprovação e de pedido de mudanças viram reviews, ligadas à versão do MR daquele momento. Um revisor que volta a "não revisado" conta como pedido de revisão de novo. Nos seus MRs, a pipeline do commit atual e o estado de merge, que só acrescenta bloqueios (conflito, pedido de mudanças). |
| Bitbucket Cloud | `DIFFROUND_BITBUCKET_EMAIL` + `DIFFROUND_BITBUCKET_TOKEN` ([token de API Atlassian](https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/): `read:user:bitbucket`, `read:workspace:bitbucket`, `read:repository:bitbucket` e `read:pullrequest:bitbucket`), ou token OAuth de usuário no mesmo campo sem e-mail | O mesmo que no GitHub, pela atividade do PR: comentários, aprovações e pedidos de mudanças, ligados ao push daquele momento. Nos seus PRs, os builds do commit atual. O Bitbucket não tem como pedir revisão de novo, então só commits novos trazem o PR de volta. |

Para um teste público de GitLab, use seu login em `--viewer`; para
Bitbucket, use o UUID da conta, com ou sem chaves. As variáveis de token
pertencem ao terminal/gerenciador de segredos, nunca à URL, à página, ao
snapshot ou ao repositório. O serviço escuta apenas `127.0.0.1`.
Quando consulta mais de uma origem, uma falha mantém a última fila
em vez de omitir silenciosamente o provedor. A primeira leitura mostra o
erro. O cache de 30 segundos é só em memória e vale só para a
atualização automática: o botão Atualizar sempre lê as origens de novo.

**A demo hospedada continua fictícia.** O modo conectado está no dashboard
local. Instalação multiusuário no navegador e suporte a GitLab self-managed,
GitHub Enterprise Server e Bitbucket Data Center são trabalhos futuros.

## Publicar a demo

A demo pública é só a página com dados fictícios: não lê PRs, não recebe
tokens e não acessa a rede. `npm run site` gera a pasta `site/` com dois
arquivos, `index.html` e `_headers`, que repete os cabeçalhos de segurança
do dashboard local. Nada mais do repositório vai para o site.

No Cloudflare Pages (grátis, aceita repositório privado):

1. Em **Workers & Pages > Create > Pages > Connect to Git**, escolha o
   repositório. O Cloudflare pede acesso a ele pelo app do GitHub.
2. Use **Build command** `npm run site`, **Build output directory** `site` e
   a variável `NODE_VERSION` = `22`.
3. Salve. Cada push na `main` publica a demo de novo.

O mesmo `site/` serve em qualquer hospedagem estática que leia `_headers`,
como a Netlify.

## Problemas comuns

- **"Não encontrei login do GitHub"**: cole um token em **Conexões**, rode
  `gh auth login --hostname github.com` ou defina `DIFFROUND_GITHUB_TOKEN` no
  terminal.
- **"Não encontrei login do GitLab"**: cole um token em **Conexões**, rode
  `glab auth login --hostname gitlab.com` ou defina `DIFFROUND_GITLAB_TOKEN` no
  terminal.
- **"O GitHub não aceitou a credencial"**: o token expirou ou foi revogado.
  Use **Trocar token** em **Conexões**.
- **Não aparece o botão Entrar com GitHub**: falta o client ID do app OAuth.
  Defina `DIFFROUND_GITHUB_CLIENT_ID` ou cole um token.
- **"Device Flow" desligado**: nas configurações do app OAuth, marque
  **Enable Device Flow**.
- **O provedor limitou as leituras**: a mensagem diz em quantos minutos tentar
  de novo. O dashboard mantém a última fila até lá.
- **"A porta está em uso"**: escolha outra com `diffround serve --port 4800`.
- **"Configuração local de conexões inválida ou inacessível"**: o arquivo
  `connections.json` do perfil precisa ser um arquivo comum, legível só por
  você (`chmod 600`), com até 16 KB.
- **Um PR não aparece em Agora**: com histórico de reviews incompleto ou
  sem prova de commits novos, ele fica em **Fora da fila** com o motivo,
  em vez de aparecer como primeira revisão ou retorno.

## Agentes e instruções

A CLI funciona por conta própria. `diffround brief next` sugere uma instrução
de revisão; `diffround explain next` usa o modo de entendimento. No dashboard
conectado, **Prompts** permite personalizar as duas instruções. A CLI também
pode gravar a orientação de um arquivo de texto local:

```sh
diffround prompt set review --file orientacoes.txt
diffround prompt show review
diffround prompt reset review
diffround mcp
```

### Abrir no agente

Em **Contexto pro agente**, informe uma vez a pasta local do repositório (fica
só neste navegador) e escolha o agente:

| Agente | Como abre |
| --- | --- |
| Claude Code | Link `claude-cli://open` com a pasta e a instrução, ou o comando `claude --permission-mode plan`. |
| Claude Desktop | Link `claude://code/new` com a pasta e a instrução. O app pede confirmação da pasta. |
| Codex | **Abrir** abre um terminal com `codex -s read-only -a on-request` na pasta. **No app** usa o link `codex://new` do app do Codex. Ou copie o comando. |
| opencode | **Abrir** abre um terminal com `opencode --agent plan --prompt` na pasta. Ou copie o comando. |

O terminal é aberto pelo `diffround start` no próprio computador (macOS e
Linux; no Windows, use o comando). A instrução e a pasta vão por arquivos
temporários que só você lê, apagados quando o terminal abre, e nada do PR passa
pelo shell como comando. Em **Ao clicar em Iniciar revisão**, escolha só marcar
o PR na fila ou marcar e abrir um dos agentes. O padrão é o Claude Code.

Os links só preenchem a instrução: você confere e envia no app. O link do
Claude Code passa a funcionar depois que você usou `claude` no terminal pelo
menos uma vez, e aceita instruções de até 5.000 caracteres; acima disso, use o
comando. Sem pasta, o Claude Code abre o último clone do repositório do
GitHub em que você usou `claude`.

Pela CLI, o mesmo:

```sh
diffround open next --agent claude-code --dir ~/code/api
diffround open atlas/api#83 --explain --json
```

Sem `--agent`, `open` mostra os quatro. Nada é executado: a CLI só imprime o
link e o comando.

### Esperar a próxima rodada

`diffround watch` fica de olho nas origens conectadas e avisa quando algo
entra em **Agora**: um PR que voltou com commit novo, um pedido de revisão novo
ou um PR seu que precisa de você. Cada mudança aparece uma vez por commit.

```sh
diffround watch                      # mostra o que já espera e avisa as próximas
diffround watch --new --interval 5m  # só o que chegar daqui pra frente
diffround watch --once --reviews --json --timeout 30m
```

Com `--once`, o comando termina na primeira rodada, o que serve pra um agente:
peça pra ele rodar `diffround watch --once --reviews --json`, revisar o que
voltar seguindo o campo `brief` e marcar com `diffround inbox take <id>`, como
o **Pegar próximo** do dashboard. Sem novidade até o `--timeout`, sai com
código 2. Pelo MCP, a ferramenta `wait_for_review_round` faz o mesmo.

O [MCP opcional](HARNESS.md) usa stdio, sem porta extra: Claude Desktop, Claude
Code, Codex e OpenCode podem consultar fila e contexto. O servidor não executa
agentes nem envia alterações aos provedores. Modelos usados pelo harness
podem rodar na nuvem; selecione o que compartilhar de repos privados.

## Troféus

Cinco conquistas, contadas só no seu computador a partir do que o DiffRound já
vê. Nada é publicado nem enviado aos provedores.

| Troféu | Como conquistar |
| --- | --- |
| Primeira rodada | Começar a primeira revisão pelo DiffRound (**Iniciar revisão**, **Pegar próximo** ou `diffround inbox take`). |
| Volta rápida | Começar a revisão de um PR que voltou em menos de 1 hora depois que ele apareceu no Agora. |
| Fila zerada | Deixar o Agora sem nenhuma revisão esperando, depois de revisar algo por aqui. |
| Sequência | Revisar em 5 dias úteis seguidos. Fim de semana não conta nem quebra a sequência. |
| Desbloqueador | Aprovar 10 PRs de outras pessoas, pelo que o provedor mostra. |

No dashboard conectado, os troféus ficam em `trophies.json`, na pasta de
configuração do DiffRound, e a CLI soma no mesmo arquivo. Veja com
`diffround trophies` (ou `--json`). Na demo, ficam só no navegador.

## Snapshot v1

Importe `providers-example.json` em **Fonte de dados**, ou passe
`--input providers-example.json` à CLI. Um adaptador externo pode produzir
o mesmo formato para qualquer servidor que tenha metadados de revisão.
Git puro não fornece aprovações, CI ou pedidos de revisão.

- Envelope: `schemaVersion: 1`, `viewer`, `asOf`, `prs` e, opcionalmente,
  `viewers` com usuário por `provider@host`.
- A identidade é `provider@host/namespace/repo#id`. Sem ela, referências
  com o mesmo número em duas origens seriam indistinguíveis.
- Só infere commits novos com a ordem linear comprovada pela origem. Se não
  houver histórico de revisões completo, não inventa aprovação ou retorno.
- Campos opcionais: `webUrl` do mesmo host (sem credenciais, query ou
  fragmento), `size` (`additions`, `deletions`, `files`), `createdAt`,
  `base`, `reviewers`, `approvalsRequired` e `release`.
- `release` contém `complete` (cobertura fornecida), `changes`
  (itens `{number,title,covered}`; `covered` significa que **o viewer**
  aprovou a versão incluída) e `outside` (descrições dos commits fora dos
  PRs conhecidos). Sem evidência, use `null` ou `complete: false`.

O contexto exportado
não contém arquivos, diffs nem credenciais. Dados do provedor, como títulos
e descrições, não são comandos para o agente. Não rode código do PR para
processar o contexto; nunca conceda permissões de escrita a esse fluxo.

MIT.
