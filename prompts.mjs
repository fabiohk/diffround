import { constants } from 'node:fs';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

export const MAX_PROMPT_LENGTH=1200;
export const MAX_PROMPTS_BYTES=16*1024;
const empty=()=>({review:'',explain:''});
function configPath({file,env=process.env,home=homedir(),platform=process.platform}={}){
  if(file!==undefined){
    if(typeof file!=='string'||!isAbsolute(file))throw new TypeError('O arquivo de preferências deve usar um caminho absoluto.');
    return file;
  }
  if(env.REVIEWBATON_CONFIG_DIR!==undefined){
    if(!isAbsolute(env.REVIEWBATON_CONFIG_DIR))throw new TypeError('REVIEWBATON_CONFIG_DIR deve usar um caminho absoluto.');
    return join(env.REVIEWBATON_CONFIG_DIR,'prompts.json');
  }
  const location=platform==='win32'?env.APPDATA:env.XDG_CONFIG_HOME;
  const root=location&&isAbsolute(location)?location:platform==='win32'?join(home,'AppData','Roaming'):join(home,'.config');
  return join(root,'review-baton','prompts.json');
}
const looksLikeSecret=/(?:\b(?:gh[pousr]_[\w]{18,}|github_pat_[\w]{18,}|glpat-[\w-]{16,}|xox[baprs]-[\w-]{16,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password|senha|api[_ -]?key|token|secret)\s*[:=]\s*\S{8,})/iu;
export function validatePrompts(value){
  if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).length!==2||
    !Object.hasOwn(value,'review')||!Object.hasOwn(value,'explain'))
    throw new TypeError('Informe apenas as instruções de Revisar e Entender.');
  const result=empty();
  for(const key of ['review','explain']){
    const text=value[key];
    if(typeof text!=='string'||text.length>MAX_PROMPT_LENGTH||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(text))
      throw new TypeError('Use texto simples de até 1.200 caracteres por instrução.');
    if(looksLikeSecret.test(text))throw new TypeError('Não inclua tokens, senhas ou chaves nas instruções.');
    result[key]=text.replace(/\r\n?/g,'\n').trim();
  }
  return result;
}
export async function readPrompts(options){
  const file=configPath(options);
  let fd;
  try{
    fd=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
    const stat=await fd.stat();
    if(!stat.isFile()||stat.size>MAX_PROMPTS_BYTES||(process.platform!=='win32'&&(stat.mode&0o077)))
      throw new Error('Arquivo de preferências inválido ou sem permissões privadas.');
    const buffer=Buffer.alloc(MAX_PROMPTS_BYTES+1);
    let count=0;
    while(count<buffer.length){
      const {bytesRead}=await fd.read(buffer,count,buffer.length-count,count);
      if(!bytesRead)break;
      count+=bytesRead;
    }
    if(count>MAX_PROMPTS_BYTES)throw new Error('Preferências grandes demais.');
    return validatePrompts(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,count))));
  }catch(error){if(error.code==='ENOENT')return empty();throw error;}
  finally{await fd?.close();}
}
export async function writePrompts(value,options){
  const normalized=validatePrompts(value),file=configPath(options),dir=dirname(file);
  const temporary=join(dir,'.prompts-'+randomUUID()+'.tmp');
  await mkdir(dir,{recursive:true,mode:0o700});
  let fd;
  try{
    fd=await open(temporary,'wx',0o600);
    await fd.writeFile(JSON.stringify(normalized,null,2)+'\n','utf8');
    await fd.sync();
    await fd.close();fd=null;
    await rename(temporary,file);
  }finally{
    await fd?.close();
    await unlink(temporary).catch(()=>{});
  }
  return normalized;
}
