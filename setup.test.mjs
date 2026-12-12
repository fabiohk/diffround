import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDashboardServer } from './dashboard.mjs';
import { createSetup } from './setup.mjs';
import { credentialStatus } from './connectors/index.mjs';
import { readConnections, saveConnection } from './local-config.mjs';
import { demo } from './demo.mjs';
import { demoRaw } from './sources.mjs';

const root=fileURLToPath(new URL('.',import.meta.url));

async function profile(t){
  const dir=await mkdtemp(join(tmpdir(),'diffround-setup-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'connections.json');
  return {read:()=>readConnections(file),save:(id,refs)=>saveConnection(id,refs,file)};
}

test('credential status says only whether a login exists, never the token',async()=>{
  const status=await credentialStatus({credentials:{
    github:async()=>({token:'ghp_secret'}),
    gitlab:async()=>{throw new Error('missing');},
    bitbucket:async()=>{throw new Error('missing');}
  }});
  assert.deepEqual(status.github,{found:true});
  assert.equal(status.gitlab.found,false);
  assert.match(status.gitlab.help,/DIFFROUND_GITLAB_TOKEN/);
  assert.doesNotMatch(JSON.stringify(status),/ghp_secret/);
});

test('setup saves repositories and builds a connector only for providers with a login',async t=>{
  const {read,save}=await profile(t);
  const built=[];
  const setup=createSetup({read,save,
    credentials:async()=>({github:{found:true},gitlab:{found:false,help:'x'},bitbucket:{found:false,help:'y'}}),
    select:async flags=>{built.push(flags);return {id:'github',read:async()=>demoRaw(demo)};}});
  assert.equal(await setup.connector(),null);
  await setup.save('gitlab',['grupo/projeto']);
  assert.equal(await setup.connector(),null,'gitlab has no login yet');
  const status=await setup.save('github',['Octo/Repo']);
  assert.deepEqual(status.providers.find(p=>p.id==='github').repos,['octo/repo']);
  assert.equal((await setup.connector()).id,'github');
  assert.deepEqual(built.at(-1),{github:['octo/repo']});
  await assert.rejects(setup.save('github',['https://github.com/x/y']),/dono\/repo/);
  await assert.rejects(setup.save('svn',['a/b']),/github, gitlab ou bitbucket/);
  await setup.save('github',null);
  assert.equal(await setup.connector(),null);
});

test('dashboard without a connection asks for setup, then reads the queue once a repository is saved',async t=>{
  const {read,save}=await profile(t);
  const setup=createSetup({read,save,
    credentials:async()=>({github:{found:true},gitlab:{found:false,help:'x'},bitbucket:{found:false,help:'y'}}),
    select:async()=>({id:'github',read:async()=>demoRaw(demo)}),
    discover:async id=>id==='github'?[{repo:'octo/repo',authored:2,review:0}]:[]});
  const html=await readFile(join(root,'demo.html'),'utf8');
  const server=createDashboardServer({connector:null,setup,html,queueOptions:{dir:join(tmpdir(),'unused-queue')}});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const call=(path,value,from=origin)=>fetch(origin+path,{method:'POST',
    headers:{Origin:from,'X-DiffRound-Request':'1',...(value?{'Content-Type':'application/json'}:{})},
    ...(value?{body:JSON.stringify(value)}:{})});

  const empty=await call('/api/snapshot');
  assert.equal(empty.status,409);
  assert.equal((await empty.json()).setup,true);
  const status=await (await call('/api/connections/read')).json();
  assert.equal(status.active,false);
  assert.deepEqual(status.providers.map(p=>p.id),['github','gitlab','bitbucket']);

  assert.equal((await call('/api/connections/write',{provider:'github',repos:['a/b']},'https://example.org')).status,403);
  assert.equal((await call('/api/connections/write',{provider:'github'})).status,400);
  const bad=await call('/api/connections/write',{provider:'github',repos:['https://x']});
  assert.equal(bad.status,400);
  assert.match((await bad.json()).error,/sem URL/);

  const suggested=await call('/api/connections/discover',{provider:'github'});
  assert.equal(suggested.status,200);
  assert.deepEqual((await suggested.json()).suggestions,[{repo:'octo/repo',authored:2,review:0}]);
  assert.deepEqual(await read(),{},'suggesting saves nothing');
  assert.equal((await call('/api/connections/discover',{provider:'svn'})).status,400);
  assert.equal((await call('/api/connections/discover',{provider:'github',extra:1})).status,400);
  assert.equal((await call('/api/connections/discover',{provider:'github'},'https://example.org')).status,403);

  const saved=await call('/api/connections/write',{provider:'github',repos:['octo/repo']});
  assert.equal(saved.status,200);
  assert.equal((await saved.json()).active,true);
  assert.deepEqual(await read(),{github:['octo/repo']});
  const queue=await call('/api/snapshot');
  assert.equal(queue.status,200);
  assert.equal((await queue.json()).connector,'github');
});

test('setup routes do not exist in the offline demo or with connectors given on the command line',async t=>{
  const html=await readFile(join(root,'demo.html'),'utf8');
  assert.throws(()=>createDashboardServer({offlineDemo:true,setup:createSetup(),html}),/Conector inválido/);
  const server=createDashboardServer({connector:{id:'github',read:async()=>demoRaw(demo)},html,queueOptions:{dir:join(mkdtempSync(join(tmpdir(),'dr-q-')),'queue')}});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const res=await fetch(origin+'/api/connections/read',{method:'POST',headers:{Origin:origin,'X-DiffRound-Request':'1'}});
  assert.equal(res.status,404);
});

test('the dashboard keeps trophies beside the queue marks and reports new ones',async t=>{
  const html=await readFile(join(root,'demo.html'),'utf8');
  const home=mkdtempSync(join(tmpdir(),'dr-trophies-'));
  const server=createDashboardServer({connector:{id:'github',read:async()=>demoRaw(demo)},html,queueOptions:{dir:join(home,'queue')}});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const call=(path,body)=>fetch(origin+path,{method:'POST',headers:{Origin:origin,'X-DiffRound-Request':'1',...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})}).then(r=>r.json());
  const first=await call('/api/snapshot');
  assert.equal(first.trophies.length,5);
  assert.deepEqual(first.unlocked,[]);
  const take=await call('/api/queue/write',{id:'github@github.example.invalid/atlas/api#83',mark:'taken',value:true});
  assert.ok(take.unlocked.includes('Primeira rodada'));
  assert.ok(take.unlocked.includes('Volta rápida'));
  const again=await call('/api/queue/write',{id:'github@github.example.invalid/atlas/api#83',mark:'taken',value:false});
  assert.equal(again.unlocked,undefined);
  const read=await call('/api/trophies/read');
  assert.ok(read.trophies.find(x=>x.id==='primeira-rodada').unlocked);
  assert.ok(JSON.parse(await readFile(join(home,'trophies.json'),'utf8')).takes.length===1);
});
