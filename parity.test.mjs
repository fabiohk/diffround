import assert from 'node:assert/strict';
import {test} from 'node:test';
import {githubConnector} from './connectors/github.mjs';
import {gitlabConnector} from './connectors/gitlab.mjs';
import {bitbucketConnector} from './connectors/bitbucket.mjs';
import {headAt} from './connectors/history.mjs';
import {normalizeSnapshot} from './sources.mjs';
import {workspaceRows} from './workspace.mjs';

// One fictional story per scenario, served the way each provider's API would tell it.
const c1='1'.repeat(40), c2='2'.repeat(40), base='0'.repeat(40);
const at=hour=>'2026-12-10T'+String(hour).padStart(2,'0')+':00:00Z';
const story=extra=>({author:'author',requested:false,reviews:[],ci:null,
  commits:[{sha:c1,parents:[base]},{sha:c2,parents:[c1]}],pushes:[{sha:c1,at:at(1)},{sha:c2,at:at(3)}],head:c2,...extra});
const scenarios={
  'a requested change nobody reviewed is your turn':{model:story({requested:true}),expect:{lane:'first',pending:true}},
  'new commits after your review bring it back':{model:story({reviews:[{by:'me',state:'COMMENTED',at:at(2)}]}),expect:{lane:'again',pending:true}},
  'your approval on the current head takes it off your plate':{model:story({reviews:[{by:'me',state:'APPROVED',at:at(4)}]}),expect:{lane:'other',pending:false,approved:true}},
  'your change request waits for the author':{model:story({reviews:[{by:'me',state:'CHANGES_REQUESTED',at:at(4)}]}),expect:{lane:'author',pending:false}},
  'being asked again after your review is your turn':{model:story({requested:true,reviews:[{by:'me',state:'COMMENTED',at:at(4)}]}),
    expect:{lane:'again',pending:true},skip:['bitbucket']},
  'your own change with failing CI is your move':{model:story({author:'me',ci:'failed'}),expect:{step:'ci'}},
  'your own change approved on the head with green CI is ready':{model:story({author:'me',ci:'passed',
    reviews:[{by:'other',state:'APPROVED',at:at(4)}]}),expect:{step:'ready'}},
  // GitHub and GitLab say a repo with no approval rule can merge; Bitbucket says nothing. The turn must not change.
  'your own change with no review waits even when the provider says it can merge':{model:story({author:'me',ci:'passed',
    mergeable:true}),expect:{step:'waiting',yours:false,reason:'Esperando a primeira revisão.'}}
};
const json=(data,headers={})=>new Response(JSON.stringify(data),{status:200,headers});
const commitOf=(m,r)=>headAt(m.pushes,r.at);

