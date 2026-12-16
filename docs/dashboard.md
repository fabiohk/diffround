# Dashboard

[← Voltar ao README](../README.md)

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
  agente (veja [Abrir no agente](agentes.md#abrir-no-agente)).
- **Simular novo commit** faz `atlas/infra #16` voltar na demo. Para testar
  dados próprios, use **Fonte de dados → Abrir snapshot JSON**.
- **Conexões** faz o login no GitHub, GitLab e Bitbucket com um token de
  leitura e escolhe os repositórios (veja
  [Conexões](conexoes.md)). Na demo, o login
  é de mentira e nada é enviado.
- **Troféus** mostra suas conquistas, contadas só no seu computador (veja
  [Troféus](#troféus)). A arquitetura está em [ARCHITECTURE.md](../ARCHITECTURE.md).

A demo persiste ações no navegador, separadas da fila conectada. Snapshots importados
são lidos na memória da aba. A exportação em **Fonte de dados** contém o
snapshot de origem para a CLI, não as marcações pessoais.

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
