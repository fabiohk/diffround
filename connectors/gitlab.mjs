import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setting, settingName } from '../settings.mjs';
import { retryHint } from './rate-limit.mjs';
import { latestReview } from '../engine.mjs';
import { chainFromParents, headAt, outstanding, withdrawn } from './history.mjs';
const host='gitlab.com';
const endpoint='https://'+host+'/api/v4';
const principal=value=>typeof value==='string' && /^[a-z0-9_][a-z0-9_.-]{0,254}$/i.test(value);
const validSha=value=>typeof value==='string' && /^[a-f\d]{40}$/i.test(value);
const stamp=value=>typeof value==='string' && Number.isFinite(Date.parse(value));
const positive=value=>Number.isSafeInteger(value)&&value>0;
// GitLab's user objects do not say who is a bot; project and group tokens and service accounts follow these names.
const botName=value=>/(?:^|[_.-])bot(?:$|[_.-]|\d)|bot$|^gitlabduo$/i.test(value);
const pathPart=value=>typeof value==='string' && /^[a-z0-9_][a-z0-9_.-]{0,254}$/i.test(value);

export class GitlabSourceError extends Error {
  constructor(kind,message){super(message);this.name='GitlabSourceError';this.kind=kind;}
}
export function gitlabRepositoryList(repos){
  if(!Array.isArray(repos)||!repos.length||repos.length>5)throw new Error('Informe de 1 a 5 projetos com --gitlab grupo/projeto.');
  const canonical=repos.map(repo=>{
    const segments=typeof repo==='string'&&repo.length<=800?repo.split('/'):[];
    if(segments.length<2||segments.length>22||!segments.every(pathPart))throw new Error('Use o caminho do projeto no GitLab.com, sem URL ou parâmetros.');
    return repo.toLowerCase();
  });
  return [...new Set(canonical)];
}
const launch=promisify(execFile);
// glab keeps its login in the system keyring or its config file. An OAuth login (glab auth login --web) expires after
// about two hours and glab renews it when it makes a call, so one call comes first; a personal token is read as is.
export async function glabToken(run=launch){
  const glab=(...args)=>run('glab',args,{timeout:10000,maxBuffer:65536}).then(r=>String(r.stdout??'').trim());
  const oauth=await glab('config','get','is_oauth2','--host',host).catch(()=>'');
  if(oauth==='true')await glab('api','user','--hostname',host).catch(()=>'');
  const token=await glab('config','get','token','--host',host);
  return token&&token.length<=4096&&!/\s/.test(token)?token:'';
}
export async function gitlabCredential({publicOnly=false,viewer='',env=process.env,run=launch}={}){
  if(publicOnly){
    if(!principal(viewer))throw new Error('No modo --public, informe --viewer com seu login GitLab.');
    return {token:'',publicViewer:viewer};
  }
  if(viewer)throw new Error('--viewer só é usado com --public. Com credencial, a identidade vem do GitLab.');
  const token=setting('GITLAB_TOKEN',env)?.trim();
  if(token)return {token,publicViewer:''};
  const fromGlab=await glabToken(run).catch(()=>'');
  if(fromGlab)return {token:fromGlab,publicViewer:'',renew:()=>glabToken(run)};
  throw new GitlabSourceError('auth','Não encontrei login do GitLab. Use glab auth login ou configure '+settingName('GITLAB_TOKEN',env)+' no terminal com a permissão read_api.');
}
function ciState(head,pipeline){
  // A pipeline from another head is not evidence of the current CI result.
  if(!head||pipeline?.sha?.toLowerCase?.()!==head)return 'unknown';
  if(pipeline.status==='success')return 'passed';
  if(pipeline.status==='failed')return 'failed';
  if(['created','waiting_for_resource','preparing','pending','running','scheduled'].includes(pipeline.status))return 'pending';
  return 'unknown';
}
const mergeStates={mergeable:'ready',conflict:'conflict',need_rebase:'conflict',requested_changes:'changes',not_approved:'approvals'};
// GitLab reports why a merge request cannot merge; anything else stays unknown.
export function gitlabMergeState(row){
  if(row?.has_conflicts===true)return 'conflict';
  return Object.hasOwn(mergeStates,row?.detailed_merge_status??'')?mergeStates[row.detailed_merge_status]:'unknown';
}
function rowFromMergeRequest(row,repo,history){
  if(!row||!positive(row.iid)||typeof row.title!=='string'||!row.title.trim()||row.state!=='opened')return null;
  const head=validSha(row.sha)?row.sha.toLowerCase():'';
  const draft=typeof row.draft==='boolean'?row.draft:typeof row.work_in_progress==='boolean'?row.work_in_progress:null;
  return {identity:{provider:'gitlab',host,project:repo,id:String(row.iid)},number:row.iid,
    title:row.title.slice(0,400),author:principal(row.author?.username)?row.author.username:'',
    reviewers:Array.isArray(row.reviewers)?[...new Set(row.reviewers.map(r=>r?.username).filter(principal))]:[],
    state:'OPEN',draft,head,
    createdAt:stamp(row.created_at)?row.created_at:'',readyAt:'',
    base:typeof row.target_branch==='string'?row.target_branch.slice(0,200):'',
    webUrl:'https://'+host+'/'+repo+'/-/merge_requests/'+row.iid,
    ci:ciState(head,row.head_pipeline),merge:gitlabMergeState(row),reviews:[],linearCommits:[],
    reviewsComplete:false,capabilities:{reviews:history,commitAncestry:history}};
}
const approvalNote=body=>body==='approved this merge request'?'APPROVED':
  body==='unapproved this merge request'?'UNAPPROVED':/^requested changes\b/.test(body)?'CHANGES_REQUESTED':null;
