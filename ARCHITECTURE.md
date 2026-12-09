# Arquitetura do ReviewBaton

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
    CLI --> Handoff["Instrução / JSON de contexto"]
    Dashboard --> Handoff
```

- **Adaptador**: `id`, `projects`, `read()`. A escolha do provedor e dos
  repositórios acontece no comando de início, não por um proxy aberto no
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
  Não grava credenciais nem o conteúdo dos PRs. Uma origem com erro não some
  silenciosamente: a UI mantém a leitura anterior com aviso.
- **Dashboard e CLI**: o progresso da fila conectada fica na aba, não no
  servidor Git e nem sincronizado com a CLI. Ações de origem não são implementadas.
  O contexto para um agente é texto ou JSON sem diff, arquivos ou credenciais.
- **Demo no site**: interface estática e dados fictícios; nenhum token ou
  conector real é configurado pelo site.

## O que muda quando for hospedado?

A próxima entrega é instalar um **GitHub App** de leitura por repositório, com
token temporário no servidor e consentimento de cada usuário, em vez de
receber tokens pessoais no navegador. A interface deve abrir direto na fila.
Podemos plugar OAuth do GitLab e do Bitbucket no mesmo contrato sem replicar
o motor. Repositórios de empresas continuam sujeitos a aprovação dos
administradores. Nem as contas conectadas ao ChatGPT nem as credenciais do
desenvolvedor são um substituto para a autorização do usuário no produto.
