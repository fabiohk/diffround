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
export async function selectConnectors(flags){
  const selected=providerFlags.filter(id=>flags[id]?.length);
  if(!selected.length)return null;
  if(flags.public&&selected.length>1)throw new Error('O modo --public recebe um login por vez. Escolha só um provedor.');
  const connectors=[];
  for(const id of selected){
    const [credential,create]=registry[id];
    const settings=await credential({publicOnly:flags.public,viewer:flags.viewer});
    connectors.push(create({repos:flags[id],...settings,...(flags.limit!==undefined?{maxOpen:Number(flags.limit)}:{})}));
  }
  return connectorGroup(connectors);
}
