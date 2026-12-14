// Connection setup for the local dashboard. Repositories are saved in the local profile. A token can come from
// the terminal (gh auth login or environment variables) or be pasted in the dashboard, which tests it and saves it
// in the local profile; the browser never gets a token back.
import { credentialStatus, providerFlags, selectConnectors, validateProjectRefs } from './connectors/index.mjs';
import { readConnections, saveConnection } from './local-config.mjs';
import { discoverRepositories, listRepositories } from './connectors/discover.mjs';
import { whoAmI } from './connectors/identity.mjs';
import { cleanCredential, credentialEnvironment, credentialSource, localCredentialStore } from './credential-store.mjs';
import { DeviceFlowError, githubClientId, pollDeviceFlow, startDeviceFlow } from './connectors/github-device.mjs';

// credentialStore is where saved tokens live: { read(), save(provider, value|null) }. Locally that is a file only you can
// read; a cloud version would pass a server-side store with the same two methods and keep everything else.
export function createSetup({read=readConnections,save=saveConnection,select=selectConnectors,credentials=credentialStatus,
  discover=discoverRepositories,list=listRepositories,credentialStore=localCredentialStore,readSaved=()=>credentialStore.read(),
  store=(id,value)=>credentialStore.save(id,value),identify=whoAmI,base=process.env,
  device={start:startDeviceFlow,poll:pollDeviceFlow},clientId=githubClientId(base),now=Date.now}={}){
  const environment=async()=>{const saved=await readSaved();return {saved,env:credentialEnvironment(saved,base)};};
  // One "Entrar com GitHub" at a time. The device code stays here; the browser only sees the code to type.
  let pending=null;
  return {
    // Suggests repositories with your open PRs or review requests; nothing is saved until you choose.
    async discover(id){
      if(!providerFlags.includes(id))throw new TypeError('Escolha github, gitlab ou bitbucket.');
      const {env}=await environment();
      return {provider:id,suggestions:await discover(id,{env})};
    },
    // The repositories your account can reach, for the pick list; nothing is saved here either.
    async repositories(id){
      if(!providerFlags.includes(id))throw new TypeError('Escolha github, gitlab ou bitbucket.');
      const {env}=await environment();
      return {provider:id,repositories:await list(id,{env})};
    },
    async status(){
      const [connections,{saved,env}]=await Promise.all([read(),environment()]);
      const found=await credentials({env});
      return {githubDevice:!!clientId,providers:providerFlags.map(id=>{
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
    // Starts "Entrar com GitHub": returns the code to type on github.com/login/device.
    async deviceStart(){
      if(!clientId)throw new DeviceFlowError('Entrar com GitHub não está configurado. Defina DIFFROUND_GITHUB_CLIENT_ID ou cole um token.');
      const flow=await device.start({clientId});
      pending={...flow,expiresAt:now()+flow.expiresIn*1000,nextAt:now()+flow.interval*1000};
      return {userCode:flow.userCode,verificationUri:flow.verificationUri,expiresIn:flow.expiresIn,interval:flow.interval};
    },
    // Checks once whether the code was entered; polls GitHub no faster than it allows, whatever the browser does.
    async devicePoll(){
      if(!pending)throw new DeviceFlowError('Nenhum login com o GitHub em andamento. Clique em Entrar com GitHub.');
      const flow=pending;
      if(now()>=flow.expiresAt){pending=null;throw new DeviceFlowError('O código expirou. Clique em Entrar com GitHub de novo.','expired_token');}
      if(now()<flow.nextAt)return {state:'pending',interval:flow.interval};
      flow.nextAt=now()+flow.interval*1000; // a second click while this one waits does not poll again
      let result;
      try{result=await device.poll({clientId,deviceCode:flow.deviceCode});}
      catch(error){if(error?.name==='DeviceFlowError'&&error.code)pending=null;throw error;}
      if(pending!==flow)throw new DeviceFlowError('Este login foi cancelado.');
      if(result.slowDown)flow.interval=result.interval??flow.interval+5;
      if(!result.token){flow.nextAt=now()+flow.interval*1000;return {state:'pending',interval:flow.interval};}
      pending=null;
      const login=await identify('github',{token:result.token});
      await store('github',{token:result.token,login});
      return {...await this.status(),state:'done',login};
    },
    deviceCancel(){pending=null;},
    // Builds the live connector from what is saved, skipping providers without a credential.
    async connector(){
      const [connections,{env}]=await Promise.all([read(),environment()]);
      const found=await credentials({env});
      const usable=Object.fromEntries(providerFlags.filter(id=>connections[id]?.length&&found[id]?.found).map(id=>[id,connections[id]]));
      return Object.keys(usable).length?select(usable,{env}):null;
    }
  };
}
