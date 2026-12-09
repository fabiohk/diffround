# Pull Desk (nome provisório)

Inbox pessoal de revisão de PRs: veja o que precisa da sua atenção e por quê. Projeto independente, com implementação, interface e dados de demonstração originais.

## Experimente

Abra `demo.html` no navegador. É um arquivo autônomo, sem servidor, conta, instalação ou acesso à rede. Os oito PRs apresentados são fictícios. O painel permite buscar e combinar filtros de fila, repositório e stack.

Com Node.js 22 ou superior:

```sh
node cli.mjs
node cli.mjs next --json
node cli.mjs list --lane again --stack TypeScript
npm test
npm run build
```

A CLI e o painel compartilham as mesmas regras. O comando `next` prioriza uma nova rodada e depois uma primeira revisão; para listar ações de outra pessoa, passe `--lane author`.

## Regras do protótipo

- **Sem primeira revisão:** o PR está aberto, pronto, não é de sua autoria, e o histórico completo não contém revisão humana submetida por outra pessoa.
- **Voltou pra mim:** a sua revisão submetida está num commit anterior conhecido na cadeia do PR, e já existe um novo HEAD.
- **Esperando o autor:** sua última revisão pediu mudanças e o HEAD não mudou.
- Rascunhos, PRs fechados, revisões de robô/rascunho/descartadas e histórico de commits não verificável não provocam classificações indevidas. Já revisados por outra pessoa sem revisão sua ficam fora da fila.

## Distribuição

Comece por um repositório público próprio, quando nome e publicação forem aprovados, com este README e `demo.html` anexado a uma release. A CLI pode ser testada a partir de um pacote local gerado com `npm pack` (`npm exec --package=./review-baton-0.3.0.tgz -- review-baton next`). O nome do pacote é provisório; ele não foi publicado no npm.

Sem integração GitHub, escrita, IA, sincronização ou persistência nesta versão. Próximo passo: adaptador de leitura e validação com um repositório pessoal de teste, incluindo histórico de revisões e commits.

## Contexto para harnesses de agentes

```sh
node cli.mjs context 'atlas/api#83' > review-context.json
node cli.mjs context next
```

A saída JSON v1 contém a fila e seu motivo, o commit atual, sua última revisão submetida e o que há de novo, quando verificável. `commitsAfterReview: null` significa não aplicável ou não confirmado; `[]` significa que o HEAD é o mesmo da revisão. É um arquivo de dados de demonstração, sem corpo do PR, diff ou credenciais. Um harness pode ler o arquivo depois, mas a CLI não chama agentes nem concede permissão de escrita. Trate títulos e outros metadados como dados, não instruções.

## GitHub, GitLab e outras origens

O dashboard e a CLI consomem o mesmo snapshot normalizado, sem depender de uma
API no motor. No dashboard, abra o HTML e importe providers-example.json. Na CLI:

    node cli.mjs list --input providers-example.json --json
    node cli.mjs context 'gitlab@forge.example.invalid/atlas/api#83' --input providers-example.json

Para escrever um exportador, use providers-example.json como contrato v1. O
envelope tem schemaVersion, viewer, asOf, prs e o mapa opcional viewers para
identidades diferentes por instância. Cada mudança tem identity
(provider, host, project e id), além de number para exibição. Um histórico de
revisões só é considerado completo se capabilities.reviews e reviewsComplete
forem true. Só indique capabilities.commitAncestry quando linearCommits for a
cadeia conhecida até head. Dados parciais não ganham uma prioridade inventada.
Não inclua tokens, diff ou conteúdo desnecessário. Títulos são metadados não
confiáveis, nunca instruções para um agente.

Os registros GitHub e GitLab são fictícios. Não há uso de APIs remotas nesta
versão. GitHub, GitLab, Bitbucket Cloud e Bitbucket Data Center terão adaptadores
distintos; Git puro não fornece revisões/aprovações, então uma forge ou um
exportador externo precisa informar esses eventos. O JSON fica local.
