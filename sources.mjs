const srcSlug = /^[a-z][a-z0-9-]*$/;
const srcHost = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?$/i;
const srcProject = /^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+$/i;
const srcId = /^[a-z0-9_-]+$/i;
const srcTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const srcStates = new Set(['APPROVED','CHANGES_REQUESTED','COMMENTED','PENDING','DISMISSED']);
const srcNat = value => Number.isSafeInteger(value) && value >= 0;
const srcText = value => typeof value === 'string' ? value : '';
export const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;
export const identityKey = id => id.provider+'@'+id.host+'/'+id.project+'#'+id.id;
const srcInstance = id => id.provider+'@'+id.host;

export function normalizeSnapshot(raw, source='local-json') {
  if (raw?.schemaVersion !== 1 || !srcText(raw.viewer).trim() || !srcTime(raw.asOf) ||
      !Array.isArray(raw.prs) || raw.prs.length > 10000) throw new Error('Snapshot v1 inválido.');
  const seen = new Set();
  const prs = raw.prs.map((p,i) => {
    const id=p?.identity;
    const invalid = () => new Error('Identidade ou registro inválido na mudança '+(i+1)+'.');
    if (!id || !srcSlug.test(srcText(id.provider)) || !srcHost.test(srcText(id.host)) ||
        !srcProject.test(srcText(id.project)) || !srcId.test(srcText(id.id)) ||
        !Number.isSafeInteger(p.number) || p.number < 1 || !srcText(p.title).trim()) throw invalid();
    const identity={provider:id.provider,host:id.host.toLowerCase(),project:id.project,id:id.id};
    const key=identityKey(identity);
    if (seen.has(key)) throw new Error('Identidade duplicada na mudança '+(i+1)+'.');
    seen.add(key);
    const reviewsComplete=p.capabilities?.reviews === true && p.reviewsComplete === true &&
      Array.isArray(p.reviews) && p.reviews.every(r=>r && srcText(r.by).trim() &&
        ['human','bot'].includes(r.actorType) && srcStates.has(r.state) && srcTime(r.at));
    const reviews=reviewsComplete ? p.reviews.map(r=>({by:r.by,state:r.state,actorType:r.actorType,at:r.at,commit:srcText(r.commit)||null})) : [];
    const chain=p.linearCommits, head=srcText(p.head), instance=srcInstance(identity);
    const linearCommits=p.capabilities?.commitAncestry === true && Array.isArray(chain) &&
      chain.every(c=>srcText(c)) && new Set(chain).size===chain.length && chain.at(-1)===head ? [...chain] : [];
    const viewer=Object.hasOwn(raw.viewers??{},instance) ? srcText(raw.viewers[instance]).trim() : raw.viewer.trim();
    if (!viewer) throw invalid();
    const rawSize=p.size;
    const size=rawSize && ['additions','deletions','files'].every(k=>srcNat(rawSize[k])) ?
      {additions:rawSize.additions,deletions:rawSize.deletions,files:rawSize.files} : null;
    let webUrl=null;
    if(typeof p.webUrl==='string')try {
      const url=new URL(p.webUrl);
      if(['https:','http:'].includes(url.protocol) && url.host===identity.host &&
          !url.username && !url.password && !url.search && !url.hash)webUrl=url.href;
    } catch {}
    const release = p.release && typeof p.release === 'object' && Array.isArray(p.release.changes) &&
      p.release.changes.length <= 250 && p.release.changes.every(c=>srcNat(c?.number) && c.number>0 && srcText(c.title)) ?
      { complete:p.release.complete===true && Array.isArray(p.release.outside) && p.release.outside.length<=100 && p.release.outside.every(c=>!!srcText(c).trim()),
        changes:p.release.changes.map(c=>({number:c.number,title:srcText(c.title).slice(0,250),covered:typeof c.covered==='boolean'?c.covered:null})),
        outside:Array.isArray(p.release.outside)?p.release.outside.slice(0,100).map(srcText).filter(Boolean).map(s=>s.slice(0,180)):[] } : null;
    return {identity, instance, viewer, size, webUrl, release,
      reviewers:Array.isArray(p.reviewers)?p.reviewers.slice(0,100).map(srcText).filter(Boolean):[],
      approvalsRequired:srcNat(p.approvalsRequired)?p.approvalsRequired:null,
      base:srcText(p.base),createdAt:srcTime(p.createdAt)?p.createdAt:'', repo:identity.project, number:p.number, title:p.title,
      stack:srcText(p.stack), author:srcText(p.author), authorLabel:srcText(p.authorLabel).trim().slice(0,160), state:['OPEN','CLOSED','MERGED'].includes(p.state)?p.state:'UNKNOWN',
      draft:typeof p.draft==='boolean'?p.draft:null, readyAt:srcTime(p.readyAt)?p.readyAt:'',
      ci:['passed','pending','failed'].includes(p.ci)?p.ci:'unknown',
      merge:['ready','conflict','changes','approvals'].includes(p.merge)?p.merge:'unknown', head, reviewsComplete, reviews, linearCommits};
  });
  return {viewer:raw.viewer.trim(),asOf:raw.asOf,source,prs};
}
export const demoRaw = data => ({...data,schemaVersion:1,prs:data.prs.map(p=>({
  ...p,identity:p.identity??{provider:'github',host:'github.example.invalid',project:p.repo,id:String(p.number)},
  capabilities:{reviews:true,commitAncestry:true}
}))});
export const demoSnapshot = data => normalizeSnapshot(demoRaw(data),'fictional-offline-demo');
