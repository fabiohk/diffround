import { setting, settingName } from '../settings.mjs';
import { retryHint } from './rate-limit.mjs';
import { latestReview } from '../engine.mjs';
import { chainFromParents, headAt, outstanding, withdrawn } from './history.mjs';
const origin='https://api.bitbucket.org';
const host='bitbucket.org';
const uuid=value=>{
  if(typeof value!=='string')return '';
  const plain=value.startsWith('{')&&value.endsWith('}')?value.slice(1,-1):value;
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(plain)?plain.toLowerCase():'';
};
const stamp=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const positive=value=>Number.isSafeInteger(value)&&value>0;
export const bitbucketRepositoryList=values=>{
  if(!Array.isArray(values)||!values.length||values.length>5)
    throw new Error('Informe de 1 a 5 repositórios no formato workspace/repo do Bitbucket Cloud.');
  return [...new Set(values.map(value=>{
    if(typeof value!=='string'||! /^[a-z\d][a-z\d_.-]{0,99}\/[a-z\d][a-z\d_.-]{0,99}$/i.test(value))
      throw new Error('Use workspace/repo do Bitbucket Cloud, sem URL.');
    return value.toLowerCase();
  }))];
};
const validEmail=email=>typeof email==='string'&&email.length<=320&&/^[^@:\s]+@[^@:\s]+$/.test(email);
const validToken=token=>typeof token==='string'&&token.length<=4096&&!/[\s\x00-\x1f\x7f]/.test(token);
export class BitbucketSourceError extends Error {
  constructor(kind,message){super(message);this.name='BitbucketSourceError';this.kind=kind;}
}
export async function bitbucketCredential({publicOnly=false,viewer='',env=process.env}={}){
  if(publicOnly){
    if(!uuid(viewer))throw new Error('No modo público do Bitbucket, informe --viewer com seu UUID Bitbucket.');
    return {token:'',email:'',publicViewer:uuid(viewer)};
  }
  if(viewer)throw new Error('--viewer do Bitbucket só é aceito no modo público; com credencial, o usuário vem da API.');
  let token=setting('BITBUCKET_TOKEN',env)?.trim()??'';
  let email=setting('BITBUCKET_EMAIL',env)?.trim()??'';
  // Atlassian's twg CLI reads its Bitbucket token from these two variables; one token can serve both tools.
  // A DiffRound token, from the terminal or saved in Conexões, still comes first.
  if(!token&&env.TWG_BBC_TOKEN?.trim()){
    token=env.TWG_BBC_TOKEN.trim();email=env.TWG_USER?.trim()??'';
    if(!validToken(token)||!validEmail(email))throw new BitbucketSourceError('auth','TWG_BBC_TOKEN precisa de TWG_USER com o e-mail da conta Atlassian.');
    return {token,email,publicViewer:''};
  }
  if(!token||!validToken(token)||email&&!validEmail(email))throw new BitbucketSourceError('auth','Configure '+settingName('BITBUCKET_TOKEN',env)+' no terminal e, para token de API Atlassian, '+settingName('BITBUCKET_EMAIL',env)+', ou use TWG_BBC_TOKEN e TWG_USER do twg.');
  return {token,email,publicViewer:''};
}
const fields=['next','values.id','values.title','values.state','values.draft','values.author.uuid','values.author.display_name','values.created_on',
  'values.source.commit.hash','values.destination.repository.full_name','values.destination.branch.name','values.reviewers.uuid',
  'values.participants.user.uuid','values.participants.approved','values.participants.state'].join(',');
const fullSha=value=>typeof value==='string'&&/^[a-f\d]{40}$/i.test(value);
const buildStates={SUCCESSFUL:'passed',FAILED:'failed',STOPPED:'failed',INPROGRESS:'pending'};
// Combines the build statuses of one commit; an incomplete list can only prove a failure.
export function bitbucketCiState(statuses,complete){
  const seen=statuses.map(s=>buildStates[s?.state]??'unknown');
  if(seen.includes('failed'))return 'failed';
  if(!complete)return 'unknown';
  if(seen.includes('pending'))return 'pending';
  return seen.length&&seen.every(x=>x==='passed')?'passed':'unknown';
}
// Turns PR activity into reviews: approvals, change requests and published comments, each tied to the head of that moment.
export function bitbucketReviews(activity,commits,participants,head=''){
  const expand=hash=>typeof hash==='string'&&/^[a-f\d]{7,40}$/i.test(hash)?commits.find(c=>c.sha.startsWith(hash.toLowerCase()))?.sha??null:null;
  const pushes=[],reviews=[];
  for(const entry of activity){
    if(entry?.update&&stamp(entry.update.date)){
      const sha=expand(entry.update.source?.commit?.hash);
      if(sha)pushes.push({sha,at:entry.update.date});
    }
  }
  // A PR that was never pushed to after it opened has no update entries: every review saw the current head.
  if(!pushes.length&&head)pushes.push({sha:head,at:'1970-01-01T00:00:00Z'});
  const add=(user,state,at)=>{
    const by=uuid(user?.uuid);
    if(by&&stamp(at))reviews.push({by,actorType:['app_user','AppUser'].includes(user.type)?'bot':'human',state,at,commit:headAt(pushes,at)});
  };
  for(const entry of activity){
    if(entry?.approval)add(entry.approval.user,'APPROVED',entry.approval.date);
    else if(entry?.changes_requested)add(entry.changes_requested.user,'CHANGES_REQUESTED',entry.changes_requested.date);
    else if(entry?.comment&&entry.comment.deleted!==true&&entry.comment.pending!==true)add(entry.comment.user,'COMMENTED',entry.comment.created_on);
  }
  // Activity keeps approvals that were later removed; the participant list says what still holds.
  const now=new Map(participants.map(p=>[uuid(p?.user?.uuid),p]));
  return withdrawn(reviews,r=>r.state==='APPROVED'?now.get(r.by)?.approved===true:now.get(r.by)?.state==='changes_requested');
}
const validRecord=(row,repo)=>row&&positive(row.id)&&typeof row.title==='string'&&!!row.title.trim()&&row.state==='OPEN'&&
  row.destination?.repository?.full_name?.toLowerCase()===repo;

