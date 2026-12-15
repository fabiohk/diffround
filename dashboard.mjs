import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { recordTrophies, trophyStatus } from './trophy-store.mjs';
import { isConnectorError } from './connectors/index.mjs';
import { identityKey, MAX_SNAPSHOT_BYTES, normalizeSnapshot } from './sources.mjs';
import { MAX_PROMPTS_BYTES, readPrompts, validatePrompts, writePrompts } from './prompts.mjs';

import { workspaceRows } from './workspace.mjs';
import { readQueueMarks, setQueueMark } from './queue-marks.mjs';
import { MAX_TERMINAL_PROMPT, openInTerminal } from './terminal.mjs';

async function requestJson(req,limit){
  const ct=req.headers['content-type']||'',length=req.headers['content-length'];
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(ct))throw Object.assign(new Error('Envie JSON.'),{status:415});
  if(!/^\d+$/.test(length||'')||Number(length)>limit)throw Object.assign(new Error('Requisição grande demais.'),{status:413});
  let size=0;
  const chunks=[];
  for await(const chunk of req){
    size+=chunk.length;
    if(size>limit)throw new Error('Requisição grande demais.');
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
}

export function createDashboardServer({connector,offlineDemo=false,setup=null,html,allowedHost='',cacheMs=30000,now=Date.now,promptOptions,queueOptions,trophyOptions,launchAgent=openInTerminal}) {
  // Trophies live beside the queue marks: the config directory, or the folder a test gives.
  const trophyDir=trophyOptions?.dir??(queueOptions?.dir?dirname(queueOptions.dir):undefined);
  const trophiesFor=async(snapshot,local,took=null)=>{
    const unlocked=await recordTrophies({rows:workspaceRows(snapshot,{local}),took,at:now(),dir:trophyDir});
    return {unlocked:unlocked.map(t=>t.name),trophies:await trophyStatus({dir:trophyDir}).catch(()=>[])};
  };
  const validConnector=c=>!!c?.id&&typeof c.read==='function';
  if(offlineDemo?connector||setup:!(validConnector(connector)||connector==null&&setup))throw new TypeError('Conector inválido.');
  let live=connector??null;
  // After a sign-in, the dashboard reads with the new token at once.
  const activate=async(res,status)=>{
    try{
      live=await setup.connector();
      shared=null;cached=null;cachedNormalized=null;cachedAt=0;
      reply(res,200,{...status,active:!!live});
    }catch(error){
      live=null;
      reply(res,200,{...status,active:false,warning:isConnectorError(error)?error.message:'Não consegui ativar a conexão agora.'});
    }
  };
  const script=html.match(/<script>([\s\S]+?)<\/script>/)?.[1];
  if(!script)throw new Error('Dashboard não foi compilado.');
  const jsHash=createHash('sha256').update(script.replace(/\r\n?/g,'\n')).digest('base64');
  const page=offlineDemo?html:html.replace('</head>','<meta name="diffround-local" content="enabled">\n</head>');
  let shared=null,cached=null,cachedNormalized=null,cachedAt=0;
  const originFor=req=>'http://'+req.headers.host;
  const headers={
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':`default-src 'none'; script-src 'sha256-${jsHash}'; style-src 'unsafe-inline'; connect-src '${offlineDemo?'none':'self'}'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  };
  function reply(res,status,value,type='application/json; charset=utf-8'){
    res.writeHead(status,{...headers,'Content-Type':type});
    res.end(type.startsWith('application/json')?JSON.stringify(value):value);
  }
  const server=createServer({maxHeaderSize:8192,requestTimeout:55000},async(req,res)=>{
    const address=server.address();
    const expected=allowedHost||('127.0.0.1:'+address?.port);
    if(req.headers.host!==expected){
      reply(res,403,{error:'Origem inválida.'});return;
    }
    if(req.method==='GET'&&req.url==='/'){
      reply(res,200,page,'text/html; charset=utf-8');return;
    }
    const routes=['/api/snapshot','/api/prompts/read','/api/prompts/write','/api/queue/read','/api/queue/write','/api/trophies/read','/api/agents/open',...(setup?['/api/connections/read','/api/connections/write','/api/connections/discover','/api/connections/repos','/api/credentials/write','/api/github/device/start','/api/github/device/poll','/api/github/device/cancel']:[])];
    if(offlineDemo||req.method!=='POST'||!routes.includes(req.url)){
      reply(res,404,{error:'Página não encontrada.'});return;
    }
    // Strict same-origin local UI only; no cross-origin headers are returned.
    if(req.headers.origin!==originFor(req)||req.headers['x-diffround-request']!=='1'||
       (req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')||
       req.headers['transfer-encoding']){
      req.resume();reply(res,403,{error:'Atualização aceita somente pela interface local.'});return;
    }
    if(req.url==='/api/prompts/write'){
      const ct=req.headers['content-type']||'',length=req.headers['content-length'];
      if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(ct)){
        req.resume();reply(res,415,{error:'Envie as preferências em JSON.'});return;
      }
      if(!/^\d+$/.test(length||'')||Number(length)>MAX_PROMPTS_BYTES){
        req.resume();reply(res,413,{error:'Preferências grandes demais.'});return;
      }
      let value;
      try{
        let actual=0;
        const chunks=[];
        for await(const chunk of req){
          actual+=chunk.length;
          if(actual>MAX_PROMPTS_BYTES)throw new Error();
          chunks.push(chunk);
        }
        value=validatePrompts(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,actual))));
      }catch(error){
        reply(res,400,{error:error instanceof TypeError&&/^Use texto simples|^Não inclua tokens|^Informe apenas/.test(error.message)?
          error.message:'Preferências inválidas. Use texto simples.'});
        return;
      }
      try{reply(res,200,{prompts:await writePrompts(value,promptOptions)});}
      catch{reply(res,500,{error:'Não consegui salvar as sugestões neste computador.'});}
      return;
    }
    if(req.url==='/api/connections/write'){
      let value;
      try{value=await requestJson(req,4096);}
      catch(error){req.resume();reply(res,error.status||400,{error:error.status?error.message:'Conexão inválida.'});return;}
      if(!value||typeof value!=='object'||Object.keys(value).length!==2||typeof value.provider!=='string'||
         !(value.repos===null||Array.isArray(value.repos)&&value.repos.every(r=>typeof r==='string'))){
        reply(res,400,{error:'Conexão inválida.'});return;
      }
      let status;
      try{status=await setup.save(value.provider,value.repos);}
      catch(error){reply(res,400,{error:error instanceof Error&&error.message.length<200?error.message:'Conexão inválida.'});return;}
      await activate(res,status);
      return;
    }
    if(req.url==='/api/credentials/write'){
      // A pasted token comes in once, is tested with the provider and saved locally; it is never sent back or logged.
      let value;
      try{value=await requestJson(req,8192);}
      catch(error){req.resume();reply(res,error.status||400,{error:error.status?error.message:'Credencial inválida.'});return;}
      const keys=value&&typeof value==='object'?Object.keys(value):[];
      if(!keys.length||keys.some(k=>!['provider','token','email'].includes(k))||typeof value.provider!=='string'||
         !(value.token===null||typeof value.token==='string')||value.email!==undefined&&typeof value.email!=='string'){
        reply(res,400,{error:'Credencial inválida.'});return;
      }
      let status;
      try{status=value.token===null?await setup.signOut(value.provider):await setup.signIn(value.provider,{token:value.token,email:value.email});}
      catch(error){
        const known=error instanceof TypeError||isConnectorError(error)||['DiscoverError','CredentialError'].includes(error?.name);
        reply(res,known?400:502,{error:known&&error.message.length<300?error.message:'Não consegui testar o token agora.'});
        return;
      }
      await activate(res,status);
      return;
    }
    if(req.url.startsWith('/api/github/device/')){
      // "Entrar com GitHub": the server keeps GitHub's device code and the token; the browser sees only the code to type.
      req.resume();
      if(!/^\d*$/.test(req.headers['content-length']||'')||Number(req.headers['content-length']||0)>64){
        reply(res,413,{error:'Requisição grande demais.'});return;
      }
      try{
        if(req.url==='/api/github/device/cancel'){setup.deviceCancel();reply(res,200,{device:{state:'cancelled'}});return;}
        if(req.url==='/api/github/device/start'){reply(res,200,{device:{state:'started',...await setup.deviceStart()}});return;}
        const result=await setup.devicePoll();
        if(result.state!=='done'){reply(res,200,{device:result});return;}
        const {state,...status}=result;
        await activate(res,{...status,device:{state}});
      }catch(error){
        const known=['DeviceFlowError','DiscoverError','CredentialError'].includes(error?.name)||isConnectorError(error);
        reply(res,known?400:502,{error:known&&error.message.length<300?error.message:'Não consegui concluir o login com o GitHub agora.'});
      }
      return;
    }
    // Opens Codex or opencode in a terminal on this computer, in its read-only mode, with the instruction the page shows.
    if(req.url==='/api/agents/open'){
      let value;
      try{value=await requestJson(req,MAX_TERMINAL_PROMPT*4+2048);}
      catch(error){req.resume();reply(res,error.status||400,{error:error.status?error.message:'Pedido inválido.'});return;}
      const keys=value&&typeof value==='object'&&!Array.isArray(value)?Object.keys(value):[];
      if(!keys.every(k=>['target','prompt','dir'].includes(k))||typeof value.target!=='string'||typeof value.prompt!=='string'||
         (value.dir!==undefined&&typeof value.dir!=='string')){
        reply(res,400,{error:'Pedido inválido.'});return;
      }
      try{reply(res,200,await launchAgent(value.target,{prompt:value.prompt,dir:value.dir??''}));}
      catch(error){
        const known=error?.name==='TerminalError';
        reply(res,known?400:500,{error:known&&error.message.length<300?error.message:'Não consegui abrir o terminal.'});
      }
      return;
    }
    if(req.url==='/api/connections/discover'){
      let value;
      try{value=await requestJson(req,512);}
      catch(error){req.resume();reply(res,error.status||400,{error:error.status?error.message:'Pedido inválido.'});return;}
      if(!value||typeof value!=='object'||Object.keys(value).length!==1||typeof value.provider!=='string'){
        reply(res,400,{error:'Pedido inválido.'});return;
      }
      try{reply(res,200,await setup.discover(value.provider));}
      catch(error){
        const known=error instanceof TypeError||isConnectorError(error)||error?.name==='DiscoverError';
        reply(res,known?400:502,{error:known&&error.message.length<300?error.message:'Não consegui buscar sugestões agora.'});
      }
      return;
    }
    if(req.url==='/api/connections/repos'){
      let value;
      try{value=await requestJson(req,512);}
      catch(error){req.resume();reply(res,error.status||400,{error:error.status?error.message:'Pedido inválido.'});return;}
      if(!value||typeof value!=='object'||Object.keys(value).length!==1||typeof value.provider!=='string'){
        reply(res,400,{error:'Pedido inválido.'});return;
      }
      try{reply(res,200,await setup.repositories(value.provider));}
      catch(error){
        const known=error instanceof TypeError||isConnectorError(error)||error?.name==='DiscoverError';
        reply(res,known?400:502,{error:known&&error.message.length<300?error.message:'Não consegui listar os repositórios agora.'});
      }
      return;
    }
    if(req.url==='/api/queue/write'){
      let value;
      try{value=await requestJson(req,4096);}
      catch(error){req.resume();reply(res,error.status||400,{error:error.status?error.message:'Marcação inválida.'});return;}
      if(!value||Object.keys(value).length!==3||typeof value.id!=='string'||
         !['taken','hidden'].includes(value.mark)||typeof value.value!=='boolean'){
        reply(res,400,{error:'Marcação inválida.'});return;
      }
      const snapshot=cachedNormalized;
      const row=snapshot?.prs.find(p=>identityKey(p.identity)===value.id);
      if(!row){reply(res,409,{error:'Atualize a fila antes de marcar esta mudança.'});return;}
      try{
        if(value.mark==='taken'&&value.value){
          const local=await readQueueMarks(snapshot,queueOptions);
          const candidate=workspaceRows(snapshot,{local}).find(p=>p.key===value.id);
          if(!(candidate?.taken||candidate?.pending&&!candidate.hidden)){
            reply(res,409,{error:'A revisão não está disponível na fila Agora.'});return;
          }
        }
        let took=null;
        if(value.mark==='taken'&&value.value){
          const local=await readQueueMarks(snapshot,queueOptions);
          took={local,row:workspaceRows(snapshot,{local}).find(p=>p.key===value.id)};
        }
        await setQueueMark(row,value.mark,value.value,queueOptions);
        const local=await readQueueMarks(snapshot,queueOptions);
        reply(res,200,{local,...(took&&!took.row.taken?await trophiesFor(snapshot,took.local,took.row):{})});
      }catch{reply(res,500,{error:'Não consegui salvar sua fila local.'});}
      return;
    }
    if(req.headers['content-length']&&req.headers['content-length']!=='0'){
      req.resume();reply(res,403,{error:'Atualização aceita somente pela interface local.'});return;
    }
    if(req.url==='/api/prompts/read'){
      try{reply(res,200,{prompts:await readPrompts(promptOptions)});}
      catch{reply(res,500,{error:'Não consegui ler as sugestões neste computador.'});}
      return;
    }
    if(req.url==='/api/connections/read'){
      try{reply(res,200,{...await setup.status(),active:!!live});}
      catch{reply(res,500,{error:'Não consegui ler as conexões deste computador.'});}
      return;
    }
    if(req.url==='/api/trophies/read'){
      try{reply(res,200,{trophies:await trophyStatus({dir:trophyDir})});}
      catch{reply(res,500,{error:'Não consegui ler seus troféus neste computador.'});}
      return;
    }
    if(req.url==='/api/queue/read'){
      if(!cachedNormalized){reply(res,409,{error:'Atualize a fila primeiro.'});return;}
      try{reply(res,200,{local:await readQueueMarks(cachedNormalized,queueOptions)});}
      catch{reply(res,500,{error:'Não consegui ler sua fila local.'});}
      return;
    }
    if(!live){reply(res,409,{error:'Conecte um repositório para ver sua fila.',setup:true});return;}
    try{
      // The Atualizar button asks for a fresh read; the cache only spares the sources from repeated background reads.
      const fresh=req.headers['x-diffround-fresh']==='1';
      if(!fresh&&cached&&now()-cachedAt<cacheMs){
        const local=await readQueueMarks(cachedNormalized,queueOptions);
        reply(res,200,{...cached,cached:true,local,...await trophiesFor(cachedNormalized,local)});return;
      }
      if(!shared)shared=Promise.resolve().then(async()=>{
        const source=live,snapshot=await source.read();
        const normalized=normalizeSnapshot(snapshot,source.id);
        if(Buffer.byteLength(JSON.stringify(snapshot))>MAX_SNAPSHOT_BYTES)throw new Error('Resposta grande demais.');
        cachedNormalized=normalized;
        cached={snapshot,connector:source.id};
        cachedAt=now();
        return cached;
      }).finally(()=>{shared=null;});
      const content=await shared;
      const local=await readQueueMarks(cachedNormalized,queueOptions);
      reply(res,200,{...content,cached:false,local,...await trophiesFor(cachedNormalized,local)});
    }catch(e){
      const classified=isConnectorError(e);
      reply(res,classified&&e.kind==='rate'?429:502,{error:classified?e.message:'Não foi possível atualizar a fonte agora.'});
    }
  });
  server.keepAliveTimeout=5000;
  return server;
}

export async function serveDashboard({connector,offlineDemo=false,setup=null,port=4782,html,promptOptions,queueOptions}) {
  if(!Number.isInteger(port)||port<0||port>65535)throw new Error('Informe uma porta válida.');
  const body=html??await readFile(new URL('demo.html',import.meta.url),'utf8');
  const server=createDashboardServer({connector,offlineDemo,setup,html:body,promptOptions,queueOptions});
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});
  }).catch(error=>{
    if(error.code==='EADDRINUSE')throw new Error('A porta está em uso. Escolha outra com --port.');
    throw new Error('Não consegui iniciar o dashboard local.');
  });
  return {server,url:'http://127.0.0.1:'+server.address().port+'/'};
}
