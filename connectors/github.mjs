import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { latestReview } from '../engine.mjs';
import { retryHint } from './rate-limit.mjs';
import { setting, settingName } from '../settings.mjs';

const api='https://api.github.com';
const gitCloud='github.com';
const launch=promisify(execFile);
const reviewStates=new Set(['APPROVED','CHANGES_REQUESTED','COMMENTED','DISMISSED']);
const login=value=>typeof value==='string' && /^[a-z\d][a-z\d_-]{0,98}(?:\[bot\])?$/i.test(value);
const stamp=value=>typeof value==='string' && Number.isFinite(Date.parse(value));
const validSha=value=>typeof value==='string'&&/^[a-f\d]{40}$/i.test(value);
const isPositive=value=>Number.isSafeInteger(value)&&value>0;
export const GITHUB_SOURCE='github-live';

export class GithubSourceError extends Error {
  constructor(kind,message){super(message);this.name='GithubSourceError';this.kind=kind;}
}
export function githubRepositoryList(values) {
  if(!Array.isArray(values)||!values.length||values.length>5)throw new Error('Informe de 1 a 5 repositórios com --github dono/repo.');
  const refs=values.map(value=>{
    if(typeof value!=='string'||! /^[a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100}$/i.test(value)||
       /\/\.{1,2}$/.test(value))throw new Error('Use dono/repo do GitHub.com, sem URL.');
    return value.toLowerCase();
  });
  return [...new Set(refs)];
}
export async function githubCredential({publicOnly=false,viewer='',env=process.env}={}) {
  if(publicOnly){
    if(!login(viewer)||viewer.endsWith('[bot]'))throw new Error('No modo --public, informe --viewer com seu login GitHub.');
    return {token:'', publicViewer:viewer};
  }
  if(viewer)throw new Error('--viewer só é usado com --public. Com credencial, a identidade vem do GitHub.');
  const supplied=setting('GITHUB_TOKEN',env)?.trim();
  if(supplied)return {token:supplied,publicViewer:''};
  try{
    const {stdout}=await launch('gh',['auth','token','--hostname',gitCloud],{timeout:5000,maxBuffer:4096});
    const token=stdout.trim();
    if(token)return {token,publicViewer:''};
  }catch{}
  throw new GithubSourceError('auth','Não encontrei login do GitHub. Use gh auth login ou configure '+settingName('GITHUB_TOKEN',env)+' no terminal.');
}

function validRow(row,repo){
  return row && isPositive(row.number) && typeof row.title==='string' && !!row.title.trim() &&
    row.state==='open' && row.base?.repo?.full_name?.toLowerCase()===repo &&
    validSha(row.head?.sha) && typeof row.draft==='boolean';
}
function normalizeReviews(rows) {
  const result=[];
  let complete=true;
  for(const r of rows){
    if(r?.state==='PENDING')continue; // An unpublished draft is not a submitted review.
    if(!reviewStates.has(r?.state)||!login(r.user?.login)||!stamp(r.submitted_at)||
       !['User','Bot','Mannequin'].includes(r.user.type)){complete=false;continue;}
    result.push({by:r.user.login,actorType:r.user.type==='Bot'||r.user.login.endsWith('[bot]')?'bot':'human',
      state:r.state,at:r.submitted_at,commit:validSha(r.commit_id)?r.commit_id.toLowerCase():null});
  }
  return {result,complete};
}
function chainFromComparison(data,older,head){
  if(data?.status!=='ahead'||data.behind_by!==0||data.merge_base_commit?.sha!==older ||
    !Array.isArray(data.commits)||!data.commits.length||data.commits.length!==data.ahead_by||
    data.commits.length!==data.total_commits)return [];
  const chain=[older];
  for(const c of data.commits){
    if(!validSha(c?.sha)||c.parents?.length!==1||c.parents[0]?.sha!==chain.at(-1)||chain.includes(c.sha))return [];
    chain.push(c.sha);
  }
  return chain.at(-1)===head?chain:[];
}

