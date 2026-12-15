// Asks each provider who a token belongs to, so the dashboard can test a pasted token before saving it.
// Only the account name comes back; the token itself is never logged or returned.
import { getJson } from './discover.mjs';

const clean=value=>typeof value==='string'&&value.length>0&&value.length<=100&&!/[\x00-\x1f\x7f-\x9f<>]/.test(value)?value:'';

const lookups={
  async github({token,fetchImpl,signal}){
    const data=await getJson(fetchImpl,'https://api.github.com/user',
      {Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',Authorization:'Bearer '+token},'github',signal);
    return clean(data?.login);
  },
  async gitlab({token,fetchImpl,signal}){
    const data=await getJson(fetchImpl,'https://gitlab.com/api/v4/user',{Accept:'application/json',Authorization:'Bearer '+token},'gitlab',signal);
    return clean(data?.username);
  },
  async bitbucket({token,email,fetchImpl,signal}){
    const data=await getJson(fetchImpl,'https://api.bitbucket.org/2.0/user?fields=username,display_name,uuid',
      {Accept:'application/json',Authorization:email?'Basic '+Buffer.from(email+':'+token).toString('base64'):'Bearer '+token},'bitbucket',signal);
    return clean(data?.username)||clean(data?.display_name);
  }
};

export async function whoAmI(provider,{token,email='',fetchImpl=globalThis.fetch}={}){
  if(!Object.hasOwn(lookups,provider))throw new TypeError('Escolha github, gitlab ou bitbucket.');
  const login=await lookups[provider]({token,email,fetchImpl,signal:AbortSignal.timeout(15000)});
  if(!login)throw Object.assign(new Error('O token funcionou, mas não consegui ler o nome da sua conta.'),{name:'DiscoverError'});
  return login;
}
