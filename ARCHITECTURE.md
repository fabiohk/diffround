# Arquitetura do ReviewBaton

**Em funcionamento hoje:** dashboard estático e CLI Node com a mesma fila,
alimentada pela demo ou por um arquivo JSON. Não existe serviço de análise,
banco, conta do produto, sync, token de provedor ou chamada a modelos de IA.
O login da demo hospedada só controla quem pode abrir o site; não faz parte do motor.

```mermaid
flowchart TD
    F["Demo fictícia ou snapshot JSON v1"]
    F --> N["Normalização: identidade, reviews, CI e commits"]
    N --> Q["Motor de fila: o que pede atenção e por quê"]
    Q --> D["Dashboard no navegador"]
    Q --> C["CLI no terminal"]
    D --> X["Instrução e contexto JSON"]
    C --> X
    D -. "Só neste navegador" .-> L["Progresso local da demo"]
    E["Adaptador GitHub, GitLab ou Bitbucket: futuro"] -.-> F
```

| Peça | Responsabilidade |
| --- | --- |
| `sources.mjs` | Valida snapshot v1 e normaliza identidades como `provider@host/namespace/repo#id`. Mesmos números de PR em duas origens não colidem. |
| `engine.mjs` | Classifica a evidência da origem. Confirma retorno só quando a revisão anterior e a cadeia até o novo commit são conhecidas. |
| `workspace.mjs` | Aplica prioridade, filtros e as três visões. Combina dados da origem com decisões locais sem confundir os dois. |
| `app.js`, `template.html`, `style.css` | Interface no navegador. `build.mjs` produz `demo.html` sem dependências externas. Abrir o HTML offline usa o mesmo código da demo publicada. |
| `cli.mjs` | Outra entrada para o mesmo motor. `review-baton inbox now\|watch\|archive\|next` usa as mesmas regras e não lê o armazenamento do navegador. |
| `context.mjs` | Monta JSON de contexto com a origem, o motivo da fila e os commits após a revisão, quando confirmados. Não inclui diff, arquivos ou credenciais. |

### Exemplo: um PR voltou

No snapshot fictício, o commit do PR `atlas/infra #16` é o mesmo da última
revisão em que você pediu mudanças. Ele aparece em **Acompanhando → Na vez
do autor**. **Simular novo commit** troca o snapshot por outro em que o
commit revisado é ancestral do atual. O motor passa a mostrar o PR em
**Agora → Voltaram pra você**. O botão **Pegar próximo** marca o primeiro
item da fila como assumido só na sua sessão local; a CLI recomenda o mesmo
item em `inbox next` quando recebe o mesmo snapshot, mas não pega nem altera
o PR. O progresso local não viaja na exportação. Na demo ele persiste
no mesmo navegador; em snapshot importado, só na aba.

### O que vale construir depois

1. **Um adaptador de leitura**, inicialmente GitHub, que produza o mesmo
   JSON em vez de criar outra fila. Provar com PR real publicamente acessível
   ou em repositório autorizado; preservar estado desconhecido quando a
   API não provar o histórico.
2. Repetir o contrato com GitLab e Bitbucket. Não assumir que aprovação, CI e
   ancestralidade têm a mesma representação em todos os provedores.
3. Só adicionar sincronização, autenticação do produto ou um backend se
   testes com uso real mostrarem que abrir snapshot local não basta. Nunca
   copiar credenciais para o dashboard, o contexto ou o snapshot.

A CLI e o dashboard **preparam** um handoff. A pessoa decide se entrega os
dados a um agente, em que ambiente e com quais permissões. Nenhuma ação
remota está implementada.
