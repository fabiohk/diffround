import { setting, settingName } from '../settings.mjs';
import { retryHint } from './rate-limit.mjs';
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
  const token=setting('BITBUCKET_TOKEN',env)?.trim()??'';
  const email=setting('BITBUCKET_EMAIL',env)?.trim()??'';
  if(!token||!validToken(token)||email&&!validEmail(email))throw new BitbucketSourceError('auth','Configure '+settingName('BITBUCKET_TOKEN',env)+' no terminal e, para token de API Atlassian, '+settingName('BITBUCKET_EMAIL',env)+'.');
  return {token,email,publicViewer:''};
}
const fields=['next','values.id','values.title','values.state','values.draft','values.author.uuid','values.author.display_name','values.created_on',
  'values.source.commit.hash','values.destination.repository.full_name','values.destination.branch.name','values.reviewers.uuid'].join(',');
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
        snapshot.prs.push({
          identity:{provider:'bitbucket',host,project:repo,id:String(row.id)},number:row.id,
          title:row.title.slice(0,400),author:uuid(row.author?.uuid),state:'OPEN',
          authorLabel:typeof row.author?.display_name==='string'?row.author.display_name.trim().slice(0,120):'',
          draft:typeof row.draft==='boolean'?row.draft:null,createdAt:stamp(row.created_on)?row.created_on:'',
          base:typeof row.destination?.branch?.name==='string'?row.destination.branch.name.slice(0,200):'',
          head:typeof rawHash==='string'&&/^[a-f\d]{7,64}$/i.test(rawHash)?rawHash.toLowerCase():'',
          webUrl:'https://bitbucket.org/'+repo+'/pull-requests/'+row.id,reviewers,ci:'unknown',
          reviews:[],reviewsComplete:false,linearCommits:[],capabilities:{reviews:false,commitAncestry:false}
        });
      }
    }
    if(missingReviewers)snapshot.sync.warnings.push('O Bitbucket não mostrou a lista de revisores em '+missingReviewers+' PR(s).');
    if(snapshot.prs.length)snapshot.sync.warnings.push('Bitbucket: a fila usa atribuições visíveis. Aprovações, CI e retorno por commits ainda não são comprovados.');
    return snapshot;
  }};
}
