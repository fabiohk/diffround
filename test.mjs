import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getQueue, classify } from './engine.mjs';
import { demo } from './demo.mjs';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';

test('fixture classifies bot approvals, reopened reviews, author-owned and excluded states',()=>{
  const by=Object.groupBy(getQueue(demo),p=>p.lane);
  assert.deepEqual(by.first.map(p=>p.number),[84,17,51]);
  assert.deepEqual(by.again.map(p=>p.number),[83,49]);
  assert.deepEqual(by.author.map(p=>p.number),[16]);
  assert.deepEqual(by.other.map(p=>p.number),[82,50]);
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
test('offline dashboard renders demo and imports the same multi-provider snapshot as CLI',async()=>{
  const html=readFileSync(new URL('demo.html',import.meta.url),'utf8');
  const match=html.match(/<script>([\s\S]+)<\/script>/);
  assert.ok(match);
  assert.doesNotMatch(html, /<script[^>]*src\s*=|<link[^>]*href\s*=/i);
  class Node {
    constructor(){this.children=[];this.value='';this.handlers={};this.dataset={};}
    addEventListener(name,fn){this.handlers[name]=fn;}
    append(...items){this.children.push(...items);}
    add(item){this.append(item);}
    replaceChildren(){this.children=[];}
    setAttribute(k,v){this[k]=String(v);}
    querySelectorAll(){return this.children;}
  }
  const nodes=Object.fromEntries(['repo','stack','search','lanes','tabs','summary','snapshot','snapshot-status','origin'].map(k=>[k,new Node()]));
  for(const lane of ['all','first','again','author']) {
    const button=new Node(); button.dataset.lane=lane; nodes.tabs.append(button);
  }
  runInNewContext(match[1],{document:{getElementById:id=>nodes[id],createElement:()=>new Node()},Option:class {}});
  assert.equal(nodes.summary.textContent,'6 mudanças nesta visão');
  nodes.tabs.children[2].handlers.click();
  assert.equal(nodes.summary.textContent,'2 mudanças nesta visão');
  assert.equal(nodes.tabs.children[2]['aria-pressed'],'true');
  nodes.repo.value='atlas/api'; nodes.repo.handlers.input();
  assert.equal(nodes.summary.textContent,'1 mudança nesta visão');
  nodes.search.value='ausente'; nodes.search.handlers.input();
  assert.equal(nodes.summary.textContent,'0 mudanças nesta visão');
  const body=readFileSync(new URL('providers-example.json',import.meta.url),'utf8');
  nodes.snapshot.files=[{size:Buffer.byteLength(body),text:async()=>body}];
  await nodes.snapshot.handlers.change();
  assert.equal(nodes.summary.textContent,'2 mudanças nesta visão');
  assert.match(nodes['snapshot-status'].textContent,/importado localmente/);
  nodes.origin.value='gitlab@forge.example.invalid'; nodes.origin.handlers.input();
  assert.equal(nodes.summary.textContent,'1 mudança nesta visão');
  nodes.origin.value=''; nodes.origin.handlers.input();
  nodes.snapshot.files=[{size:4,text:async()=>'{wat'}];
  await nodes.snapshot.handlers.change();
  assert.equal(nodes.summary.textContent,'2 mudanças nesta visão');
  assert.match(nodes['snapshot-status'].textContent,/Não foi possível/);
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