export function bitbucketConnector({repos,token='',email='',publicViewer='',fetchImpl=globalThis.fetch,maxOpen=20}){
  const projects=bitbucketRepositoryList(repos);
  if(!validToken(token)||email&&(!token||!validEmail(email))||!token&&!uuid(publicViewer))
    throw new BitbucketSourceError('auth','Informe autenticação válida do Bitbucket ou um UUID no modo público.');
  if(!positive(maxOpen)||maxOpen>50)throw new Error('Limite de PRs inválido para o conector Bitbucket.');
  const authorization=token?(email?'Basic '+Buffer.from(email+':'+token).toString('base64'):'Bearer '+token):'';
  const failure=(status,headers)=>{
    if(status===429)return new BitbucketSourceError('rate','O Bitbucket limitou as leituras. Aguarde antes de atualizar.'+retryHint(headers));
    if(status===401)return new BitbucketSourceError('auth','O Bitbucket não aceitou a credencial. Confira o token e suas permissões de leitura.');
    if(status===403||status===404)return new BitbucketSourceError('access','O Bitbucket não permitiu ler o recurso. Confira o repositório e as permissões.');
    return new BitbucketSourceError('upstream','O Bitbucket não respondeu como esperado. Tente atualizar novamente.');
  };
  // Follows Bitbucket's next links only when they stay on the same API path; anything else ends the list as incomplete.
  async function pages(path,signal,limit){
    const rows=[];
    let next=path;
    for(let page=0;page<limit;page++){
      const data=await get(next,signal);
      if(!Array.isArray(data?.values))throw failure(502);
      rows.push(...data.values);
      if(!data.next)return rows;
      let url;
      try{url=new URL(data.next);}catch{return null;}
      if(url.origin!==origin||url.pathname!==path.split('?')[0]||url.username||url.hash)return null;
      next=url.pathname+url.search;
    }
    return null;
  }
  async function get(path,signal){
    const headers={Accept:'application/json','User-Agent':'DiffRound'};
    if(authorization)headers.Authorization=authorization;
    let response;
    try{response=await fetchImpl(origin+path,{method:'GET',redirect:'error',headers,
      signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});}
    catch{throw new BitbucketSourceError('network','Não foi possível consultar o Bitbucket. Confira a conexão e tente novamente.');}
    if(!response.ok)throw failure(response.status,response.headers);
    try{return await response.json();}catch{throw failure(502);}
  }
  const keep=signal=>err=>{if(err.kind==='rate'||err.kind==='auth'||signal.aborted)throw err;return null;};
  async function enrich(item,viewer,signal){
    const counts={reviews:0,ancestry:0};
    if(!token||item.draft!==false)return counts;
    const route='/2.0/repositories/'+item.identity.project+'/pullrequests/'+item.number;
    const [activity,commitRows]=await Promise.all([pages(route+'/activity?pagelen=50',signal,5).catch(keep(signal)),
      pages(route+'/commits?pagelen=100',signal,3).catch(keep(signal))]);
    const commits=Array.isArray(commitRows)?commitRows.filter(c=>fullSha(c?.hash)&&Array.isArray(c.parents))
      .map(c=>({sha:c.hash.toLowerCase(),parents:c.parents.map(p=>p?.hash).filter(fullSha).map(h=>h.toLowerCase())})):null;
    // The PR list gives a short hash; the commit list gives the full one that reviews are tied to.
    const full=commits?.find(c=>item.head&&c.sha.startsWith(item.head));
    if(full)item.head=full.sha;
    if(Array.isArray(activity)&&commits&&full){
      item.reviews=bitbucketReviews(activity,commits,item.participants,item.head);
      item.reviewsComplete=true;
    }else counts.reviews++;
    // Bitbucket keeps reviewers listed after they review and has no way to ask again.
    item.reviewers=outstanding(item.reviewers,item.reviews);
    if(item.author===viewer&&full){
      const statuses=await pages(route+'/statuses?pagelen=100',signal,1).catch(keep(signal));
      const current=(statuses??[]).filter(s=>String(s?.commit?.hash??'').toLowerCase()===item.head);
      if(statuses||current.length)item.ci=bitbucketCiState(current,Array.isArray(statuses));
    }
    if(!item.reviewsComplete)return counts;
    const before=latestReview(item,viewer)?.commit;
    if(before&&before!==item.head){
      item.linearCommits=chainFromParents(commits,before,item.head);
      if(!item.linearCommits.length)counts.ancestry++;
    }
    return counts;
  }
  return {id:'bitbucket',projects,async read(){
    const signal=AbortSignal.timeout(45000);
    const viewer=token?uuid((await get('/2.0/user?fields=uuid',signal))?.uuid):uuid(publicViewer);
    if(!viewer)throw new BitbucketSourceError('auth','Não consegui confirmar o UUID da conta Bitbucket. Use um token de usuário com permissão para ler o perfil.');
    const snapshot={schemaVersion:1,viewer,asOf:new Date().toISOString(),prs:[],
      sync:{warnings:[],projects:[...projects],publicOnly:!token}};
    let missingReviewers=0;
    for(const repo of projects){
      const query=new URLSearchParams({state:'OPEN',sort:'-updated_on',pagelen:String(maxOpen),fields});
      let response;
      try{response=await get('/2.0/repositories/'+repo+'/pullrequests?'+query,signal);}
      catch(error){
        if(error.kind==='access')throw new BitbucketSourceError('access','Não consegui ler '+repo+' no Bitbucket. Confira o repositório e as permissões.');
        throw error;
      }
      if(!Array.isArray(response?.values)||!response.values.slice(0,maxOpen).every(row=>validRecord(row,repo)))throw failure(502);
      // Only the existence of next is used; provider-supplied URLs are never fetched.
      if(response.next||response.values.length>maxOpen)snapshot.sync.warnings.push('Mostrando só os '+maxOpen+' PRs abertos atualizados mais recentemente em '+repo+'.');
      for(const row of response.values.slice(0,maxOpen)){
        const reviewers=Array.isArray(row.reviewers)?row.reviewers.map(reviewer=>uuid(reviewer?.uuid)).filter(Boolean):[];
        if(!Array.isArray(row.reviewers))missingReviewers++;
        const rawHash=row.source?.commit?.hash;
        const participants=Array.isArray(row.participants)?row.participants:[];
        snapshot.prs.push({participants,
          identity:{provider:'bitbucket',host,project:repo,id:String(row.id)},number:row.id,
          title:row.title.slice(0,400),author:uuid(row.author?.uuid),state:'OPEN',
          authorLabel:typeof row.author?.display_name==='string'?row.author.display_name.trim().slice(0,120):'',
          draft:typeof row.draft==='boolean'?row.draft:null,createdAt:stamp(row.created_on)?row.created_on:'',
          base:typeof row.destination?.branch?.name==='string'?row.destination.branch.name.slice(0,200):'',
          head:typeof rawHash==='string'&&/^[a-f\d]{7,64}$/i.test(rawHash)?rawHash.toLowerCase():'',
          webUrl:'https://bitbucket.org/'+repo+'/pull-requests/'+row.id,reviewers,ci:'unknown',
          reviews:[],reviewsComplete:false,linearCommits:[],capabilities:{reviews:!!token,commitAncestry:!!token}
        });
      }
    }
    if(missingReviewers)snapshot.sync.warnings.push('O Bitbucket não mostrou a lista de revisores em '+missingReviewers+' PR(s).');
    let partialReviews=0,partialAncestry=0;
    for(let i=0;i<snapshot.prs.length;i+=3){
      const counts=await Promise.all(snapshot.prs.slice(i,i+3).map(item=>enrich(item,viewer,signal)));
      for(const c of counts){partialReviews+=c.reviews;partialAncestry+=c.ancestry;}
    }
    for(const item of snapshot.prs)delete item.participants;
    if(!token&&snapshot.prs.length)snapshot.sync.warnings.push('Modo público do Bitbucket: sem token, a fila não lê o histórico de revisões.');
    if(partialReviews)snapshot.sync.warnings.push('Histórico de revisão incompleto em '+partialReviews+' PR(s). Não assumi que ainda não foram revisados. Confira se o token tem read:repository:bitbucket.');
    if(partialAncestry)snapshot.sync.warnings.push('Não consegui provar o retorno de '+partialAncestry+' PR(s) pela cadeia de commits.');
    return snapshot;
  }};
}
