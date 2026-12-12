import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getQueue, classify } from './engine.mjs';
import { demoRaw, demoSnapshot, identityKey, normalizeSnapshot } from './sources.mjs';
import { demo } from './demo.mjs';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Script } from 'node:vm';
import { workspaceRows, inView, inboxSection, inboxGroup, nextInboxChange, activityMetrics, releaseChecklist, agentBrief } from './workspace.mjs';

test('fixture classifies bot approvals, reopened reviews, author-owned and excluded states',()=>{
  const by=Object.groupBy(getQueue(demo),p=>p.lane);
  assert.deepEqual(by.first.map(p=>p.number),[84,17,51]);
  assert.deepEqual(by.again.map(p=>p.number),[83,49]);
  assert.deepEqual(by.author.map(p=>p.number),[16]);
  assert.ok(by.other.some(p=>p.number===82));
  assert.ok(by.other.some(p=>p.number===50));
});
test('keeps unconfirmed revisions and incomplete history out',()=>{
  const [initial,,,revised]=demo.prs;
  assert.equal(classify({...revised,linearCommits:['new','c']},demo.viewer).lane,'other');
  assert.equal(classify({...initial,reviewsComplete:false},demo.viewer).lane,'other');
  assert.equal(classify({...initial,author:'DEV-DEMO'},demo.viewer).lane,'other');
  assert.equal(classify({...initial,state:'MERGED'},demo.viewer).lane,'other');
});
test('pending reviews and author comments do not count as human review',()=>{
  const [p]=demo.prs;
  const one={by:p.author,state:'COMMENTED',actorType:'human'};
  const two={by:'someone',state:'PENDING',actorType:'human'};
  assert.equal(classify({...p,reviews:[one,two]},demo.viewer).lane,'first');
});
test('a more recent submitted review on the head supersedes older requested changes',()=>{
  const p=demo.prs.find(p=>p.number===49);
  const later={...p.reviews[0],state:'APPROVED',commit:p.head,at:'2026-12-08T00:00:00Z'};
  assert.equal(classify({...p,reviews:[later,...p.reviews]},demo.viewer).lane,'other');
});
test('CLI accepts combined filters and uses the same rule engine',()=>{
  const run=(...args)=>JSON.parse(execFileSync(process.execPath,['cli.mjs',...args],{encoding:'utf8'}));
  assert.equal(run('next','--json')[0].number,83);
  assert.equal(run('list','--repo','atlas/infra','--lane','author','--json')[0].number,16);
  assert.deepEqual(run('next','--repo','none','--json'),[]);
});
test('the built dashboard runs as one bundle and includes all workspace views',()=>{
  const html=readFileSync(new URL('demo.html',import.meta.url),'utf8');
  const script=html.match(/<script>([\s\S]+)<\/script>/)?.[1];
  assert.ok(script);
  assert.doesNotMatch(html, /<script[^>]*src\s*=|<link[^>]*href\s*=/i);
  assert.doesNotThrow(()=>new Script(script));
  assert.match(html,/Cobertura da release/);
  assert.match(html,/Troféus/);
  assert.match(html,/Pegar próximo/);
  assert.doesNotMatch(html,/<button[^>]*>Métricas|Registrar aprovação local/);
  // Demo progress saved by an older build is dropped, so a new build opens like the README pictures.
  assert.match(script,/x\.v===uiStateVersion/);
  assert.match(script,/\{v:uiStateVersion,round:/);
});
test('harness context is readable JSON and compares only confirmed new commits',()=>{
  const run=target=>JSON.parse(execFileSync(process.execPath,['cli.mjs','context',target],{encoding:'utf8'}));
  const picked=run('atlas/api#83');
  assert.deepEqual(picked,run('next'));
  assert.equal(picked.schemaVersion,1);
  assert.equal(picked.latestUserReview.commit,'a');
  assert.deepEqual(picked.commitsAfterReview,['b','c']);
  assert.deepEqual(picked.policy,{readOnly:true,allowRemoteWrites:false,invokesAgent:false});
  assert.equal(picked.pullRequest.body,undefined);
  assert.equal(picked.pullRequest.diff,undefined);
  assert.deepEqual(run('atlas/infra#16').commitsAfterReview,[]);
  assert.equal(run('atlas/infra#17').commitsAfterReview,null);
});
test('context rejects malformed and missing selectors without emitting JSON',()=>{
  for (const key of ['invalido','atlas/api#999','atlas/api#0']) {
    assert.throws(()=>execFileSync(process.execPath,['cli.mjs','context',key],{stdio:['ignore','pipe','pipe']}),e=>e.status===1 && e.stdout.length===0);
  }
});

test('CLI disambiguates matching GitHub and GitLab IDs and handles unknown review history',()=>{
  const options={encoding:'utf8',stdio:['ignore','pipe','pipe']};
  const call=(...args)=>execFileSync(process.execPath,['cli.mjs',...args,'--input','providers-example.json'],options);
  const rows=JSON.parse(call('list','--json'));
  assert.deepEqual(rows.map(r=>r.identity.provider),['github','gitlab']);
  assert.ok(rows.every(r=>r.lane==='again'));
  assert.equal(JSON.parse(call('list','--origin','gitlab@forge.example.invalid','--json')).length,1);
  assert.throws(()=>call('context','atlas/api#83'),e=>e.status===1 && /ambígua/.test(e.stderr));
  const r=JSON.parse(call('context','gitlab@forge.example.invalid/atlas/api#83'));
  assert.equal(r.generatedFor,'demo-gl');
  assert.equal(r.pullRequest.identity.provider,'gitlab');
  assert.deepEqual(r.commitsAfterReview,['b','c']);
  const unknown=JSON.parse(call('context','custom@git.example.invalid/atlas/api#84'));
  assert.equal(unknown.queue.state,'other');
  assert.equal(unknown.latestUserReview,null);
  assert.equal(unknown.commitsAfterReview,null);
});

test('optional source links do not leak credentials or open a different host',()=>{
  const fixture=JSON.parse(readFileSync(new URL('providers-example.json',import.meta.url),'utf8'));
  const entry=fixture.prs[0];
  for(const webUrl of ['javascript:alert(1)','https://other.example/x','https://u:secret@github.example.invalid/x','https://github.example.invalid/x?token=x']){
    const snapshot=normalizeSnapshot({...fixture,prs:[{...entry,webUrl}]});
    assert.equal(snapshot.prs[0].webUrl,null);
  }
  const webUrl='https://github.example.invalid/atlas/api/pull/83';
  assert.equal(normalizeSnapshot({...fixture,prs:[{...entry,webUrl}]}).prs[0].webUrl,webUrl);
});

test('claim moves first-time review into active and hiding does not alter source',()=>{
  const d=demoSnapshot(demo), pool=workspaceRows(d), initial=pool.find(p=>p.number===84);
  assert.ok(inView(initial,'review'));
  const local={[initial.key]:{taken:true}};
  const taken=workspaceRows(d,{local}).find(p=>p.number===84);
  assert.ok(!inView(taken,'review')&&inView(taken,'active'));
  assert.equal(initial.reviews.length,1);
  local[initial.key].hidden=true;
  const hidden=workspaceRows(d,{local}).find(p=>p.number===84);
  assert.ok(!inView(hidden,'active')&&inView(hidden,'hidden'));
});

test('snapshot refresh returns a PR only with confirmed commit ancestry',()=>{
  const raw=demoRaw(demo), ix=raw.prs.findIndex(p=>p.number===16);
  let row=workspaceRows(normalizeSnapshot(raw)).find(p=>p.number===16);
  assert.equal(row.lane,'author');assert.ok(!inView(row,'review')&&inView(row,'active'));
  raw.prs[ix]={...raw.prs[ix],head:'new',linearCommits:['a','new']};
  row=workspaceRows(normalizeSnapshot(raw)).find(p=>p.number===16);
  assert.equal(row.lane,'again');assert.ok(inView(row,'review'));
  raw.prs[ix].linearCommits=['new'];
  row=workspaceRows(normalizeSnapshot(raw)).find(p=>p.number===16);
  assert.equal(row.lane,'other');
  assert.ok(!inView(row,'review'));
});

test('release reports pending PR, outside commit, failing CI and checks current head',()=>{
  const d=demoSnapshot(demo), release=workspaceRows(d).find(p=>p.release);
  assert.ok(inView(release,'releases'));
  const c=releaseChecklist(release);
  assert.equal(c.covered.length,2);assert.equal(c.total,3);
  assert.deepEqual(c.warnings.map(s=>s.slice(0,4)),['#92 ','Comm','O CI']);
  assert.match(releaseChecklist({...release,release:{...release.release,complete:false}}).warnings[0],/incompleta/);
  assert.ok(!workspaceRows(d,{local:{[release.key]:{approved:{head:'old'}}}}).find(p=>p.release).decision);
  const approved=workspaceRows(d,{local:{[release.key]:{approved:{head:release.head}}}}).find(p=>p.release);
  assert.ok(approved.decision&&inView(approved,'approved'));
  assert.equal(release.approvals.length,0);
});

test('metrics count distinct reviews and CLI consumes the same queue, release and handoff data',()=>{
  const d=demoSnapshot(demo), rows=workspaceRows(d);
  const exec=(...args)=>JSON.parse(execFileSync(process.execPath,['cli.mjs',...args,'--json'],{encoding:'utf8'}));
  assert.deepEqual(exec('review').map(r=>identityKey(r.identity)),rows.filter(r=>inView(r,'review')).map(r=>r.key));
  assert.deepEqual(exec('metrics'),activityMetrics(d,rows));
  assert.equal(exec('releases')[0].release.covered.length,2);
  const r=rows.find(p=>p.number===83), brief=exec('brief',r.key), explain=exec('explain',r.key);
  assert.equal(brief.brief,agentBrief(r));assert.notEqual(brief.brief,explain.brief);
  assert.match(brief.brief,/commits novos/);assert.match(explain.brief,/Explique/);
  assert.equal(brief.context.policy.allowRemoteWrites,false);
});

test('three inbox sections give each change exactly one place',()=>{
  const data=demoSnapshot(demo), rows=workspaceRows(data);
  for(const [id,section,group] of [[83,'now','returning'],[84,'now','first'],[16,'watch','waiting'],
    [86,'now','mine'],[47,'now','mine'],[90,'watch','release'],[14,'archive','approved']]){
    const row=rows.find(p=>p.number===id);
    assert.equal(inboxSection(row),section);
    assert.equal(inboxGroup(row,section),group);
  }
  const target=nextInboxChange(rows), other=nextInboxChange(workspaceRows(data,{local:{[target.key]:{taken:true}}}));
  assert.equal(target.number,83);assert.equal(other.number,49);
  const hidden=workspaceRows(data,{local:{[target.key]:{hidden:true}}}).find(p=>p.key===target.key);
  assert.equal(inboxSection(hidden),'archive');assert.equal(inboxGroup(hidden,'archive'),'hidden');
});
test('CLI inbox next aligns with the dashboard and does not set local progress',()=>{
  const out=(...args)=>JSON.parse(execFileSync(process.execPath,['cli.mjs','inbox',...args,'--json'],{encoding:'utf8'}));
  const target=nextInboxChange(workspaceRows(demoSnapshot(demo)));
  assert.equal(identityKey(out('next').pullRequest.identity),target.key);
  assert.equal(out('next').policy.allowRemoteWrites,false);
  assert.equal(out('next','--repo','atlas/infra').pullRequest.number,17);
  assert.equal(out('next','--repo','nada'),null);
  assert.ok(out('watch').some(p=>p.identity.id==='90'));
});
test('live sources without readyAt still get an age, stale flag and oldest-first order',()=>{
  const live=demoSnapshot({...demo,prs:demo.prs.map(p=>({...p,readyAt:'',createdAt:p.readyAt}))});
  const rows=workspaceRows(live,{sort:'oldest'});
  const original=workspaceRows(demoSnapshot(demo),{sort:'oldest'});
  assert.deepEqual(rows.map(p=>[p.number,p.age]),original.map(p=>[p.number,p.age]));
  assert.ok(rows.every(p=>Number.isInteger(p.age)));
  assert.deepEqual(getQueue(live).map(p=>p.number),getQueue(demoSnapshot(demo)).map(p=>p.number));
  const unknown=demoSnapshot({...demo,prs:demo.prs.map(p=>({...p,readyAt:'',createdAt:''}))});
  assert.ok(workspaceRows(unknown).every(p=>p.age===null));
});
