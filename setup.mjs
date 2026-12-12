// Connection setup for the local dashboard. Repositories are saved in the local profile;
// credentials stay in the terminal (gh auth login or environment variables) and never reach the browser.
import { credentialStatus, providerFlags, selectConnectors, validateProjectRefs } from './connectors/index.mjs';
import { readConnections, saveConnection } from './local-config.mjs';

export function createSetup({read=readConnections,save=saveConnection,select=selectConnectors,credentials=credentialStatus}={}){
  return {
    async status(){
      const [connections,found]=await Promise.all([read(),credentials()]);
      return {providers:providerFlags.map(id=>({id,repos:connections[id]??[],credential:found[id]}))};
    },
    async save(id,repos){
      if(!providerFlags.includes(id))throw new TypeError('Escolha github, gitlab ou bitbucket.');
      if(repos===null)await save(id,null);
      else await save(id,validateProjectRefs(id,repos));
      return this.status();
    },
    // Builds the live connector from what is saved, skipping providers without a credential.
    async connector(){
      const [connections,found]=await Promise.all([read(),credentials()]);
      const usable=Object.fromEntries(providerFlags.filter(id=>connections[id]?.length&&found[id]?.found).map(id=>[id,connections[id]]));
      return Object.keys(usable).length?select(usable):null;
    }
  };
}
