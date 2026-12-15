import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {githubConnector,githubRepositoryList,githubCredential} from './connectors/github.mjs';
import {createDashboardServer} from './dashboard.mjs';
import {normalizeSnapshot} from './sources.mjs';
import {inboxSection,workspaceRows} from './workspace.mjs';

const h='a'.repeat(40),read='b'.repeat(40),fork='c'.repeat(40);
const user=(login,type='User')=>({login,type});
const row=(number=7)=>({number, title:'Refinar atualização da fila',state:'open',draft:false,
  user:user('autora'), created_at:'2026-12-01T00:00:00Z', requested_reviewers:[],
  base:{ref:'main',repo:{full_name:'test-org/project'}},head:{sha:h},body:'Unnecessary upstream body'});
const review=(state,commit,who='reviewer')=>({state,commit_id:commit,user:user(who),submitted_at:'2026-12-07T00:00:00Z'});
const reply=(data,opts={})=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json',...opts.headers},status:opts.status??200});
const fixture=(config={})=>{
  const calls=[];
  const fetchImpl=async(url,opts)=>{
    assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.ok(opts.signal);
    const u=new URL(url);
    assert.equal(u.origin,'https://api.github.com');calls.push(u.pathname+u.search);
    if(u.pathname==='/user'){
      assert.equal(opts.headers.Authorization,'Bearer fake-token');
      return reply(user('reviewer'));
    }
    if(u.pathname.endsWith('/pulls'))return reply(config.rows??[row()],{headers:config.listHeaders});
    if(u.pathname.endsWith('/reviews')){
      if(config.reviewsError)return config.reviewsError();
      return reply(config.reviews??[review('CHANGES_REQUESTED',read),{state:'PENDING'}],{headers:config.reviewHeaders});
    }
    if(u.pathname.includes('/compare/'))return reply(config.comparison??{
      status:'ahead',behind_by:0,ahead_by:1,total_commits:1,merge_base_commit:{sha:read},
      commits:[{sha:h,parents:[{sha:read}]}]
    });
    throw new Error('unexpected fixture route');
  };
  return {connector:githubConnector({repos:['Test-Org/Project'],token:'fake-token',fetchImpl,...config.options}),calls};
};
test('GitHub REST connector maps open PRs, releases no credentials or bodies, and proves re-review',async()=>{
  const {connector,calls}=fixture();
  const raw=await connector.read(), data=normalizeSnapshot(raw);
  assert.equal(data.viewer,'reviewer');
  assert.equal(data.prs[0].identity.host,'github.com');
  assert.equal(data.prs[0].webUrl,'https://github.com/test-org/project/pull/7');
  assert.deepEqual(data.prs[0].linearCommits,[read,h]);
  assert.equal(data.prs[0].reviews.length,1);
  const p=workspaceRows(data)[0];
  assert.equal(p.lane,'again');assert.equal(inboxSection(p),'now');
  assert.ok(calls.some(s=>s.includes('/compare/')));
  assert.doesNotMatch(JSON.stringify(raw),/fake-token|Unnecessary upstream body/);
  assert.equal(p.ci,'unknown');
});
test('divergence, gaps and truncated compare results never produce a return',async()=>{
  const comparisons=[
    {status:'diverged',behind_by:1},
    {status:'ahead',behind_by:0,ahead_by:1,total_commits:2,merge_base_commit:{sha:read},commits:[{sha:h,parents:[{sha:read}]}]},
    {status:'ahead',behind_by:0,ahead_by:1,total_commits:1,merge_base_commit:{sha:read},commits:[{sha:h,parents:[{sha:fork}]}]}
  ];
  for(const comparison of comparisons){
    const {connector}=fixture({comparison}), raw=await connector.read();
    assert.ok(raw.sync.warnings.some(s=>s.includes('cadeia de commits')));
    assert.equal(workspaceRows(normalizeSnapshot(raw))[0].lane,'other');
  }
});
test('known review requests survive incomplete history, but an empty or truncated history is not assumed',async()=>{
  const {connector,calls}=fixture({rows:[row(),{...row(8),requested_reviewers:[user('reviewer')]}],reviewHeaders:{
    Link:'<https://example.invalid/never-follow>; rel="next"'
  }, options:{maxReviewPages:2}});
  const raw=await connector.read();
  assert.equal(calls.filter(x=>x.includes('/reviews?')).length,4);
  assert.ok(raw.sync.warnings.some(s=>s.includes('Histórico')));
  const mapped=workspaceRows(normalizeSnapshot(raw));
  assert.equal(mapped.find(p=>p.number===7).pending,false);
  assert.equal(mapped.find(p=>p.number===8).pending,true);
  assert.ok(mapped.every(p=>!p.reviewsComplete));
});
test('rate limit does not return an empty successful snapshot; dismissals do not produce a return',async()=>{
  const limited=fixture({reviewsError:()=>reply({message:'do not surface me'},{status:403,headers:{'X-RateLimit-Remaining':'0'}})});
  await assert.rejects(()=>limited.connector.read(),e=>e.kind==='rate'&&!e.message.includes('surface'));
  const dismissed=fixture({reviews:[review('APPROVED',read),{...review('DISMISSED',read),submitted_at:'2026-12-07T12:00:00Z'}]});
  const raw=await dismissed.connector.read();
  assert.equal(workspaceRows(normalizeSnapshot(raw))[0].lane,'other');
  assert.ok(!dismissed.calls.some(p=>p.includes('/compare/')));
});
test('repo allowlist and public-mode identity are explicit',async()=>{
  assert.deepEqual(githubRepositoryList(['Test-Org/Repo','test-org/repo']),['test-org/repo']);
  for(const bad of ['https://github.com/test/repo','test/..','test/repo?x','test/repo/another','test/repo#7'])assert.throws(()=>githubRepositoryList([bad]));
  const auth=await githubCredential({publicOnly:true,viewer:'someone',env:{DIFFROUND_GITHUB_TOKEN:'should-not-send'}});
  assert.deepEqual(auth,{token:'',publicViewer:'someone'});
  await assert.rejects(()=>githubCredential({publicOnly:true,viewer:'a bad viewer'}),/login/);
});
test('dashboard serves local same-origin reads, collapses refreshes, and does not expose upstream credentials',async t=>{
  const html=await readFile(new URL('demo.html',import.meta.url),'utf8');
  const {connector}=fixture();
  let calls=0,time=0,fail=false;
  const server=createDashboardServer({connector:{id:'github',read:()=>{calls++;if(fail)throw new Error('upstream secret');return connector.read();}},html,now:()=>time,queueOptions:{dir:join(mkdtempSync(join(tmpdir(),'dr-q-')),'queue')}});
  await new Promise((resolve,reject)=>{server.on('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const read=(originHeader=origin)=>fetch(origin+'/api/snapshot',{method:'POST',headers:{Origin:originHeader,'X-DiffRound-Request':'1'}});
  const page=await fetch(origin);
  assert.equal(page.status,200);assert.match(await page.text(),/name="diffround-local"/);
  assert.match(page.headers.get('content-security-policy'),/script-src 'sha256-/);
  assert.equal((await fetch(origin+'/api/snapshot')).status,404);
  assert.equal((await read('https://other.example')).status,403);
  assert.equal((await fetch(origin+'/api/snapshot',{method:'POST',headers:{Origin:origin}})).status,403);
  assert.equal(calls,0);
  const [one,two]=await Promise.all([read(),read()]);
  assert.equal(calls,1);
  for(const res of [one,two]){
    assert.equal(res.status,200);const body=await res.text();
    assert.doesNotMatch(body,/fake-token/);assert.equal(JSON.parse(body).snapshot.prs[0].number,7);
    assert.equal(res.headers.get('cache-control'),'private, no-store');
  }
  assert.equal((await (await read()).json()).cached,true);
  // Atualizar asks for a fresh read and skips the cache, even inside the 30 seconds.
  const fresh=await fetch(origin+'/api/snapshot',{method:'POST',headers:{Origin:origin,'X-DiffRound-Request':'1','X-DiffRound-Fresh':'1'}});
  assert.equal(fresh.status,200);assert.equal((await fresh.json()).cached,false);assert.equal(calls,2);
  assert.equal((await (await read()).json()).cached,true);assert.equal(calls,2);
  time=34000;fail=true;
  const err=await read();assert.equal(err.status,502);
  assert.doesNotMatch(await err.text(),/upstream secret/);
});

test('grouped sources preserve reviewer identity per forge and never replace a provider failure with an empty list',async()=>{
  const {connectorGroup}=await import('./connectors/index.mjs');
  const {connector:github}=fixture(), source=await github.read();
  const other={id:'gitlab',projects:['test-org/project'],async read(){return {
    ...source,viewer:'gl-viewer',prs:source.prs.map(p=>({...p,identity:{...p.identity,provider:'gitlab',host:'gitlab.com'}}))
  };}};
  const combined=connectorGroup([github,other]),raw=await combined.read(),data=normalizeSnapshot(raw);
  assert.equal(combined.id,'connected');assert.equal(raw.sync.sources.length,2);
  assert.equal(data.prs.find(p=>p.identity.provider==='github').viewer,'reviewer');
  assert.equal(data.prs.find(p=>p.identity.provider==='gitlab').viewer,'gl-viewer');
  await assert.rejects(()=>connectorGroup([github,{...other,read:async()=>{throw new Error('connection down');}}]).read(),/connection down/);
});

test('rate-limit messages say when a refresh can work again',async()=>{
  const { retryHint } = await import('./connectors/rate-limit.mjs');
  const now=Date.UTC(2026,11,12,12,0,0);
  const headers=values=>new Headers(values);
  assert.equal(retryHint(headers({'retry-after':'30'}),now),' Tente de novo em cerca de 1 minuto.');
  assert.equal(retryHint(headers({'x-ratelimit-reset':String(now/1000+600)}),now),' Tente de novo em cerca de 10 minutos.');
  assert.equal(retryHint(headers({'ratelimit-reset':String(now/1000+125)}),now),' Tente de novo em cerca de 3 minutos.');
  for(const bad of [{},{'retry-after':'soon'},{'x-ratelimit-reset':String(now/1000-5)},{'retry-after':'999999'}])
    assert.equal(retryHint(headers(bad),now),'');
  assert.equal(retryHint(undefined,now),'');
  const reset=String(Math.floor(Date.now()/1000)+300);
  const limited=githubConnector({repos:['o/r'],token:'t',fetchImpl:async()=>new Response('{}',{status:403,
    headers:{'x-ratelimit-remaining':'0','x-ratelimit-reset':reset}})});
  await assert.rejects(()=>limited.read(),e=>e.kind==='rate'&&/cerca de [45] minutos/.test(e.message));
});
test('your own PRs get CI and merge state; other PRs cost no extra reads',async()=>{
  const {githubCiState,githubMergeState}=await import('./connectors/github.mjs');
  const runs=(...list)=>({total_count:list.length,check_runs:list.map(([status,conclusion])=>({status,conclusion}))});
  assert.equal(githubCiState(runs(['completed','success'],['completed','skipped']),{statuses:[]}),'passed');
  assert.equal(githubCiState(runs(['completed','success']),{statuses:[{state:'failure'}]}),'failed');
  assert.equal(githubCiState(runs(['in_progress',null]),{statuses:[]}),'pending');
  assert.equal(githubCiState({total_count:3,check_runs:[{status:'completed',conclusion:'success'}]},{statuses:[]}),'unknown');
  assert.equal(githubCiState(runs(),{statuses:[]}),'unknown');
  assert.equal(githubMergeState({mergeable:false,mergeable_state:'dirty'}),'conflict');
  assert.equal(githubMergeState({mergeable:true,mergeable_state:'clean'}),'ready');
  assert.equal(githubMergeState({mergeable:null,mergeable_state:'unknown'}),'unknown');
  assert.equal(githubMergeState({mergeable:true,mergeable_state:'blocked'}),'unknown');

  const calls=[];
  const own={...row(9),user:user('reviewer')};
  const fetchImpl=async url=>{
    const u=new URL(url);calls.push(u.pathname);
    if(u.pathname==='/user')return reply(user('reviewer'));
    if(u.pathname.endsWith('/pulls'))return reply([row(),own]);
    if(u.pathname.endsWith('/reviews'))return reply([]);
    if(u.pathname.endsWith('/pulls/9'))return reply({head:{sha:h},mergeable:false,mergeable_state:'dirty'});
    if(u.pathname.endsWith('/check-runs'))return reply(runs(['completed','failure']));
    if(u.pathname.endsWith('/status'))return reply({statuses:[]});
    throw new Error('unexpected fixture route');
  };
  const data=normalizeSnapshot(await githubConnector({repos:['test-org/project'],token:'fake-token',fetchImpl}).read());
  const [theirs,mine]=data.prs;
  assert.equal(mine.merge,'conflict');assert.equal(mine.ci,'failed');
  assert.equal(theirs.merge,'unknown');assert.equal(theirs.ci,'unknown');
  assert.ok(!calls.some(path=>path.endsWith('/pulls/7')||path.includes('/commits/')&&!path.includes('/'+h+'/')));
  assert.equal(calls.filter(path=>path.endsWith('/check-runs')).length,1);
  const step=workspaceRows(data).find(p=>p.number===9).step;
  assert.equal(step.kind,'conflict');
});
