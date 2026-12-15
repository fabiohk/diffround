import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bitbucketConnector,bitbucketCredential} from './connectors/bitbucket.mjs';
import {normalizeSnapshot} from './sources.mjs';
import {workspaceRows} from './workspace.mjs';

const me='bcbcbcbc-bcbc-bcbc-bcbc-bcbcbcbcbcbc';
const them='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const record={id:23,title:'Add lock-free parsing',state:'OPEN',draft:false,
  author:{uuid:'{'+them+'}',display_name:'ignored'},
  source:{commit:{hash:'f'.repeat(40)}},destination:{branch:{name:'main'},repository:{full_name:'Workspace/Project'}},
  reviewers:[{uuid:'{'+me.toUpperCase()+'}'}],participants:[{approved:true,user:{uuid:'{'+me+'}'}}],
  created_on:'2026-12-08T00:00:00Z',description:'unrelated PR body'};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status});
test('Bitbucket credential selects scoped tokens with email or Bearer, public mode ignores credentials',async()=>{
  const env={DIFFROUND_BITBUCKET_TOKEN:'fake-token',DIFFROUND_BITBUCKET_EMAIL:'owner@example.org'};
  assert.deepEqual(await bitbucketCredential({env}),{token:'fake-token',email:'owner@example.org',publicViewer:''});
  assert.deepEqual(await bitbucketCredential({env,publicOnly:true,viewer:'{'+me.toUpperCase()+'}'}),{token:'',email:'',publicViewer:me});
  await assert.rejects(bitbucketCredential({publicOnly:true,viewer:'plain-name'}),/UUID/);
  assert.throws(()=>bitbucketConnector({repos:['workspace/../project'],publicViewer:me}),/workspace\/repo/);
});
test('Bitbucket GET uses canonical reviewer UUID, no invented review or ancestry from participants',async()=>{
  const paths=[];
  const source=bitbucketConnector({repos:['WORKSPACE/Project'],token:'fake-token',email:'owner@example.org',
    fetchImpl:async(url,opts)=>{
      const u=new URL(url);paths.push(u.pathname);
      assert.equal(u.origin,'https://api.bitbucket.org');
      assert.equal(opts.method,'GET');
      assert.equal(opts.redirect,'error');
      assert.equal(opts.headers.Authorization,'Basic '+Buffer.from('owner@example.org:fake-token').toString('base64'));
      if(u.pathname.endsWith('/user'))return json({uuid:'{'+me+'}'});
      // History the token cannot read leaves reviews unproven instead of guessing them from participants.
      if(/\/pullrequests\/23\//.test(u.pathname))return json({error:{message:'no access'}},403);
      assert.equal(u.searchParams.get('state'),'OPEN');
      assert.match(u.searchParams.get('fields'),/values\.reviewers\.uuid/);
      return json({values:[record],next:'https://not-bitbucket.invalid/untrusted'});
    }});
  const raw=await source.read(),p=workspaceRows(normalizeSnapshot(raw))[0];
  assert.equal(raw.viewer,me);
  assert.equal(raw.prs[0].author,them);
  assert.equal(raw.prs[0].authorLabel,'ignored');
  assert.equal(p.requested,true);assert.equal(p.pending,true);
  assert.equal(p.approved,false);assert.equal(p.reviewsComplete,false);
  assert.equal(p.lane,'other');
  assert.equal(p.ci,'unknown');
  assert.deepEqual(p.linearCommits,[]);
  assert.equal(p.webUrl,'https://bitbucket.org/workspace/project/pull-requests/23');
  assert.ok(raw.sync.warnings.some(w=>w.includes('20 PRs')));
  assert.deepEqual(paths,['/2.0/user','/2.0/repositories/workspace/project/pullrequests',
    '/2.0/repositories/workspace/project/pullrequests/23/activity','/2.0/repositories/workspace/project/pullrequests/23/commits']);
  assert.ok(raw.sync.warnings.some(w=>w.includes('Histórico de revisão incompleto')));
  assert.doesNotMatch(JSON.stringify(raw),/fake-token|owner@example.org|unrelated PR body/);
});
test('public lists do not guess draft nor reviewer visibility, and errors do not become empty success',async()=>{
  const source=bitbucketConnector({repos:['workspace/project'],publicViewer:me,fetchImpl:async(_u,opts)=>{
    assert.ok(!opts.headers.Authorization);
    return json({values:[{...record,draft:undefined,reviewers:undefined}]});
  }});
  const raw=await source.read(), p=workspaceRows(normalizeSnapshot(raw))[0];
  assert.equal(p.draft,null);assert.equal(p.pending,false);assert.equal(p.requested,false);
  assert.match(raw.sync.warnings.join(' '),/lista de revisores/);
  const bad=bitbucketConnector({repos:['workspace/project'],publicViewer:me,fetchImpl:async()=>json({error:{message:'not for logs'}},429)});
  await assert.rejects(bad.read(),e=>e.kind==='rate'&&!e.message.includes('not for logs'));
});

test('Bitbucket falls back to the twg token variables, after any DiffRound token',async()=>{
  const twg={TWG_BBC_TOKEN:'twg-fictional-token',TWG_USER:'owner@example.org'};
  assert.deepEqual(await bitbucketCredential({env:twg}),{token:'twg-fictional-token',email:'owner@example.org',publicViewer:''});
  const both={...twg,DIFFROUND_BITBUCKET_TOKEN:'diffround-token',DIFFROUND_BITBUCKET_EMAIL:'me@example.org'};
  assert.equal((await bitbucketCredential({env:both})).token,'diffround-token');
  await assert.rejects(bitbucketCredential({env:{TWG_BBC_TOKEN:'twg-fictional-token'}}),e=>e.kind==='auth'&&/TWG_USER/.test(e.message));
  await assert.rejects(bitbucketCredential({env:{}}),e=>e.kind==='auth'&&/TWG_BBC_TOKEN/.test(e.message));
});