function github(m){
  return async raw=>{
    const url=new URL(raw), path=url.pathname;
    if(path==='/user')return json({login:'me'});
    if(path==='/repos/o/r/pulls')return json([{number:1,title:'Change',state:'open',draft:false,created_at:at(0),
      base:{ref:'main',repo:{full_name:'o/r'}},head:{sha:m.head},user:{login:m.author},
      requested_reviewers:m.requested?[{login:'me'}]:[]}]);
    if(path==='/repos/o/r/pulls/1')return json({head:{sha:m.head},mergeable:m.mergeable?true:null,mergeable_state:m.mergeable?'clean':'unknown'});
    if(path==='/repos/o/r/pulls/1/reviews')return json(m.reviews.map(r=>({state:r.state,submitted_at:r.at,
      user:{login:r.by,type:'User'},commit_id:commitOf(m,r)})));
    if(path.startsWith('/repos/o/r/compare/')){
      const [from]=path.split('/').pop().split('...'), index=m.commits.findIndex(c=>c.sha===from);
      const after=m.commits.slice(index+1);
      return json({status:'ahead',behind_by:0,ahead_by:after.length,total_commits:after.length,merge_base_commit:{sha:from},
        commits:after.map(c=>({sha:c.sha,parents:c.parents.map(sha=>({sha}))}))});
    }
    if(path.endsWith('/check-runs'))return json({total_count:m.ci?1:0,check_runs:m.ci?[{status:'completed',conclusion:m.ci==='failed'?'failure':'success'}]:[]});
    if(path.endsWith('/status'))return json({statuses:[]});
    throw new Error('Unexpected GitHub call '+path);
  };
}
function gitlab(m){
  const note=r=>r.state==='COMMENTED'?{system:false,body:'Looks fine',type:null}:
    {system:true,body:r.state==='APPROVED'?'approved this merge request':'requested changes'};
  return async raw=>{
    const path=new URL(raw).pathname.replace('/api/v4','').replace('/projects/o%2Fr','');
    const page=data=>json(data,{'x-next-page':''});
    if(path==='/user')return json({username:'me'});
    const mr={iid:1,title:'Change',state:'opened',draft:false,sha:m.head,target_branch:'main',author:{username:m.author},
      reviewers:m.requested||m.reviews.some(r=>r.by==='me')?[{username:'me'}]:[],created_at:at(0),
      detailed_merge_status:m.mergeable||m.reviews.some(r=>r.state==='APPROVED')?'mergeable':'not_approved'};
    if(path==='/merge_requests')return page([mr]);
    if(path==='/merge_requests/1')return json({...mr,head_pipeline:m.ci?{sha:m.head,status:m.ci==='failed'?'failed':'success'}:null});
    if(path==='/merge_requests/1/reviewers')return json(mr.reviewers.map(u=>({user:u,state:m.requested?'unreviewed':'reviewed'})));
    if(path==='/merge_requests/1/notes')return page(m.reviews.map((r,i)=>({id:i+1,author:{username:r.by},created_at:r.at,...note(r)})));
    if(path==='/merge_requests/1/versions')return page(m.pushes.toReversed().map((p,i)=>({id:i+1,head_commit_sha:p.sha,created_at:p.at})));
    if(path==='/merge_requests/1/commits')return page(m.commits.toReversed().map(c=>({id:c.sha,parent_ids:c.parents})));
    throw new Error('Unexpected GitLab call '+path);
  };
}
const uuids={me:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',author:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',other:'cccccccc-cccc-cccc-cccc-cccccccccccc'};
const person=name=>({uuid:'{'+uuids[name]+'}',type:'user'});
function bitbucket(m){
  const latest=new Map(m.reviews.map(r=>[r.by,r.state]));
  return async raw=>{
    const path=new URL(raw).pathname;
    if(path==='/2.0/user')return json({uuid:'{'+uuids.me+'}'});
    if(path==='/2.0/repositories/w/r/pullrequests')return json({values:[{id:1,title:'Change',state:'OPEN',draft:false,
      author:person(m.author),created_on:at(0),source:{commit:{hash:m.head.slice(0,12)}},
      destination:{branch:{name:'main'},repository:{full_name:'w/r'}},
      reviewers:m.requested||latest.has('me')?[person('me')]:[],
      participants:[...latest].map(([by,state])=>({user:person(by),approved:state==='APPROVED',
        state:state==='APPROVED'?'approved':state==='CHANGES_REQUESTED'?'changes_requested':null}))}]});
    const route='/2.0/repositories/w/r/pullrequests/1';
    if(path===route+'/activity')return json({values:[
      ...m.pushes.map(p=>({update:{date:p.at,source:{commit:{hash:p.sha.slice(0,12)}}}})),
      ...m.reviews.map(r=>r.state==='COMMENTED'?{comment:{created_on:r.at,user:person(r.by),deleted:false,pending:false}}:
        {[r.state==='APPROVED'?'approval':'changes_requested']:{date:r.at,user:person(r.by)}})].toReversed()});
    if(path===route+'/commits')return json({values:m.commits.toReversed().map(c=>({hash:c.sha,parents:c.parents.map(hash=>({hash}))}))});
    if(path===route+'/statuses')return json({values:m.ci?[{state:m.ci==='failed'?'FAILED':'SUCCESSFUL',commit:{hash:m.head}}]:[]});
    throw new Error('Unexpected Bitbucket call '+path);
  };
}
const providers={
  github:m=>githubConnector({repos:['o/r'],token:'t',fetchImpl:github(m)}),
  gitlab:m=>gitlabConnector({repos:['o/r'],token:'t',fetchImpl:gitlab(m)}),
  bitbucket:m=>bitbucketConnector({repos:['w/r'],token:'t',fetchImpl:bitbucket(m)})
};
for(const [name,{model,expect,skip=[]}] of Object.entries(scenarios))for(const [provider,make] of Object.entries(providers)){
  test(provider+': '+name,{skip:skip.includes(provider)&&'the provider has no way to ask again'},async()=>{
    const raw=await make(model).read();
    const [row]=workspaceRows(normalizeSnapshot(raw,provider+'-test'));
    assert.equal(row.reviewsComplete,true,'history should be complete');
    assert.equal(row.ci,model.author==='me'&&model.ci?model.ci:row.ci);
    if('lane' in expect)assert.equal(row.lane,expect.lane,row.reason);
    if('pending' in expect)assert.equal(row.pending,expect.pending);
    if('approved' in expect)assert.equal(row.approved,expect.approved);
    if('step' in expect)assert.equal(row.step?.kind,expect.step,row.step?.text);
    if('yours' in expect)assert.equal(row.yours,expect.yours);
    if('reason' in expect)assert.equal(row.reason,expect.reason);
  });
}