// Turns MR notes into reviews. Comments count as reviews, as on GitHub; approvals and change requests come from system notes.
export function gitlabReviews(notes,versions){
  const reviews=[],unapproved=[];
  for(const note of notes){
    const by=note?.author?.username;
    if(!principal(by)||!stamp(note.created_at)||typeof note.body!=='string')continue;
    const actorType=botName(by)?'bot':'human';
    if(note.system===true){
      const kind=approvalNote(note.body.trim());
      if(kind==='UNAPPROVED')unapproved.push({by:by.toLowerCase(),at:note.created_at});
      else if(kind)reviews.push({by,actorType,state:kind,at:note.created_at,commit:headAt(versions,note.created_at)});
      continue;
    }
    const diffHead=note.type==='DiffNote'&&validSha(note.position?.head_sha)?note.position.head_sha.toLowerCase():null;
    reviews.push({by,actorType,state:'COMMENTED',at:note.created_at,commit:diffHead??headAt(versions,note.created_at)});
  }
  return withdrawn(reviews,r=>!unapproved.some(u=>u.by===r.by.toLowerCase()&&Date.parse(u.at)>=Date.parse(r.at)));
}
export function gitlabConnector({repos,token='',publicViewer='',renew=null,fetchImpl=globalThis.fetch,maxOpen=20,pageSize=20}={}){
  const projects=gitlabRepositoryList(repos);
  if(typeof token!=='string'||token.length>4096||/[\r\n]/.test(token))throw new Error('Credencial GitLab inválida.');
  if(!token&&!principal(publicViewer))throw new Error('Uma credencial ou o modo público com login é necessário.');
  if(!positive(maxOpen)||maxOpen>100||!positive(pageSize)||pageSize>50)throw new Error('Limites inválidos para o conector GitLab.');
  if(renew!==null&&(typeof renew!=='function'||!token))throw new Error('Credencial GitLab inválida.');
  // A glab login can be renewed between reads; the dashboard keeps one connector for hours.
  let current=token;
  function fail(status,headers){
    if(status===429||status===403&&headers?.get('retry-after'))return new GitlabSourceError('rate','O GitLab limitou as leituras. Aguarde antes de atualizar.'+retryHint(headers));
    if(status===401)return new GitlabSourceError('auth','A credencial do GitLab expirou ou é inválida. Renove o token ou rode glab auth login de novo.');
    if(status===403||status===404)return new GitlabSourceError('access','O GitLab não deu acesso ao recurso. Confira o projeto e as permissões.');
    return new GitlabSourceError('upstream','O GitLab não respondeu como esperado. Tente atualizar novamente.');
  }
  async function get(path,signal){
    const headers={'Accept':'application/json','User-Agent':'DiffRound'};
    // Bearer takes personal tokens and the OAuth token from glab alike; PRIVATE-TOKEN takes only the first.
    if(current)headers.Authorization='Bearer '+current;
    let response;
    try{
      response=await fetchImpl(endpoint+path,{method:'GET',headers,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(9000)])});
    }catch{throw new GitlabSourceError('network','Não foi possível falar com o GitLab agora. Confira a conexão e tente novamente.');}
    if(!response.ok)throw fail(response.status,response.headers);
    let data;
    try{data=await response.json();}catch{throw fail(502);}
    const header=response.headers?.get('x-next-page');
    const link=response.headers?.get('link')??'';
    return {data,next:!!header||/rel="next"/i.test(link),paginationKnown:header!==null||!!link};
  }
  const keep=signal=>err=>{if(err.kind==='rate'||err.kind==='auth'||signal.aborted)throw err;return null;};
  // Reads every page up to a bound; null means the list may be longer than what was read.
  async function pages(path,signal,limit){
    const rows=[];
    for(let page=1;page<=limit;page++){
      const got=await get(path+(path.includes('?')?'&':'?')+'per_page=100&page='+page,signal);
      if(!Array.isArray(got.data)||got.data.length>100)throw fail(502);
      rows.push(...got.data);
      if(!(got.next||(!got.paginationKnown&&got.data.length===100)))return rows;
    }
    return null;
  }
  async function enrich(item,viewer,signal){
    const counts={reviews:0,ancestry:0};
    if(item.draft!==false)return counts;
    const route='/projects/'+encodeURIComponent(item.identity.project)+'/merge_requests/'+item.number;
    const own=item.author.toLowerCase()===viewer.toLowerCase();
    const [single,reviewerRows,notes,versionRows]=await Promise.all([
      own?get(route,signal).then(r=>r.data).catch(keep(signal)):null,
      get(route+'/reviewers',signal).then(r=>Array.isArray(r.data)?r.data:null).catch(keep(signal)),
      token?pages(route+'/notes?sort=asc&order_by=created_at',signal,5).catch(keep(signal)):null,
      token?pages(route+'/versions',signal,3).catch(keep(signal)):null]);
    // The MR list never includes the pipeline; only the single MR read says how CI went on the current head.
    if(single&&String(single.sha??'').toLowerCase()===item.head){
      item.ci=ciState(item.head,single.head_pipeline);
      item.merge=gitlabMergeState(single);
    }
    const versions=Array.isArray(versionRows)?versionRows.filter(v=>validSha(v?.head_commit_sha)&&stamp(v.created_at))
      .map(v=>({sha:v.head_commit_sha.toLowerCase(),at:v.created_at})):null;
    if(token&&Array.isArray(notes)&&versions&&versions.length===versionRows.length){
      item.reviews=gitlabReviews(notes,versions);
      item.reviewsComplete=true;
    }else if(token)counts.reviews++;
    // GitLab keeps reviewers listed after they review; "unreviewed" is the state of a pending or repeated request.
    if(Array.isArray(reviewerRows))item.reviewers=[...new Set(reviewerRows.filter(r=>r?.state==='unreviewed')
      .map(r=>r.user?.username).filter(principal))];
    else item.reviewers=outstanding(item.reviewers,item.reviews);
    if(!item.reviewsComplete)return counts;
    const before=latestReview(item,viewer)?.commit;
    if(before&&before!==item.head){
      const commits=await pages(route+'/commits',signal,3).catch(keep(signal));
      if(Array.isArray(commits))item.linearCommits=chainFromParents(commits.filter(c=>validSha(c?.id)&&Array.isArray(c.parent_ids))
        .map(c=>({sha:c.id.toLowerCase(),parents:c.parent_ids.filter(validSha).map(x=>x.toLowerCase())})),before,item.head);
      if(!item.linearCommits.length)counts.ancestry++;
    }
    return counts;
  }
  return {
    id:'gitlab',projects,
    async read(){
      const signal=AbortSignal.timeout(45000);
      if(renew){
        const fresh=await renew().catch(()=>'');
        if(typeof fresh==='string'&&fresh&&fresh.length<=4096&&!/\s/.test(fresh))current=fresh;
      }
      const viewer=token?(await get('/user',signal)).data?.username:publicViewer;
      if(!principal(viewer))throw new GitlabSourceError('auth','Não consegui identificar a pessoa revisora no GitLab.');
      const warnings=[],prs=[];
      for(const repo of projects){
        const path='/projects/'+encodeURIComponent(repo)+'/merge_requests';
        // Fixed page size across requests preserves GitLab's offset semantics.
        const perPage=Math.min(pageSize,maxOpen);
        const seen=new Set();
        let truncated=false;
        for(let page=1;page<=Math.ceil(maxOpen/perPage);page++){
          const query=new URLSearchParams({state:'opened',scope:'all',order_by:'updated_at',sort:'desc',per_page:String(perPage),page:String(page)});
          let got;
          try{got=await get(path+'?'+query,signal);}
          catch(err){
            if(err.kind==='access')throw new GitlabSourceError('access','Não consegui ler o projeto '+repo+' no GitLab. Confira o caminho e as permissões.');
            throw err;
          }
          if(!Array.isArray(got.data)||got.data.length>perPage)throw fail(502);
          const pageRows=got.data.map(row=>rowFromMergeRequest(row,repo,!!token));
          if(pageRows.some(row=>!row))throw fail(502);
          for(const row of pageRows){
            if(seen.has(row.number)){truncated=true;continue;}
            seen.add(row.number);
            if(seen.size<=maxOpen)prs.push(row);else truncated=true;
          }
          const more=got.next||(!got.paginationKnown&&got.data.length===perPage);
          if(!more)break;
          if(seen.size>=maxOpen||page===Math.ceil(maxOpen/perPage)){truncated=true;break;}
        }
        if(truncated)warnings.push('Lista limitada aos '+maxOpen+' MRs abertos atualizados mais recentemente em '+repo+'; atualize pra conferir mudanças.');
      }
      let partialReviews=0,partialAncestry=0;
      for(let i=0;i<prs.length;i+=3){
        const counts=await Promise.all(prs.slice(i,i+3).map(item=>enrich(item,viewer,signal)));
        for(const c of counts){partialReviews+=c.reviews;partialAncestry+=c.ancestry;}
      }
      if(!token&&prs.length)warnings.push('Modo público do GitLab: sem token, o GitLab não mostra comentários nem aprovações, então a fila não sabe quem já revisou.');
      if(partialReviews)warnings.push('Histórico de revisão incompleto em '+partialReviews+' MR(s). Não assumi que ainda não foram revisados.');
      if(partialAncestry)warnings.push('Não consegui provar o retorno de '+partialAncestry+' MR(s) pela cadeia de commits.');
      return {schemaVersion:1,viewer,asOf:new Date().toISOString(),prs,sync:{warnings,projects:[...projects],publicOnly:!token}};
    }
  };
}
