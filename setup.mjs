// Connection setup for the local dashboard. Repositories are saved in the local profile. A token can come from
// the terminal (gh auth login or environment variables) or be pasted in the dashboard, which tests it and saves it
// in the local profile; the browser never gets a token back.
import { credentialStatus, providerFlags, selectConnectors, validateProjectRefs } from './connectors/index.mjs';
import { readConnections, saveConnection } from './local-config.mjs';
import { discoverRepositories } from './connectors/discover.mjs';
import { whoAmI } from './connectors/identity.mjs';
import { cleanCredential, credentialEnvironment, credentialSource, readCredentials, saveCredential } from './credential-store.mjs';

export function createSetup({read=readConnections,save=saveConnection,select=selectConnectors,credentials=credentialStatus,
  discover=discoverRepositories,readSaved=readCredentials,store=saveCredential,identify=whoAmI,base=process.env}={}){
  const environment=async()=>{const saved=await readSaved();return {saved,env:credentialEnvironment(saved,base)};};
  return {
    // Suggests repositories with your open PRs or review requests; nothing is saved until you choose.
    async discover(id){
      if(!providerFlags.includes(id))throw new TypeError('Escolha github, gitlab ou bitbucket.');
      const {env}=await environment();
      return {provider:id,suggestions:await discover(id,{env})};
    },
    async status(){
      const [connections,{saved,env}]=await Promise.all([read(),environment()]);
      const found=await credentials({env});
      return {providers:providerFlags.map(id=>{
        const source=credentialSource(id,saved,base)??(found[id]?.found?'cli':null);
        const credential={...found[id],source,...(source==='saved'&&saved[id].login?{login:saved[id].login}:{})};
        return {id,repos:connections[id]??[],credential};
      })};
    },
    async save(id,repos){
      if(!providerFlags.includes(id))throw new TypeError('Escolha github, gitlab ou bitbucket.');
      if(repos===null)await save(id,null);
      else await save(id,validateProjectRefs(id,repos));
      return this.status();
    },
    // Tests a pasted token against the provider and saves it only if the provider accepts it.
    async signIn(id,value){
      const clean=cleanCredential(id,value);
      const login=await identify(id,clean);
      await store(id,{...clean,login});
      return {...await this.status(),login};
    },
    async signOut(id){
      if(!providerFlags.includes(id))throw new TypeError('Escolha github, gitlab ou bitbucket.');
      await store(id,null);
      return this.status();
    },
    // Builds the live connector from what is saved, skipping providers without a credential.
    async connector(){
      const [connections,{env}]=await Promise.all([read(),environment()]);
      const found=await credentials({env});
      const usable=Object.fromEntries(providerFlags.filter(id=>connections[id]?.length&&found[id]?.found).map(id=>[id,connections[id]]));
      return Object.keys(usable).length?select(usable,{env}):null;
    }
  };
}
