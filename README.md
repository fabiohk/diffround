# ReviewBaton

Mesa pessoal de revisão para PRs e MRs, com dashboard e CLI que leem o mesmo
snapshot. Escolha o que revisar, acompanhe o que voltou e prepare o contexto
para um agente sem publicar comentários nem alterar o servidor Git.

## Dashboard

Abra `demo.html` no navegador (funciona offline). Para reconstruí-lo a partir
do código: `npm run build`. O demo usa dados fictícios de GitHub e GitLab e
não precisa de credenciais.

- **Agora** mostra o que precisa de você, com retornos primeiro. **Pegar
  próximo** assume a próxima mudança da fila visível; a mudança vai para
  **Acompanhando**. **Devolver à fila** só desfaz essa marca local.
- **Acompanhando** deixa visível o que está com o autor, suas mudanças e
  releases abertas. Cobertura da release e aprovações aparecem no detalhe,
  sem simular publicação ou aprovação no provedor.
- **Fora da fila** guarda mudanças que não pedem ação e itens ocultos, que
  podem ser restaurados. **Contexto pro agente** concentra o modo de revisão,
  o modo de explicação, a instrução, o comando e o JSON.
- **Simular novo commit** faz `atlas/infra #16` voltar na demo. Para testar
  dados próprios, use **Fonte de dados → Abrir snapshot JSON**.
- **Como funciona** mostra a arquitetura também descrita em
  [ARCHITECTURE.md](ARCHITECTURE.md).

A demo persiste ações no navegador, sem sincronização. Snapshots importados
são lidos na memória da aba. A exportação em **Fonte de dados** contém o
snapshot de origem para a CLI, não as ações pessoais do navegador.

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
`npm pack` gera um pacote instalável localmente com o binário `review-baton`.

## Conectar ao provedor sem arquivo

Instale o pacote local com `npm pack` e `npm install -g ./review-baton-0.7.0.tgz`,
ou substitua `review-baton` por `node cli.mjs` no checkout.

```sh
# GitHub: use seu login já configurado no gh.
review-baton inbox now --github dono/repo
review-baton serve --github dono/repo

# Rode com os respectivos tokens disponíveis no ambiente do terminal.
review-baton serve --gitlab grupo/projeto --bitbucket workspace/repo

# Teste público sem token, um provedor por vez.
review-baton serve --github octocat/Hello-World --public --viewer SEU_LOGIN --limit 3
```

O comando `serve` imprime o endereço para abrir o dashboard neste computador.
Na página, **Atualizar conectores** faz a leitura diretamente. Escolha os
repositórios nos argumentos; o app não lista nem lê todos os repositórios da
conta. O JSON continua útil para exportação, importação offline e agentes.

| Origem | Credencial local | O que a fila consegue provar |
| --- | --- | --- |
| GitHub.com | Login no [GitHub CLI](https://docs.github.com/en/github-cli/github-cli/authenticating-with-github-cli) ou `REVIEWBATON_GITHUB_TOKEN` com acesso de leitura aos repositórios escolhidos | Autor, pedido de revisão, histórico de reviews e commits posteriores quando a comparação prova a cadeia. CI não coletado. |
| GitLab.com | `REVIEWBATON_GITLAB_TOKEN` com [`read_api`](https://docs.gitlab.com/security/tokens/access_token_scopes/) | Autor, revisores e CI somente se a API devolver a pipeline do commit atual. Não infere histórico ou retorno. |
| Bitbucket Cloud | `REVIEWBATON_BITBUCKET_EMAIL` + `REVIEWBATON_BITBUCKET_TOKEN` ([token de API Atlassian](https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/): `read:pullrequest:bitbucket` e `read:user:bitbucket`), ou token OAuth de usuário no mesmo campo sem e-mail | Autor e revisores visíveis. Atribuição não prova que o PR ainda não foi revisado. Histórico, CI e retorno não confirmados. |

Para um teste público de GitLab, use seu login em `--viewer`; para
Bitbucket, use o UUID da conta, com ou sem chaves. As variáveis de token
pertencem ao terminal/gerenciador de segredos, nunca à URL, à página, ao
snapshot ou ao repositório. O serviço escuta apenas `127.0.0.1`.
Quando consulta mais de uma origem, uma falha mantém a última fila
em vez de omitir silenciosamente o provedor. A primeira leitura mostra o
erro. O cache de 30 segundos é só em memória.

**A demo hospedada continua fictícia.** O modo conectado está no dashboard
local. Instalação multiusuário no navegador e suporte a GitLab self-managed,
GitHub Enterprise Server e Bitbucket Data Center são trabalhos futuros.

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
