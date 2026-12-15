import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readConnections, saveConnection, connectionFlags } from './local-config.mjs';
import { createDashboardServer } from './dashboard.mjs';
import { demoRaw, normalizeSnapshot } from './sources.mjs';
import { demo } from './demo.mjs';
import { nextInboxChange, workspaceRows } from './workspace.mjs';
import { readQueueMarks, setQueueMark } from './queue-marks.mjs';
const run=promisify(execFile);
const root=import.meta.dirname;

async function temp(t){
  const dir=await mkdtemp(join(tmpdir(),'diffround-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
test('connection profile persists provider choices, never credentials; explicit source overrides it',async t=>{
  const dir=await temp(t),file=join(dir,'connections.json');
  assert.deepEqual(await readConnections(file),{});
  await saveConnection('github',['Org/Repo','org/repo'],file);
  await saveConnection('gitlab',['Group/Nested/Name'],file);
  await saveConnection('bitbucket',['Space/Repo'],file);
  const read=()=>readConnections(file);
  assert.deepEqual(await read(),{github:['org/repo'],gitlab:['group/nested/name'],bitbucket:['space/repo']});
  if(process.platform!=='win32')assert.equal((await stat(file)).mode&0o777,0o600);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file))),['version','github','gitlab','bitbucket']);
  assert.deepEqual(await connectionFlags({input:'s.json'},{read}),{input:'s.json'});
  assert.deepEqual(await connectionFlags({demo:true},{read}),{demo:true});
  assert.deepEqual(await connectionFlags({github:['o/r']},{read}),{github:['o/r']});
  await assert.rejects(connectionFlags({demo:true,input:'s.json'},{read}),/não pode/);
  await assert.rejects(saveConnection('gitlab',['https://gitlab.com/o/r'],file));
  await saveConnection('bitbucket',null,file);
  assert.equal((await read()).bitbucket,undefined);
  if(process.platform!=='win32'){
    const link=join(dir,'link.json');
    await symlink(file,link);
    await assert.rejects(readConnections(link),/inválida/);
  }
});

test('real CLI persists three validated connections and uses them without flags; failed update preserves selection',async t=>{
  const dir=await temp(t),fake=join(dir,'fetch.mjs');
  await writeFile(fake,`
globalThis.fetch=async (input,options)=>{
 const u=new URL(input);
 if(options.method!=='GET')throw Error('write');
 const ok=(o,status=200)=>new Response(JSON.stringify(o),{status,headers:{'x-next-page':''}});
 if(u.host==='api.github.com'){
   if(options.headers.Authorization!=='Bearer fake-gh')return ok({},401);
   if(u.pathname==='/user')return ok({login:'viewer'});
   if(u.pathname.includes('/org/inaccessible/'))return ok({},404);
   if(u.pathname.endsWith('/reviews'))return ok([]);
   if(u.pathname==='/repos/org/repo/pulls')return ok([{number:7,state:'open',title:'Review requested',draft:false,
      base:{repo:{full_name:'org/repo'},ref:'main'},head:{sha:'a'.repeat(40)},user:{login:'author'},requested_reviewers:[{login:'viewer'}]}]);
 }
 if(u.host==='gitlab.com'&&options.headers.Authorization==='Bearer fake-gl'){
   if(u.pathname==='/api/v4/user')return ok({username:'viewer'});
   if(u.pathname.endsWith('/merge_requests'))return ok([]);
 }
 if(u.host==='api.bitbucket.org'&&options.headers.Authorization==='Bearer fake-bb'){
   if(u.pathname==='/2.0/user')return ok({uuid:'{11111111-1111-1111-1111-111111111111}'});
   if(u.pathname.endsWith('/pullrequests'))return ok({values:[]});
 }
 return ok({},500);
};
`);
  const env={...process.env,DIFFROUND_CONFIG_DIR:dir,DIFFROUND_GITHUB_TOKEN:'fake-gh',
    DIFFROUND_GITLAB_TOKEN:'fake-gl',DIFFROUND_BITBUCKET_TOKEN:'fake-bb',DIFFROUND_BITBUCKET_EMAIL:''};
  const cli=(...args)=>run(process.execPath,['--import',fake,join(root,'cli.mjs'),...args],{env});
  for(const [id,ref] of [['github','org/repo'],['gitlab','team/project'],['bitbucket','work/repo']])await cli('connect',id,ref);
  const status=JSON.parse((await cli('connections','--check','--json')).stdout);
  assert.deepEqual(status.map(x=>x.status),['connected','connected','connected']);
  await assert.rejects(cli('connect','github','org/inaccessible'));
  const now=JSON.parse((await cli('inbox','now','--json')).stdout);
  assert.equal(now[0].title,'Review requested');
  assert(!JSON.stringify(await readConnections(join(dir,'connections.json'))).includes('fake'));
  await cli('inbox','take','next');
  assert.equal(JSON.parse((await cli('inbox','now','--json')).stdout).length,0);
  assert.equal(JSON.parse((await cli('inbox','watch','--json')).stdout)[0].title,'Review requested');
  await cli('inbox','return','org/repo#7');
  assert.equal(JSON.parse((await cli('inbox','now','--json')).stdout).length,1);
});

