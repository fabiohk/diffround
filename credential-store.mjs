// Tokens saved from the dashboard. They live in one file under the local profile, readable only by you
// (0600, in a 0700 folder), and never go back to the browser, into a snapshot or into a log.
// A token in the terminal's environment always wins over a saved one.
import { constants } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { configDirectory } from './local-config.mjs';
import { setting } from './settings.mjs';

const MAX_BYTES=16384;
export const credentialProviders=['github','gitlab','bitbucket'];
// The environment names each provider's connector already reads.
const names={github:{token:'GITHUB_TOKEN'},gitlab:{token:'GITLAB_TOKEN'},bitbucket:{token:'BITBUCKET_TOKEN',email:'BITBUCKET_EMAIL'}};

export class CredentialError extends Error {
  constructor(message){super(message);this.name='CredentialError';}
}
const validToken=t=>typeof t==='string'&&t.length>=8&&t.length<=4096&&!/[\s\x00-\x1f\x7f-\x9f]/.test(t);
const validEmail=e=>typeof e==='string'&&e.length<=320&&/^[^@:\s]+@[^@:\s]+\.[^@:\s]+$/.test(e);
const validLogin=l=>typeof l==='string'&&l.length>0&&l.length<=100&&!/[\x00-\x1f\x7f-\x9f<>]/.test(l);

// Checks what the dashboard sends before anything is tested or written.
export function cleanCredential(provider,value){
  if(!credentialProviders.includes(provider))throw new CredentialError('Escolha github, gitlab ou bitbucket.');
  if(!value||typeof value!=='object')throw new CredentialError('Credencial inválida.');
  const token=typeof value.token==='string'?value.token.trim():'';
  if(!validToken(token))throw new CredentialError('Cole o token inteiro, sem espaços.');
  const result={token};
  if(provider==='bitbucket'){
    const email=typeof value.email==='string'?value.email.trim():'';
    if(email&&!validEmail(email))throw new CredentialError('Confira o e-mail da conta Atlassian.');
    if(email)result.email=email;
  }else if(value.email)throw new CredentialError('Só o Bitbucket usa e-mail.');
  return result;
}

function validFile(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||raw.version!==1||
     Object.keys(raw).some(k=>k!=='version'&&!credentialProviders.includes(k)))throw new Error();
  const out={};
  for(const id of credentialProviders){
    if(!Object.hasOwn(raw,id))continue;
    const entry=raw[id];
    if(!entry||typeof entry!=='object'||Object.keys(entry).some(k=>!['token','email','login','savedAt'].includes(k)))throw new Error();
    const clean=cleanCredential(id,{token:entry.token,email:entry.email});
    if(entry.login!==undefined&&!validLogin(entry.login))throw new Error();
    if(entry.savedAt!==undefined&&!Number.isFinite(Date.parse(entry.savedAt)))throw new Error();
    out[id]={...clean,...(entry.login?{login:entry.login}:{}),...(entry.savedAt?{savedAt:entry.savedAt}:{})};
  }
  return out;
}

export const credentialFile=(dir=configDirectory())=>join(dir,'credentials.json');

export async function readCredentials({file=credentialFile()}={}){
  let handle;
  try{
    handle=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size>MAX_BYTES||(process.platform!=='win32'&&(stat.mode&0o077)))throw new Error();
    const buffer=Buffer.alloc(MAX_BYTES+1);
    let size=0;
    while(size<buffer.length){
      const {bytesRead}=await handle.read(buffer,size,buffer.length-size,size);
      if(!bytesRead)break;
      size+=bytesRead;
    }
    if(size>MAX_BYTES)throw new Error();
    return validFile(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,size))));
  }catch(e){
    if(e.code==='ENOENT')return {};
    throw new CredentialError('O arquivo local de tokens (credentials.json) está inválido ou pode ser lido por outros usuários. Apague-o ou rode chmod 600.');
  }finally{await handle?.close();}
}

// Saves one provider's token, or removes it with null. Writes a new file and swaps it in, so a crash never leaves half a token.
export async function saveCredential(provider,value,{file=credentialFile(),now=()=>new Date()}={}){
  if(!credentialProviders.includes(provider))throw new CredentialError('Escolha github, gitlab ou bitbucket.');
  const all=await readCredentials({file});
  if(value===null)delete all[provider];
  else{
    const clean=cleanCredential(provider,value);
    if(value.login!==undefined&&!validLogin(value.login))throw new CredentialError('Conta inválida.');
    all[provider]={...clean,...(value.login?{login:value.login}:{}),savedAt:now().toISOString()};
  }
  const dir=dirname(file),temp=join(dir,'.credentials-'+randomUUID()+'.tmp');
  try{
    await mkdir(dir,{mode:0o700,recursive:true});
    if(!Object.keys(all).length){await rm(file,{force:true});return all;}
    const handle=await open(temp,'wx',0o600);
    try{await handle.writeFile(JSON.stringify({version:1,...all},null,2)+'\n');await handle.sync();}
    finally{await handle.close();}
    await rename(temp,file);
  }catch{
    throw new CredentialError('Não consegui gravar o token no perfil local.');
  }finally{await rm(temp,{force:true}).catch(()=>{});}
  return all;
}

const terminalHas=(provider,env)=>!!setting(names[provider].token,env)?.trim();

// The environment the connectors read: the terminal's own values, plus saved tokens where the terminal has none.
export function credentialEnvironment(saved,base=process.env){
  const env={...base};
  for(const id of credentialProviders){
    const entry=saved?.[id];
    if(!entry||terminalHas(id,base))continue;
    env['DIFFROUND_'+names[id].token]=entry.token;
    if(names[id].email){
      if(entry.email)env['DIFFROUND_'+names[id].email]=entry.email;
      else{delete env['DIFFROUND_'+names[id].email];delete env['REVIEWBATON_'+names[id].email];}
    }
  }
  return env;
}

export async function localEnvironment({file,base=process.env}={}){
  return credentialEnvironment(await readCredentials(file?{file}:{}),base);
}

// Where a provider's credential comes from, without the credential itself.
export function credentialSource(provider,saved,base=process.env){
  if(terminalHas(provider,base))return 'terminal';
  if(saved?.[provider])return 'saved';
  return null;
}

// The store the dashboard uses for saved tokens. Anything with the same read() and save(provider, value|null)
// can take its place, such as a server-side store in a future cloud version.
export const localCredentialStore={read:options=>readCredentials(options),save:(provider,value,options)=>saveCredential(provider,value,options)};
