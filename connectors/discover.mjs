// Finds the repositories where you have open PRs or review requests, so you can pick what to connect.
// It only suggests: nothing is saved here, and the answer holds repository names and counts, never PR content.
import { githubCredential, githubRepositoryList } from './github.mjs';
import { gitlabCredential, gitlabRepositoryList } from './gitlab.mjs';
import { bitbucketCredential, bitbucketRepositoryList } from './bitbucket.mjs';
import { retryHint } from './rate-limit.mjs';

export class DiscoverError extends Error {
  constructor(kind,message){super(message);this.name='DiscoverError';this.kind=kind;}
}
const names={github:'GitHub',gitlab:'GitLab',bitbucket:'Bitbucket'};
const valid=(check,ref)=>{try{return check([ref])[0];}catch{return '';}};

export async function getJson(fetchImpl,url,headers,provider,signal){
  let res;
  try{res=await fetchImpl(url,{method:'GET',redirect:'error',headers:{'User-Agent':'DiffRound',...headers},
    signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});}
  catch{throw new DiscoverError('network','Não foi possível falar com o '+names[provider]+' agora.');}
  if(res.status===429||res.status===403&&(res.headers?.get('retry-after')||res.headers?.get('x-ratelimit-remaining')==='0'))
    throw new DiscoverError('rate','O '+names[provider]+' limitou as leituras. Aguarde um pouco.'+retryHint(res.headers));
  if(res.status===401)throw new DiscoverError('auth','O '+names[provider]+' não aceitou a credencial. Renove o token em Conexões ou o login no terminal.');
  if(!res.ok)throw new DiscoverError('upstream','O '+names[provider]+' não respondeu como esperado à busca.');
  try{return await res.json();}catch{throw new DiscoverError('upstream','O '+names[provider]+' não respondeu como esperado à busca.');}
}

// counts: Map repo -> {authored, review}; returns the busiest repositories first.
function rank(counts,limit){
  return [...counts.entries()].map(([repo,c])=>({repo,...c}))
    .sort((a,b)=>(b.authored+b.review)-(a.authored+a.review)||a.repo.localeCompare(b.repo)).slice(0,limit);
}
function tally(counts,repo,kind){
  if(!repo)return;
  const c=counts.get(repo)??{authored:0,review:0};
  c[kind]++;counts.set(repo,c);
}

const discoverers={
  async github({fetchImpl,signal,env,credential=githubCredential}){
    const {token}=await credential({env});
    const headers={Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',Authorization:'Bearer '+token};
    const counts=new Map();
    for(const [kind,q] of [['authored','is:pr is:open archived:false author:@me'],['review','is:pr is:open archived:false review-requested:@me']]){
      const data=await getJson(fetchImpl,'https://api.github.com/search/issues?'+new URLSearchParams({q,per_page:'100'}),headers,'github',signal);
      for(const item of Array.isArray(data?.items)?data.items:[]){
        const match=/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)$/.exec(item?.repository_url??'');
        tally(counts,match?valid(githubRepositoryList,match[1]):'',kind);
      }
    }
    return counts;
  },
  async gitlab({fetchImpl,signal,env,credential=gitlabCredential}){
    const {token}=await credential({env});
    const headers={Accept:'application/json','PRIVATE-TOKEN':token};
    const api='https://gitlab.com/api/v4';
    const me=(await getJson(fetchImpl,api+'/user',headers,'gitlab',signal))?.username;
    if(typeof me!=='string'||!/^[a-z0-9_][a-z0-9_.-]{0,254}$/i.test(me))throw new DiscoverError('auth','Não consegui identificar sua conta no GitLab.');
    const counts=new Map();
    for(const [kind,query] of [['authored',{scope:'created_by_me'}],['review',{scope:'all',reviewer_username:me}]]){
      const data=await getJson(fetchImpl,api+'/merge_requests?'+new URLSearchParams({state:'opened',per_page:'100',...query}),headers,'gitlab',signal);
      for(const item of Array.isArray(data)?data:[]){
        const full=typeof item?.references?.full==='string'?item.references.full:'';
        tally(counts,valid(gitlabRepositoryList,full.split('!')[0]),kind);
      }
    }
    return counts;
  },
  async bitbucket({fetchImpl,signal,env,credential=bitbucketCredential}){
    const {token,email}=await credential({env});
    const headers={Accept:'application/json',Authorization:email?'Basic '+Buffer.from(email+':'+token).toString('base64'):'Bearer '+token};
    const me=(await getJson(fetchImpl,'https://api.bitbucket.org/2.0/user?fields=uuid',headers,'bitbucket',signal))?.uuid;
    if(typeof me!=='string'||!/^\{[0-9a-f-]{36}\}$/i.test(me))throw new DiscoverError('auth','Não consegui identificar sua conta no Bitbucket.');
    const counts=new Map();
    // Bitbucket lists the PRs you opened across workspaces; it has no search for review requests.
    const data=await getJson(fetchImpl,'https://api.bitbucket.org/2.0/pullrequests/'+encodeURIComponent(me)+'?'+
      new URLSearchParams({state:'OPEN',pagelen:'50',fields:'values.destination.repository.full_name'}),headers,'bitbucket',signal);
    for(const item of Array.isArray(data?.values)?data.values:[])
      tally(counts,valid(bitbucketRepositoryList,item?.destination?.repository?.full_name??''),'authored');
    return counts;
  }
};

export async function discoverRepositories(provider,{fetchImpl=globalThis.fetch,env=process.env,limit=10,credential}={}){
  if(!Object.hasOwn(discoverers,provider))throw new TypeError('Escolha github, gitlab ou bitbucket.');
  const signal=AbortSignal.timeout(30000);
  const counts=await discoverers[provider]({fetchImpl,signal,env,...(credential?{credential}:{})});
  return rank(counts,limit);
}
