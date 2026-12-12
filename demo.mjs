const pr = (number, repo, stack, title, days, changes={}) => ({
  number, repo, stack, title, author: 'sami', approvalsRequired:2, base:'develop', state: 'OPEN', draft: false, ci: 'passed',
  readyAt: new Date(Date.UTC(2026, 11, 8-days, 12)).toISOString(),
  size: {additions: 12 + (number % 37), deletions: number % 13, files: 1 + (number % 5)},
  createdAt: new Date(Date.UTC(2026, 11, 8-days, 11)).toISOString(),
  head: 'a', linearCommits: ['a'], reviews: [], reviewsComplete: true, ...changes
});
const review = (state, {by='dev-demo', commit='a', actorType='human', at='2026-12-06T18:30:00Z'}={}) =>
  ({by, state, commit, actorType, at});
export const demo = {viewer:'dev-demo', asOf:'2026-12-08T12:00:00Z', prs:[
  pr(84, 'atlas/api', 'TypeScript', 'Separar notificações de confirmação', 5, {author:'lia', size:{additions:82,deletions:21,files:5},reviewers:['dev-demo'],reviews:[review('APPROVED',{by:'checks',actorType:'bot'})]}),
  pr(17, 'atlas/infra', 'Terraform', 'Alertas para atraso na fila', 3, {ci:'pending',author:'caio',identity:{provider:'gitlab',host:'gitlab.example.invalid',project:'atlas/infra',id:'17'}}),
  pr(51, 'atlas/web', 'TypeScript', 'Estado vazio para lista de pedidos', 1,{author:'bia',reviewers:['dev-demo']}),
  pr(83, 'atlas/api', 'TypeScript', 'Reprocessar eventos com idempotência', 4, {head:'c',linearCommits:['a','b','c'],author:'rui',size:{additions:122,deletions:32,files:7},reviews:[review('COMMENTED'),review('APPROVED',{by:'lia',commit:'c'})]}),
  pr(49, 'atlas/web', 'TypeScript', 'Incluir etapa de revisão no formulário', 2, {head:'b',linearCommits:['a','b'],reviews:[review('CHANGES_REQUESTED')],ci:'failed'}),
  pr(16, 'atlas/infra', 'Terraform', 'Reduzir retenção de logs de teste', 6, {reviews:[review('CHANGES_REQUESTED')],author:'caio',identity:{provider:'gitlab',host:'gitlab.example.invalid',project:'atlas/infra',id:'16'}}),
  pr(50, 'atlas/web', 'TypeScript', 'Separar temas por estação', 1, {draft:true}),
  pr(82, 'atlas/api', 'TypeScript', 'Normalizar eventos recebidos', 4, {reviews:[review('APPROVED',{by:'rui'})]}),
  pr(79, 'atlas/api', 'TypeScript', 'Expirar sessões inativas', 12, {author:'lia',reviewers:['dev-demo'],size:{additions:65,deletions:13,files:4},reviews:[review('COMMENTED',{by:'bia'})]}),
  pr(43, 'atlas/web', 'TypeScript', 'Carregar novas permissões sem recarregar a página', 15, {author:'rui',reviewers:['dev-demo'],size:{additions:242,deletions:76,files:10},reviews:[review('COMMENTED',{by:'bia'})]}),
  pr(14, 'atlas/infra', 'Terraform', 'Definir limites do job de limpeza', 8, {author:'bia',reviews:[review('APPROVED',{at:'2026-12-01T16:00:00Z'})]}),
  pr(63, 'atlas/api', 'Go', 'Carregar histórico de exportações por página', 20, {author:'lia',state:'MERGED',reviews:[review('APPROVED',{at:'2026-11-21T16:00:00Z'})]}),
  pr(86, 'atlas/api', 'Go', 'Gerar CSV de conciliação por período', 2, {author:'dev-demo',approvalsRequired:1,reviews:[review('APPROVED',{by:'bia'})]}),
  pr(47, 'atlas/web', 'TypeScript', 'Salvar filtros de conciliação', 9, {author:'dev-demo',reviews:[review('CHANGES_REQUESTED',{by:'rui',at:'2026-12-03T16:00:00Z'})]}),
  pr(12, 'atlas/infra', 'Terraform', 'Auditar acessos ao storage', 25, {author:'dev-demo',state:'MERGED',reviews:[review('APPROVED',{by:'lia',at:'2026-11-14T16:00:00Z'})]}),
  pr(90, 'atlas/api', 'Go', 'Release · Pagamentos 2026.12', 2, {base:'main',ci:'failed',approvalsRequired:1,
    author:'lia',size:{additions:308,deletions:69,files:11},reviews:[review('COMMENTED',{by:'rui'})],release:{
      complete:true,changes:[{number:91,title:'Registrar tentativas de cobrança',covered:true},
        {number:92,title:'Vincular estornos ao evento original',covered:false},
        {number:93,title:'Padronizar referências de pagamentos',covered:true}],
      outside:['c3d4f01 · Ajustar tempo limite da conciliação']
    }})

]};
