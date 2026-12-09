const pr = (number, repo, stack, title, days, changes={}) => ({
  number, repo, stack, title, author: 'sami', state: 'OPEN', draft: false, ci: 'passed',
  readyAt: new Date(Date.UTC(2026, 11, 8-days, 12)).toISOString(),
  head: 'a', linearCommits: ['a'], reviews: [], reviewsComplete: true, ...changes
});
const review = (state, {by='dev-demo', commit='a', actorType='human'}={}) =>
  ({by, state, commit, actorType, at:'2026-12-06T18:30:00Z'});
export const demo = {viewer:'dev-demo', asOf:'2026-12-08T12:00:00Z', prs:[
  pr(84, 'atlas/api', 'TypeScript', 'Separar notificações de confirmação', 5, {reviews:[review('APPROVED',{by:'checks',actorType:'bot'})]}),
  pr(17, 'atlas/infra', 'Terraform', 'Alertas para atraso na fila', 3, {ci:'pending'}),
  pr(51, 'atlas/web', 'TypeScript', 'Estado vazio para lista de pedidos', 1),
  pr(83, 'atlas/api', 'TypeScript', 'Reprocessar eventos com idempotência', 4, {head:'c',linearCommits:['a','b','c'],reviews:[review('COMMENTED')]}),
  pr(49, 'atlas/web', 'TypeScript', 'Incluir etapa de revisão no formulário', 2, {head:'b',linearCommits:['a','b'],reviews:[review('CHANGES_REQUESTED')],ci:'failed'}),
  pr(16, 'atlas/infra', 'Terraform', 'Reduzir retenção de logs de teste', 6, {reviews:[review('CHANGES_REQUESTED')]}),
  pr(50, 'atlas/web', 'TypeScript', 'Separar temas por estação', 1, {draft:true}),
  pr(82, 'atlas/api', 'TypeScript', 'Normalizar eventos recebidos', 4, {reviews:[review('APPROVED',{by:'rui'})]})
]};
