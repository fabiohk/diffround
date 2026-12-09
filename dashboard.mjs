import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isConnectorError } from './connectors/index.mjs';
import { MAX_SNAPSHOT_BYTES, normalizeSnapshot } from './sources.mjs';

export function createDashboardServer({connector,html,allowedHost='',cacheMs=30000,now=Date.now}) {
  if(!connector?.id||typeof connector.read!=='function')throw new TypeError('Conector inválido.');
  const script=html.match(/<script>([\s\S]+?)<\/script>/)?.[1];
  if(!script)throw new Error('Dashboard não foi compilado.');
  const jsHash=createHash('sha256').update(script.replace(/\r\n?/g,'\n')).digest('base64');
  const page=html.replace('</head>','<meta name="reviewbaton-local" content="enabled">\n</head>');
  let shared=null,cached=null,cachedAt=0;
  const originFor=req=>'http://'+req.headers.host;
  const headers={
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':`default-src 'none'; script-src 'sha256-${jsHash}'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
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
    if(req.url!=='/api/snapshot'||req.method!=='POST'){
      reply(res,404,{error:'Página não encontrada.'});return;
    }
    // Require same-origin initiation. No token ever goes to the browser.
    if(req.headers.origin!==originFor(req)||req.headers['x-reviewbaton-request']!=='1'||
       (req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')||
       req.headers['transfer-encoding']||
       (req.headers['content-length']&&req.headers['content-length']!=='0')){
      reply(res,403,{error:'Atualização aceita somente pela interface local.'});return;
    }
    if(cached&&now()-cachedAt<cacheMs){
      reply(res,200,{...cached,cached:true});return;
    }
    try{
      if(!shared)shared=Promise.resolve().then(async()=>{
        const snapshot=await connector.read();
        normalizeSnapshot(snapshot,connector.id);
        if(Buffer.byteLength(JSON.stringify(snapshot))>MAX_SNAPSHOT_BYTES)throw new Error('Resposta grande demais.');
        cached={snapshot,connector:connector.id};
        cachedAt=now();
        return cached;
      }).finally(()=>{shared=null;});
      reply(res,200,{...await shared,cached:false});
    }catch(e){
      const classified=isConnectorError(e);
      reply(res,classified&&e.kind==='rate'?429:502,{error:classified?e.message:'Não foi possível atualizar a fonte agora.'});
    }
  });
  server.keepAliveTimeout=5000;
  return server;
}

export async function serveDashboard({connector,port=4782,html}) {
  if(!Number.isInteger(port)||port<0||port>65535)throw new Error('Informe uma porta válida.');
  const body=html??await readFile(new URL('demo.html',import.meta.url),'utf8');
  const server=createDashboardServer({connector,html:body});
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});
  }).catch(error=>{
    if(error.code==='EADDRINUSE')throw new Error('A porta está em uso. Escolha outra com --port.');
    throw new Error('Não consegui iniciar o dashboard local.');
  });
  return {server,url:'http://127.0.0.1:'+server.address().port+'/'};
}
