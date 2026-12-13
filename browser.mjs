// Opens the local dashboard in the person's browser for `diffround start`. Only the dashboard's own
// http://127.0.0.1 or http://localhost address is ever opened.
import { spawn } from 'node:child_process';

export function browserCommand(url,platform=process.platform){
  if(!/^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}\/?$/.test(url))throw new TypeError('Só abro o endereço local do dashboard.');
  if(platform==='darwin')return ['open',[url]];
  if(platform==='win32')return ['rundll32',['url.dll,FileProtocolHandler',url]];
  return ['xdg-open',[url]];
}

export function openBrowser(url,{platform=process.platform,run=spawn}={}){
  const [command,args]=browserCommand(url,platform);
  return new Promise(resolve=>{
    let child;
    try{child=run(command,args,{stdio:'ignore',detached:true});}catch{resolve(false);return;}
    child.once('error',()=>resolve(false));
    child.once('spawn',()=>{child.unref();resolve(true);});
  });
}
