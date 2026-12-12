import { setting, settingName } from '../settings.mjs';
import { retryHint } from './rate-limit.mjs';
const host='gitlab.com';
const endpoint='https://'+host+'/api/v4';
const principal=value=>typeof value==='string' && /^[a-z0-9_][a-z0-9_.-]{0,254}$/i.test(value);
const validSha=value=>typeof value==='string' && /^[a-f\d]{40}$/i.test(value);
const stamp=value=>typeof value==='string' && Number.isFinite(Date.parse(value));
const positive=value=>Number.isSafeInteger(value)&&value>0;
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
export async function gitlabCredential({publicOnly=false,viewer='',env=process.env}={}){
  if(publicOnly){
    if(!principal(viewer))throw new Error('No modo --public, informe --viewer com seu login GitLab.');
    return {token:'',publicViewer:viewer};
  }
  if(viewer)throw new Error('--viewer só é usado com --public. Com credencial, a identidade vem do GitLab.');
  const token=setting('GITLAB_TOKEN',env)?.trim();
  if(!token)throw new GitlabSourceError('auth','Configure '+settingName('GITLAB_TOKEN',env)+' no terminal com a permissão read_api do GitLab.');
  return {token,publicViewer:''};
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
function rowFromMergeRequest(row,repo){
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
    reviewsComplete:false,capabilities:{reviews:false,commitAncestry:false}};
}
export function gitlabConnector({repos,token='',publicViewer='',fetchImpl=globalThis.fetch,maxOpen=40,pageSize=20}={}){
  const projects=gitlabRepositoryList(repos);
  if(typeof token!=='string'||token.length>4096||/[\r\n]/.test(token))throw new Error('Credencial GitLab inválida.');
  if(!token&&!principal(publicViewer))throw new Error('Uma credencial ou o modo público com login é necessário.');
  if(!positive(maxOpen)||maxOpen>100||!positive(pageSize)||pageSize>50)throw new Error('Limites inválidos para o conector GitLab.');
  function fail(status,headers){
    if(status===429||status===403&&headers?.get('retry-after'))return new GitlabSourceError('rate','O GitLab limitou as leituras. Aguarde antes de atualizar.'+retryHint(headers));
    if(status===401)return new GitlabSourceError('auth','A credencial do GitLab expirou ou é inválida. Renove o token e reinicie.');
    if(status===403||status===404)return new GitlabSourceError('access','O GitLab não deu acesso ao recurso. Confira o projeto e as permissões.');
    return new GitlabSourceError('upstream','O GitLab não respondeu como esperado. Tente atualizar novamente.');
  }
  async function get(path,signal){
    const headers={'Accept':'application/json','User-Agent':'DiffRound'};
    if(token)headers['PRIVATE-TOKEN']=token;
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
  return {
    id:'gitlab',projects,
    async read(){
      const signal=AbortSignal.timeout(40000);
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
          const pageRows=got.data.map(row=>rowFromMergeRequest(row,repo));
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
      if(prs.length)warnings.push('GitLab: pedidos de revisão e MRs próprios são visíveis. Este conector não comprova histórico de reviews nem retorno por commits novos.');
      return {schemaVersion:1,viewer,asOf:new Date().toISOString(),prs,sync:{warnings,projects:[...projects],publicOnly:!token}};
    }
  };
}
