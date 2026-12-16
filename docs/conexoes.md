# Conectar uma vez, usar na CLI e no dashboard

[← Voltar ao README](../README.md)

Instale como em [Comece em 2 minutos](../README.md#comece-em-2-minutos). Dentro do
checkout, você também pode trocar `diffround` por `node cli.mjs`.

## Pelo dashboard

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

### Entrar com GitHub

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

## Pelo terminal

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