const failedRun=new Set(['failure','timed_out','cancelled','action_required','startup_failure','stale']);
const passedRun=new Set(['success','neutral','skipped']);
// Combines check runs and commit statuses for one head; anything unreadable stays unknown.
export function githubCiState(checks,status){
  const runs=Array.isArray(checks?.check_runs)?checks.check_runs:null;
  const complete=runs&&Number.isSafeInteger(checks.total_count)&&checks.total_count===runs.length;
  const states=Array.isArray(status?.statuses)?status.statuses.map(s=>s?.state):[];
  const seen=[];
  if(complete)for(const run of runs){
    if(run?.status!=='completed')seen.push('pending');
    else seen.push(failedRun.has(run.conclusion)?'failed':passedRun.has(run.conclusion)?'passed':'unknown');
  }
  for(const state of states)seen.push(state==='success'?'passed':state==='pending'?'pending':['failure','error'].includes(state)?'failed':'unknown');
  if(seen.includes('failed'))return 'failed';
  if(!complete&&runs)return 'unknown';
  if(seen.includes('pending'))return 'pending';
  if(seen.length&&seen.every(state=>state==='passed'))return 'passed';
  return 'unknown';
}
export function githubMergeState(pull){
  // GitHub computes mergeability in the background; null means it has not answered yet.
  if(pull?.mergeable===false&&pull.mergeable_state==='dirty')return 'conflict';
  if(pull?.mergeable===true&&['clean','has_hooks'].includes(pull.mergeable_state))return 'ready';
  return 'unknown';
}

