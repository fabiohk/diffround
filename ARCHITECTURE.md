# Arquitetura do DiffRound

O local conectado não exige importação. Uma mesma CLI abre o dashboard local
ou imprime a fila no terminal. Apenas o processo Node toca nas credenciais.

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

- **Adaptador**: `id`, `projects`, `read()`. A escolha do provedor e dos
  repositórios é validada no comando connect, não por um proxy aberto no
  navegador. Só usa leitura e hosts oficiais específicos.
- **Contrato**: dados v1 passam por `sources.mjs`, com identidade
  `provider@host/namespace/repo#id`, pessoa revisora por origem e capacidade
  explícita. JSON é um detalhe do contrato, não uma etapa de onboarding.
- **Motor**: `engine.mjs` e `workspace.mjs` separam o próximo PR de itens
  em acompanhamento. Ancestralidade desconhecida não é “commit novo”.
  Uma atribuição explícita pode aparecer na fila com histórico incompleto,
  sem afirmar que é a primeira revisão.
- **Serviço local**: `dashboard.mjs` vincula a porta a `127.0.0.1`,
  aplica checagem de origem e usa cache transitório de 30 segundos.
  Um token colado em **Conexões**, ou recebido pelo **Entrar com GitHub**
  (device flow, só com o client ID público), é testado no provedor e gravado em
  `credentials.json` no perfil (0600, pasta 0700); ele nunca volta para o
  navegador nem vai para logs, e um token no terminal tem prioridade.
  O conteúdo dos PRs não é gravado. Uma origem com erro não some
  silenciosamente: a UI mantém a leitura anterior com aviso.
- **Dashboard e CLI**: as marcações da fila conectada são locais, compartilhadas
  com a CLI e separadas por origem, identidade e PR. Não são alterações no Git.
  Instruções de revisão/entendimento são configuráveis no perfil local.
- **Harness**: CLI direta ou MCP via stdio, ambos somente leitura no provedor;
  contexto sem diff, arquivos ou credenciais, sem execução automática.
- **Demo no site**: interface estática e dados fictícios; nenhum token ou
  conector real é configurado pelo site.

## Arquitetura / roadmap cloud

Hoje o DiffRound roda inteiro no seu computador e funciona sem servidor
nosso. Uma versão cloud pode vir depois, e o código já separa as partes que
mudariam:

- **A página só fala com uma API.** O navegador chama rotas `/api/*` do
  processo local e nunca lê arquivos nem recebe tokens. Uma versão cloud
  serviria as mesmas rotas, com login de usuário na frente.
- **Tokens atrás de uma interface.** `setup.mjs` recebe um
  `credentialStore` com `read()` e `save(provedor, valor|null)`. Hoje é
  `localCredentialStore` (`credentials.json`, 0600). Na cloud seria um
  armazenamento no servidor, cifrado e separado por usuário.
- **Login nos provedores atrás de funções pequenas.** `whoAmI` testa um
  token e `connectors/github-device.mjs` faz o device flow do GitHub, que
  precisa só do client ID público. Na cloud, o mesmo app OAuth usaria o
  fluxo web com redirect, e o client secret ficaria só no servidor.
- **Conectores não sabem de onde vem o token.** Eles leem o ambiente que o
  setup monta, então mudar a origem do token não mexe neles.

O que ainda falta para a cloud, e não existe agora de propósito: contas de
usuário, um banco para conexões e marcas da fila, webhooks no lugar de
consultas periódicas, e hospedagem. A demo estática não realiza consultas
reais e não precisa de cadastro.
