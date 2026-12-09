import { constants } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { configDirectory } from './local-config.mjs';
import { identityKey } from './sources.mjs';

const kinds=['taken','hidden'];
function base(row,dir){
  return join(dir,createHash('sha256').update(JSON.stringify([row.viewer,identityKey(row.identity)])).digest('hex'));
}

export async function readQueueMarks(snapshot,{dir=join(configDirectory(),'queue')}={}){
  const rows=snapshot.prs, marks=Object.create(null);
  for(let i=0;i<rows.length;i+=20){
    await Promise.all(rows.slice(i,i+20).map(async row=>{
      const path=base(row,dir), mark={};
      for(const kind of kinds){
        let handle;
        try{
          handle=await open(path+'.'+kind,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
          const info=await handle.stat();
          if(!info.isFile()||info.size!==1||(process.platform!=='win32'&&(info.mode&0o077)))throw new Error('Marca local inválida.');
          const byte=Buffer.alloc(1);
          const {bytesRead}=await handle.read(byte);
          if(bytesRead!==1||byte[0]!==49)throw new Error('Marca local inválida.');
          mark[kind]=true;
        }catch(error){if(error.code!=='ENOENT')throw error;}
        finally{await handle?.close();}
      }
      if(mark.taken||mark.hidden)marks[identityKey(row.identity)]=mark;
    }));
  }
  return marks;
}

export async function setQueueMark(row,kind,value,{dir=join(configDirectory(),'queue')}={}){
  if(!kinds.includes(kind)||typeof value!=='boolean'||!row?.viewer||!row?.identity)throw new Error('Marca local inválida.');
  const file=base(row,dir)+'.'+kind;
  if(!value){await rm(file,{force:true});return;}
  const temp=join(dir,'.'+randomUUID()+'.pending');
  try{
    await mkdir(dir,{mode:0o700,recursive:true});
    const handle=await open(temp,'wx',0o600);
    try{await handle.writeFile('1');await handle.sync();}
    finally{await handle.close();}
    await rename(temp,file);
  }finally{await rm(temp,{force:true}).catch(()=>{});}
}
