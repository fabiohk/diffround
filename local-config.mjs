import { constants, existsSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { providerFlags, validateProjectRefs } from './connectors/index.mjs';
import { settingName } from './settings.mjs';

const MAX_BYTES=16384;

export const APP_DIR='diffround';
export const LEGACY_APP_DIR='review-baton';

export function configDirectory(env=process.env, platform=process.platform, home=homedir(), exists=existsSync) {
  const name=settingName('CONFIG_DIR',env), override=env[name];
  if(override!==undefined){
    if(!isAbsolute(override))throw new TypeError(name+' deve ser um caminho absoluto.');
    return override;
  }
  const base=platform==='win32'?env.APPDATA:env.XDG_CONFIG_HOME;
  const root=base&&isAbsolute(base)?base:platform==='win32'?join(home,'AppData','Roaming'):join(home,'.config');
  // Keep using a profile created before the rename instead of starting empty.
  const current=join(root,APP_DIR), legacy=join(root,LEGACY_APP_DIR);
  return !exists(current)&&exists(legacy)?legacy:current;
}

function validateConnections(raw) {
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||raw.version!==1||
     Object.keys(raw).some(k=>k!=='version'&&!providerFlags.includes(k)))throw new Error('Formato inválido.');
  return Object.fromEntries(providerFlags.filter(id=>Object.hasOwn(raw,id)).map(id=>[id,validateProjectRefs(id,raw[id])]));
}

export async function readConnections(file=join(configDirectory(),'connections.json')){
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
    return validateConnections(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,size))));
  }catch(e){
    if(e.code==='ENOENT')return {};
    throw new Error('Configuração local de conexões inválida ou inacessível.');
  }finally{await handle?.close();}
}

export async function saveConnection(id,refs,file=join(configDirectory(),'connections.json')){
  if(!providerFlags.includes(id))throw new Error('Escolha github, gitlab ou bitbucket.');
  const normalized=refs===null?null:validateProjectRefs(id,refs);
  const before=await readConnections(file);
  if(normalized===null)delete before[id];
  else before[id]=normalized;
  const content=JSON.stringify({version:1,...before},null,2)+'\n';
  const dir=dirname(file),temp=join(dir,'.connections-'+randomUUID()+'.tmp');
  try{
    await mkdir(dir,{mode:0o700,recursive:true});
    const handle=await open(temp,'wx',0o600);
    try{await handle.writeFile(content);await handle.sync();}
    finally{await handle.close();}
    await rename(temp,file);
  }catch{
    throw new Error('Não consegui gravar as conexões no perfil local.');
  }finally{await rm(temp,{force:true}).catch(()=>{});}
  return before;
}

export async function connectionFlags(values,{read=readConnections}={}){
  if(values.demo&&(values.input||providerFlags.some(id=>values[id]?.length)||values.public||values.viewer||values.limit!==undefined))
    throw new Error('--demo não pode ser combinado com outra fonte.');
  if(values.demo||values.input||values.public||values.viewer||providerFlags.some(id=>values[id]?.length))return values;
  return {...await read(),...values};
}
