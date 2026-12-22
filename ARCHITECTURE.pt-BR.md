# Arquitetura do DiffRound

[English](ARCHITECTURE.md) · Português (Brasil)

O local conectado não exige importação. Uma mesma CLI abre o dashboard local
ou imprime a fila no terminal. O processo Rust gerencia as credenciais locais.

```mermaid
flowchart TD
    GH["GitHub.com"] --> Adapter
    GL["GitLab.com"] --> Adapter
    BB["Bitbucket Cloud"] --> Adapter
    Adapter["Adaptadores locais: somente leitura"] --> Contract["Modelo comum de PR/MR"]
    File["Demo / arquivo opcional"] --> Contract
    Contract --> Engine["Motor: quem precisa agir e por quê"]
    Engine --> CLI["CLI"]
    Engine --> Dashboard["Dashboard local"]
    Engine --> MCP["MCP opcional (stdio)"]
    State["Perfil no disco: repos, tokens salvos, marcas e prompts"] --- Engine
    CLI --> Handoff["Instrução / JSON de contexto"]
    Dashboard --> Handoff
```

- **Adaptador** em `crates/cli/src/providers/`. A escolha do provedor e dos
  repositórios é validada no comando connect, não por um proxy aberto no
  navegador. Só usa leitura e hosts oficiais específicos.
- **Contrato**: dados v1 passam por `crates/core/src/snapshot.rs`, com identidade
  `provider@host/namespace/repo#id`, pessoa revisora por origem e capacidade
  explícita. JSON é um detalhe do contrato, não uma etapa de onboarding.
- **Motor**: `crates/core/src/lib.rs` e `workspace.rs` separam o próximo PR de itens
  em acompanhamento. Ancestralidade desconhecida não é “commit novo”.
  Uma atribuição explícita pode aparecer na fila com histórico incompleto,
  sem afirmar que é a primeira revisão.
- **Serviço local**: `crates/cli/src/server.rs` vincula a porta a `127.0.0.1`,
  verifica host e origem e mantém a leitura em memória até a próxima atualização.
  Um token colado em **Conexões**, ou recebido pelo **Entrar com GitHub**
  (device flow, só com o client ID público), é testado no provedor e gravado em
  `credentials.json` no perfil (0600, pasta 0700); ele nunca volta para o
  navegador nem vai para logs, e um token no terminal tem prioridade.
  Os PRs ficam em memória. As abas compartilham uma atualização e o servidor
  libera o bloqueio da sessão enquanto aguarda os provedores. Se parte deles
  falhar, a fila mostra os resultados disponíveis com um aviso. Se todos
  falharem, a fila anterior permanece. No modo offline, o dashboard executa
  o WASM em um Web Worker.
- **Dashboard e CLI**: as marcações da fila conectada são locais, compartilhadas
  com a CLI e separadas por origem, identidade e PR. Não são alterações no Git.
  Instruções de revisão/entendimento são configuráveis no perfil local.
- **Harness**: CLI direta ou MCP via stdio, ambos somente leitura no provedor;
  contexto sem diff, arquivos ou credenciais, sem execução automática.
- **Demo no site**: interface estática e dados fictícios; nenhum token ou
  conector real é configurado pelo site.

## Acompanhe um PR pelo código

Comece com `diffround inbox now --demo`. Para entender por que um PR aparece
nessa fila, siga estas decisões na ordem.

1. A [validação do snapshot](crates/core/src/snapshot.rs) transforma os dados
   do provedor em um `Snapshot`. Comece em `normalize` para ver quais dados
   o motor aceita.
   O [modelo de domínio](crates/core/src/model.rs) define os dados depois da
   validação. Um resultado de CI desconhecido vira `CiStatus::Unknown`.
   Um estado de revisão desconhecido torna o histórico incompleto. Assim,
   a fila evita confundir falta de dados com ausência de revisões.
2. A [classificação](crates/core/src/lib.rs) decide se o PR precisa da primeira
   revisão ou de outra rodada. Leia `Change::classify` antes das funções que
   comparam commits e verificam o histórico de revisões.
3. As [linhas da fila](crates/core/src/workspace.rs) combinam essa decisão com as
   ações do autor e as marcas locais. Veja `section_and_group` se o PR aparecer
   no grupo errado.
4. A [saída da CLI](crates/cli/src/output.rs) mostra a fila no terminal.
   O dashboard recebe as linhas do [servidor local](crates/cli/src/server.rs)
   ou do [motor offline](crates/browser/src/lib.rs). Os [filtros](apps/dashboard/src/queue.ts)
   e a [lista agrupada](apps/dashboard/src/QueueGroups.svelte) controlam a exibição.

## Distribuição

A feature `dashboard` inclui o servidor Axum e os arquivos compilados
pelo Vite. O build lê `apps/dashboard/dist`. Sem essa feature, os comandos
de terminal funcionam sem o frontend. O servidor só inicia com `serve` ou
`start`. A CLI e o servidor carregam as origens em processos independentes e
compartilham o perfil local. Para ver uma marca feita pela CLI, atualize a fila.

O Svelte usa `/api/rows` na versão nativa. A página estática inclui o mesmo
núcleo Rust compilado para WebAssembly pelo crate `diffround-browser`.
O navegador processa os dados fictícios e os snapshots importados localmente.
O build da CLI remove o módulo WebAssembly da página embutida, pois o
servidor local já executa o núcleo Rust.
