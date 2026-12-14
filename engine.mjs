export const lanes = {
  first: 'Sem primeira revisão',
  again: 'Voltou pra mim',
  author: 'Esperando o autor',
  other: 'Fora da fila'
};

const submitted = new Set(['APPROVED', 'COMMENTED', 'CHANGES_REQUESTED', 'DISMISSED']);
const actor = x => String(x ?? '').trim().toLowerCase();
const stamp = x => Number.isFinite(Date.parse(x)) ? Date.parse(x) : 0;
// Providers rarely report when a PR left draft; creation time is the honest fallback.
export const readySince = pr => stamp(pr.readyAt) || stamp(pr.createdAt);

const humanReviews = pr => (pr.reviews ?? []).filter(r => r.actorType === 'human' && actor(r.by) &&
  actor(r.by) !== actor(pr.author) && submitted.has(r.state));
export const latestReview = (pr,viewer) => {
  const latest=humanReviews(pr).filter(r=>actor(r.by)===actor(viewer)).sort((a,b)=>stamp(b.at)-stamp(a.at))[0];
  return latest?.state==='DISMISSED'?undefined:latest;
};

export function classify(pr, viewer) {
  const result = (lane, reason) => ({...pr, lane, reason});
  if (pr.draft == null || !actor(pr.author)) return result('other', 'Autoria ou estado de rascunho não confirmado.');
  if (pr.draft) return result('other', 'Rascunho: ainda não foi enviado para revisão.');
  if (pr.state !== 'OPEN') return result('other', 'O PR não está aberto.');
  if (actor(pr.author) === actor(viewer)) return result('other', 'Você é a pessoa autora.');
  if (pr.reviewsComplete !== true) return result('other', 'Histórico de revisões incompleto.');
  const human = humanReviews(pr);
  const last = latestReview(pr,viewer);
  if (last) {
    // Every provider lists a pending request; asking again after your review puts the change back on you.
    if ((pr.reviewers ?? []).some(name => actor(name) === actor(viewer))) return result('again', 'Pediram sua revisão de novo.');
    const chain = pr.linearCommits ?? [];
    const reviewIndex = chain.indexOf(last.commit);
    const headIndex = chain.indexOf(pr.head);
    if (!last.commit || !pr.head || last.commit !== pr.head && (reviewIndex < 0 || headIndex <= reviewIndex)) {
      return result('other', 'Não foi possível confirmar o que mudou desde sua revisão.');
    }
    if (last.commit !== pr.head) return result('again', 'Há commits novos desde a sua última revisão.');
    if (last.state === 'CHANGES_REQUESTED') return result('author', 'Você pediu mudanças e não há commits novos.');
    return result('other', 'Você já revisou o commit atual.');
  }
  if (!human.length) return result('first', 'Ainda não houve revisão humana nesta mudança.');
  return result('other', 'Já houve revisão humana de outra pessoa.');
}

export function getQueue(data, {repo='', stack='', lane='', query='', origin=''}={}) {
  if (!actor(data.viewer)) throw new Error('A pessoa revisora precisa ser definida.');
  const needle = query.trim().toLowerCase();
  return data.prs.map(pr => classify(pr, pr.viewer ?? data.viewer)).filter(pr =>
    (!origin || pr.instance === origin) && (!repo || pr.repo === repo) && (!stack || pr.stack === stack) &&
    (!lane || pr.lane === lane) &&
    (!needle || `${pr.repo} #${pr.number} ${pr.title} ${pr.stack} ${pr.author} ${pr.authorLabel??''}`.toLowerCase().includes(needle))
  ).sort((a,b) => (readySince(a) || Infinity) - (readySince(b) || Infinity) || a.repo.localeCompare(b.repo) || a.number - b.number || (a.instance ?? '').localeCompare(b.instance ?? ''));
}
