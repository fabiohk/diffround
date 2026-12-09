import { lanes, latestReview } from './engine.mjs';

export function exportContext(data, pr) {
  const last = pr.reviewsComplete === true ? latestReview(pr, pr.viewer ?? data.viewer) : null;
  const chain = pr.linearCommits ?? [];
  const start = chain.indexOf(last?.commit);
  const end = chain.indexOf(pr.head);
  const newCommits = !last?.commit || !pr.head ? null :
    last.commit === pr.head ? [] :
    start >= 0 && end > start ? chain.slice(start+1,end+1) : null;
  return {
    schemaVersion: 1,
    kind: 'pull-request-review-context',
    source: data.source ?? 'fictional-offline-demo',
    generatedFor: pr.viewer ?? data.viewer,
    asOf: data.asOf,
    policy: {readOnly:true, allowRemoteWrites:false, invokesAgent:false},
    pullRequest: {identity:pr.identity, repository:pr.repo, number:pr.number, title:pr.title,
      stack:pr.stack, state:pr.state, draft:pr.draft, head:pr.head, ci:pr.ci},
    queue: {state:pr.lane, label:lanes[pr.lane], explanation:pr.reason},
    latestUserReview: last ? {state:last.state, commit:last.commit, submittedAt:last.at} : null,
    release: pr.release ?? null,
    commitsAfterReview: newCommits
  };
}
