import assert from 'node:assert/strict';
import {test} from 'node:test';
import {gitlabConnector,gitlabCredential,gitlabRepositoryList} from './connectors/gitlab.mjs';
import {normalizeSnapshot} from './sources.mjs';
import {inboxSection,workspaceRows} from './workspace.mjs';

const head='a'.repeat(40);
const row=(iid,overrides={})=>({iid,title:'Uma mudança',state:'opened',draft:false,
  sha:head,target_branch:'main',author:{username:'author'},reviewers:[],
  created_at:'2026-12-08T00:00:00Z',description:'not part of normalized payload',...overrides});
const response=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers});
test('GitLab reads bounded MRs, maps explicit review requests and never invents reviews',async()=>{
  const urls=[];
  const fetchImpl=async(raw,opts)=>{
    const url=new URL(raw);urls.push(url);
    assert.equal(url.origin,'https://gitlab.com');
    assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
    assert.equal(opts.headers['PRIVATE-TOKEN'],'test-gitlab-secret');
    if(url.pathname==='/api/v4/user')return response({username:'Reviewer',email:'not part of normalized payload'});
    const mr='/api/v4/projects/group%2Fsubgroup%2Fproject/merge_requests';
    if(url.pathname===mr+'/7/reviewers')return response([{user:{username:'reviewer'},state:'unreviewed'}]);
    if(/\/merge_requests\/\d+\/(reviewers|notes|versions)$/.test(url.pathname))return response([],200,{'x-next-page':''});
    assert.equal(url.pathname,mr);
    assert.equal(url.searchParams.get('scope'),'all');assert.equal(url.searchParams.get('state'),'opened');
    if(url.searchParams.get('page')==='1')return response([
      row(7,{reviewers:[{username:'reviewer'}],head_pipeline:{sha:head,status:'success'}}),
      row(8,{head_pipeline:{sha:'b'.repeat(40),status:'success'}})
    ],200,{link:'<https://not-authorized.invalid/>; rel="next"'});
    return response([row(9,{author:{username:'Reviewer'},draft:true})],200,{'x-next-page':''});
  };
  const adapter=gitlabConnector({repos:['Group/Subgroup/Project'],token:'test-gitlab-secret',fetchImpl,pageSize:2});
  const raw=await adapter.read(), rows=workspaceRows(normalizeSnapshot(raw,'gitlab-live'));
  assert.deepEqual(adapter.projects,['group/subgroup/project']);
  assert.deepEqual(urls.filter(u=>u.pathname.endsWith('/merge_requests')).map(u=>u.searchParams.get('page')),['1','2']);
  assert.equal(raw.viewer,'Reviewer');assert.equal(raw.sync.publicOnly,false);
  assert.equal(raw.prs[0].webUrl,'https://gitlab.com/group/subgroup/project/-/merge_requests/7');
  // Notes and versions are read only for ready MRs; an empty note list is a complete history with no reviews.
  assert.deepEqual(raw.prs.map(p=>[p.number,p.reviewsComplete,p.reviews.length]),[[7,true,0],[8,true,0],[9,false,0]]);
  assert.deepEqual(raw.prs.map(p=>p.reviewers),[['reviewer'],[],[]]);
  assert.equal(inboxSection(rows.find(p=>p.number===7)),'now');
  // Like on GitHub, a ready MR with no review yet is waiting for a first reviewer.
  assert.equal(inboxSection(rows.find(p=>p.number===8)),'now');
  assert.equal(inboxSection(rows.find(p=>p.number===9)),'watch');
  assert.equal(rows.find(p=>p.number===7).ci,'passed');
  assert.equal(rows.find(p=>p.number===8).ci,'unknown');
  assert.doesNotMatch(JSON.stringify(raw),/test-gitlab-secret|not part of normalized payload/);
});
test('GitLab public mode never consults token or user endpoint, and warns about partial lists',async()=>{
  const credentials=await gitlabCredential({publicOnly:true,viewer:'guest',env:{DIFFROUND_GITLAB_TOKEN:'never-use'}});
  assert.deepEqual(credentials,{token:'',publicViewer:'guest'});
  const adapter=gitlabConnector({repos:['a/b'],...credentials,maxOpen:1,fetchImpl:async(raw,opts)=>{
    assert.ok(raw.includes('/merge_requests?'));assert.equal(opts.headers['PRIVATE-TOKEN'],undefined);
    return response([row(1)],200,{'x-next-page':'2'});
  }});
  const raw=await adapter.read();
  assert.ok(raw.sync.warnings.some(w=>w.includes('Lista limitada')));
  assert.equal(raw.sync.publicOnly,true);
});
test('GitLab rejects unsafe project references and reports safe access/rate messages',async()=>{
  for(const invalid of ['https://gitlab.com/a/b','a/../b','a/b?limit=1','a/b%2Fother','a//b','a/b#ref'])
    assert.throws(()=>gitlabRepositoryList([invalid]));
  await assert.rejects(()=>gitlabCredential({env:{}}),e=>e.kind==='auth');
  for(const [status,kind] of [[404,'access'],[429,'rate'],[401,'auth']]){
    const adapter=gitlabConnector({repos:['my/private'],publicViewer:'me',
      fetchImpl:async()=>response({error:'should not display upstream response'},status)});
    await assert.rejects(()=>adapter.read(),e=>e.kind===kind&&!e.message.includes('should not display'));
  }
});
test('GitLab merge status becomes the merge blocker of your own MR',async()=>{
  const {gitlabMergeState}=await import('./connectors/gitlab.mjs');
  assert.equal(gitlabMergeState({has_conflicts:true,detailed_merge_status:'mergeable'}),'conflict');
  assert.equal(gitlabMergeState({detailed_merge_status:'mergeable'}),'ready');
  assert.equal(gitlabMergeState({detailed_merge_status:'not_approved'}),'approvals');
  assert.equal(gitlabMergeState({detailed_merge_status:'requested_changes'}),'changes');
  assert.equal(gitlabMergeState({detailed_merge_status:'something_new'}),'unknown');
  assert.equal(gitlabMergeState({}),'unknown');
});