export function githubConnector({repos,token='',publicViewer='',fetchImpl=globalThis.fetch,maxOpen=20,maxReviewPages=3}) {
  const projects=githubRepositoryList(repos);
  if(!token&&!login(publicViewer))throw new Error('Uma credencial ou o modo público com login é necessário.');
  if(typeof token!=='string'||token.length>4096||/[\r\n]/.test(token))throw new Error('Credencial GitHub inválida.');
  if(!isPositive(maxOpen)||maxOpen>50||!isPositive(maxReviewPages)||maxReviewPages>5)throw new Error('Limites inválidos para o conector.');
  function failure(status,headers){
    if(status===429||status===403&&(headers?.get('retry-after')||headers?.get('x-ratelimit-remaining')==='0'))
      return new GithubSourceError('rate','O GitHub limitou as leituras. Aguarde um pouco antes de atualizar.'+retryHint(headers));
    if(status===401)return new GithubSourceError('auth','A credencial do GitHub expirou ou é inválida. Troque o token em Conexões ou renove o login no terminal.');
    if(status===403||status===404)return new GithubSourceError('access','O GitHub não deu acesso a um recurso. Confira o nome e a permissão de leitura.');
    return new GithubSourceError('upstream','O GitHub não respondeu como esperado. Tente atualizar novamente.');
  }
  async function get(path,signal){
    const headers={'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10','User-Agent':'DiffRound'};
    if(token)headers.Authorization='Bearer '+token;
    let res;
    try{
      res=await fetchImpl(api+path,{method:'GET',headers,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
    }catch{throw new GithubSourceError('network','Não foi possível falar com o GitHub agora. Confira a conexão e tente novamente.');}
    if(!res.ok)throw failure(res.status,res.headers);
    let data;
    try{data=await res.json();}catch{throw failure(502);}
    return {data,hasNext:(res.headers?.get('link')??'').includes('rel="next"')};
  }
  return {
    id:'github', projects,
    async read() {
      const signal=AbortSignal.timeout(45000);
      const account=token?(await get('/user',signal)).data?.login:publicViewer;
      if(!login(account)||account.endsWith('[bot]'))throw new GithubSourceError('auth','Não consegui identificar a pessoa revisora no GitHub.');
      const warnings=[];
      const pending=[];
      for(const repo of projects){
        let result;
        try {result=await get('/repos/'+repo+'/pulls?state=open&sort=updated&direction=desc&per_page='+maxOpen,signal);}
        catch(err){
          if(err.kind==='access')throw new GithubSourceError('access','Não consegui ler '+repo+' no GitHub. Confira o nome e as permissões.');
          throw err;
        }
        if(!Array.isArray(result.data)||!result.data.every(row=>validRow(row,repo)))throw failure(502);
        if(result.hasNext||result.data.length>maxOpen)warnings.push('Mostrando só os '+maxOpen+' PRs abertos atualizados mais recentemente em '+repo+'.');
        for(const row of result.data.slice(0,maxOpen))pending.push({repo,row});
      }
      const snapshot={schemaVersion:1,viewer:account,asOf:new Date().toISOString(),prs:[],sync:{warnings,projects:[...projects],publicOnly:!token}};
      let partialReviews=0,partialAncestry=0;
      for(let i=0;i<pending.length;i+=3){
        const packet=await Promise.all(pending.slice(i,i+3).map(async({repo,row})=>{
          const route='/repos/'+repo+'/pulls/'+row.number, head=row.head.sha.toLowerCase();
          const item={identity:{provider:'github',host:gitCloud,project:repo,id:String(row.number)},number:row.number,
            title:row.title.slice(0,400),author:login(row.user?.login)?row.user.login:'',
            state:'OPEN',draft:row.draft,createdAt:stamp(row.created_at)?row.created_at:'',readyAt:'',
            base:typeof row.base?.ref==='string'?row.base.ref.slice(0,200):'',
            reviewers:Array.isArray(row.requested_reviewers)?row.requested_reviewers.map(r=>r?.login).filter(login):[],
            ci:'unknown',head,webUrl:'https://github.com/'+repo+'/pull/'+row.number,
            reviews:[],reviewsComplete:false,linearCommits:[],capabilities:{reviews:true,commitAncestry:true}};
          if(item.draft)return item;
          if(item.author.toLowerCase()===account.toLowerCase()){
            // Only your own PRs need the merge blockers, so only they pay for the extra reads.
            try{
              // A fine-grained token cannot read check runs; the merge state and commit statuses still count.
              const optional=promise=>promise.catch(err=>{if(err.kind==='rate'||err.kind==='auth'||signal.aborted)throw err;return null;});
              const [pull,checks,status]=await Promise.all([get(route,signal),
                optional(get('/repos/'+repo+'/commits/'+head+'/check-runs?per_page=100',signal)),
                optional(get('/repos/'+repo+'/commits/'+head+'/status?per_page=100',signal))]);
              if(pull.data?.head?.sha?.toLowerCase()===head)item.merge=githubMergeState(pull.data);
              item.ci=checks&&status?githubCiState(checks.data,status.data):'unknown';
            }catch(err){if(err.kind==='rate'||err.kind==='auth'||signal.aborted)throw err;}
          }
          const reviews=[];
          try{
            for(let page=1;page<=maxReviewPages;page++){
              const res=await get(route+'/reviews?per_page=100&page='+page,signal);
              if(!Array.isArray(res.data))throw failure(502);
              reviews.push(...res.data.slice(0,100));
              if(!res.hasNext&&res.data.length<=100){
                const {result,complete}=normalizeReviews(reviews);
                item.reviews=result;
                item.reviewsComplete=complete;
                break;
              }
            }
          }catch(err){if(err.kind==='rate'||err.kind==='auth'||signal.aborted)throw err;}
          if(!item.reviewsComplete){partialReviews++;return item;}
          const before=latestReview(item,account)?.commit;
          if(before&&before!==head){
            try{
              const {data}=await get('/repos/'+repo+'/compare/'+before+'...'+head+'?per_page=100&page=1',signal);
              item.linearCommits=chainFromComparison(data,before,head);
            }catch(err){if(err.kind==='rate'||err.kind==='auth'||signal.aborted)throw err;}
            if(!item.linearCommits.length)partialAncestry++;
          }
          return item;
        }));
        snapshot.prs.push(...packet);
      }
      if(partialReviews)warnings.push('Histórico de revisão incompleto em '+partialReviews+' PR(s). Não assumi que ainda não foram revisados.');
      if(partialAncestry)warnings.push('Não consegui provar o retorno de '+partialAncestry+' PR(s) pela cadeia de commits.');
      return snapshot;
    }
  };
}
