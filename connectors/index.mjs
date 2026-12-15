import { githubConnector, githubCredential, githubRepositoryList, GithubSourceError } from './github.mjs';
import { gitlabConnector, gitlabCredential, gitlabRepositoryList, GitlabSourceError } from './gitlab.mjs';
import { bitbucketConnector, bitbucketCredential, bitbucketRepositoryList, BitbucketSourceError } from './bitbucket.mjs';

export const providerFlags=['github','gitlab','bitbucket'];
const registry={github:[githubCredential,githubConnector],gitlab:[gitlabCredential,gitlabConnector],
  bitbucket:[bitbucketCredential,bitbucketConnector]};

const validators={github:githubRepositoryList,gitlab:gitlabRepositoryList,bitbucket:bitbucketRepositoryList};

export function validateProjectRefs(id,refs) {
  if(!providerFlags.includes(id))throw new Error('Escolha github, gitlab ou bitbucket.');
  return validators[id](refs);
}

export const isConnectorError=e=>e instanceof GithubSourceError||e instanceof GitlabSourceError||e instanceof BitbucketSourceError;

export function connectorGroup(connectors){
  if(!Array.isArray(connectors)||!connectors.length)throw new Error('Selecione pelo menos um conector.');
  return {
    id:connectors.length===1?connectors[0].id:'connected',
    async read(){
      // Keeping the last whole queue on an upstream failure is safer than silently dropping a source.
      const inputs=await Promise.all(connectors.map(c=>c.read()));
      const viewers=Object.create(null),prs=[],warnings=[],sources=[];
      for(let i=0;i<inputs.length;i++){
        const s=inputs[i],c=connectors[i];
        const projects=s.sync?.projects??c.projects??[];
        sources.push({provider:c.id,projects,publicOnly:s.sync?.publicOnly===true});
        for(const [instance,name] of Object.entries(s.viewers??{}))viewers[instance]=name;
        for(const p of s.prs){
          const instance=p.identity.provider+'@'+p.identity.host.toLowerCase();
          viewers[instance]??=s.viewer;
          prs.push(p);
        }
        for(const warning of s.sync?.warnings??[])warnings.push('['+c.id+'] '+warning);
      }
      return {schemaVersion:1,viewer:inputs[0].viewer,viewers,asOf:new Date().toISOString(),prs,sync:{sources,warnings}};
    }
  };
}
const credentialHelp={
  github:'Cole um token do GitHub aqui, ou rode gh auth login no terminal.',
  gitlab:'Cole um token do GitLab com a permissão read_api aqui, ou rode glab auth login no terminal.',
  bitbucket:'Cole um token de API da Atlassian e o e-mail da conta aqui, ou defina TWG_BBC_TOKEN e TWG_USER, como no twg.'
};
// Says whether each provider has a credential on this machine. Never returns the credential itself.
export async function credentialStatus({env=process.env,credentials=Object.fromEntries(providerFlags.map(id=>[id,registry[id][0]]))}={}){
  const entries=await Promise.all(providerFlags.map(async id=>{
    try{await credentials[id]({env});return [id,{found:true}];}
    catch{return [id,{found:false,help:credentialHelp[id]}];}
  }));
  return Object.fromEntries(entries);
}
export async function selectConnectors(flags,{env=process.env}={}){
  const selected=providerFlags.filter(id=>flags[id]?.length);
  if(!selected.length)return null;
  if(flags.public&&selected.length>1)throw new Error('O modo --public recebe um login por vez. Escolha só um provedor.');
  const connectors=[];
  for(const id of selected){
    const [credential,create]=registry[id];
    const settings=await credential({publicOnly:flags.public,viewer:flags.viewer,env});
    connectors.push(create({repos:flags[id],...settings,...(flags.limit!==undefined?{maxOpen:Number(flags.limit)}:{})}));
  }
  return connectorGroup(connectors);
}