test('dashboard uses private cross-process marks and refuses a cross-origin or unknown mutation',async t=>{
  const dir=await temp(t),raw=demoRaw(demo),data=normalizeSnapshot(raw,'github');
  const row=nextInboxChange(workspaceRows(data)),queueOptions={dir:join(dir,'queue')};
  const connector={id:'github',read:async()=>raw};
  const html=await readFile(join(root,'demo.html'),'utf8');
  const server=createDashboardServer({connector,html,queueOptions});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const call=(path,value,originOverride=origin)=>fetch(origin+path,{method:'POST',
    headers:{Origin:originOverride,'X-DiffRound-Request':'1',...(value?{'Content-Type':'application/json'}:{})},
    ...(value?{body:JSON.stringify(value)}:{})});
  const mutation={id:row.key,mark:'taken',value:true};
  assert.equal((await call('/api/queue/write',mutation,'https://example.org')).status,403);
  assert.equal((await call('/api/queue/write',mutation)).status,409);
  assert.deepEqual((await (await call('/api/snapshot')).json()).local,{});
  await setQueueMark(row,'taken',true,queueOptions);
  assert.equal((await (await call('/api/queue/read')).json()).local[row.key].taken,true);
  assert.equal((await (await call('/api/snapshot')).json()).local[row.key].taken,true);
  const changed=await call('/api/queue/write',{...mutation,value:false});
  assert.equal(changed.status,200);
  assert.deepEqual({...await readQueueMarks(data,queueOptions)},{});
  await setQueueMark(row,'hidden',true,queueOptions);
  const changedViewer={...data,prs:data.prs.map(x=>({...x,viewer:'different-viewer'}))};
  assert.deepEqual({...await readQueueMarks(changedViewer,queueOptions)},{});
});

test('serve --demo opens the static dashboard without reading the connected profile',async t=>{
  const inaccessible=join(root,'package.json');
  const env={...process.env};
  for(const key of Object.keys(env))if(key.endsWith('_CONFIG_DIR'))delete env[key];
  env.XDG_CONFIG_HOME=inaccessible;
  env.APPDATA=inaccessible;
  const worker=spawn(process.execPath,['cli.mjs','serve','--demo','--port','0'],{cwd:root,env});
  t.after(()=>worker.kill());
  const origin=await new Promise((resolve,reject)=>{
    let stdout='',stderr='';
    const timeout=setTimeout(()=>reject(new Error('A demo não iniciou. '+stderr)),5000);
    const finish=(fn,value)=>{clearTimeout(timeout);fn(value);};
    worker.once('error',err=>finish(reject,err));
    worker.once('exit',code=>finish(reject,new Error('Saída da demo: '+code+' '+stderr)));
    worker.stderr.on('data',chunk=>stderr+=chunk);
    worker.stdout.on('data',chunk=>{
      stdout+=chunk;
      const match=stdout.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if(match)finish(resolve,match[0]);
    });
  });
  const response=await fetch(origin);
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-security-policy'),/connect-src 'none'/);
  const html=await response.text();
  assert.match(html,/<title>DiffRound/);
  assert.doesNotMatch(html,/<meta name="[^"]+-local" content="enabled"/);
  for(const path of ['api/snapshot','api/prompts/write','api/queue/write']){
    const result=await fetch(new URL(path,origin),{method:'POST',headers:{origin:new URL(origin).origin}});
    assert.equal(result.status,404);
    await result.json();
  }
  await assert.rejects(run(process.execPath,['cli.mjs','serve','--demo','--github','o/r'],{cwd:root,env}),
    /--demo não pode ser combinado/);
});

test('DIFFROUND_* settings win and the pre-rename names and profile still work',async t=>{
  const { setting, settingName } = await import('./settings.mjs');
  const { configDirectory } = await import('./local-config.mjs');
  assert.equal(setting('GITHUB_TOKEN',{DIFFROUND_GITHUB_TOKEN:'new',REVIEWBATON_GITHUB_TOKEN:'old'}),'new');
  assert.equal(setting('GITHUB_TOKEN',{REVIEWBATON_GITHUB_TOKEN:'old'}),'old');
  assert.equal(setting('GITHUB_TOKEN',{DIFFROUND_GITHUB_TOKEN:'',REVIEWBATON_GITHUB_TOKEN:'old'}),'');
  assert.equal(setting('GITHUB_TOKEN',{}),undefined);
  assert.equal(settingName('CONFIG_DIR',{REVIEWBATON_CONFIG_DIR:'/x'}),'REVIEWBATON_CONFIG_DIR');
  assert.equal(settingName('CONFIG_DIR',{}),'DIFFROUND_CONFIG_DIR');

  assert.equal(configDirectory({DIFFROUND_CONFIG_DIR:'/a',REVIEWBATON_CONFIG_DIR:'/b'}),'/a');
  assert.equal(configDirectory({REVIEWBATON_CONFIG_DIR:'/b'}),'/b');
  assert.throws(()=>configDirectory({REVIEWBATON_CONFIG_DIR:'relative'}),/REVIEWBATON_CONFIG_DIR deve ser um caminho absoluto/);

  const home=await mkdtemp(join(tmpdir(),'diffround-home-'));
  t.after(()=>rm(home,{recursive:true,force:true}));
  const env={XDG_CONFIG_HOME:join(home,'.config')};
  assert.equal(configDirectory(env,'linux',home),join(home,'.config','diffround'));
  await mkdir(join(home,'.config','review-baton'),{recursive:true});
  assert.equal(configDirectory(env,'linux',home),join(home,'.config','review-baton'));
  await mkdir(join(home,'.config','diffround'));
  assert.equal(configDirectory(env,'linux',home),join(home,'.config','diffround'));
  assert.equal(configDirectory({APPDATA:'C:\\Users\\x\\AppData\\Roaming'},'win32',home,()=>false).endsWith('diffround'),true);
});
