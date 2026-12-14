import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverRepositories, listRepositories } from './connectors/discover.mjs';

const reply=data=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
const watch=routes=>{
  const calls=[];
  return {calls,fetchImpl:async(url,opts)=>{
    assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
    const u=new URL(url);calls.push({url:u,headers:opts.headers});
    for(const [match,data] of routes)if(match(u))return reply(data);
    throw new Error('unexpected route '+u.pathname);
  }};
};

test('GitHub suggestions rank repositories by your PRs and review requests',async()=>{
  const item=repo=>({repository_url:'https://api.github.com/repos/'+repo,title:'not returned',body:'not returned'});
  const {fetchImpl,calls}=watch([
    [u=>u.searchParams.get('q').includes('author:@me'),{items:[item('octo/api'),item('octo/api'),item('octo/web')]}],
    [u=>u.searchParams.get('q').includes('review-requested:@me'),{items:[item('octo/web'),item('octo/web'),item('evil/../x'),{repository_url:'https://example.org/repos/a/b'}]}]
  ]);
  const found=await discoverRepositories('github',{fetchImpl,credential:async()=>({token:'fake-token'})});
  assert.deepEqual(found,[{repo:'octo/web',authored:1,review:2},{repo:'octo/api',authored:2,review:0}]);
  assert.ok(calls.every(c=>c.url.origin==='https://api.github.com'&&c.headers.Authorization==='Bearer fake-token'));
  assert.doesNotMatch(JSON.stringify(found),/not returned|fake-token/);
});

test('GitLab suggestions use your username for review requests',async()=>{
  const {fetchImpl,calls}=watch([
    [u=>u.pathname.endsWith('/user'),{username:'fabio'}],
    [u=>u.searchParams.get('scope')==='created_by_me',[{references:{full:'grupo/sub/app!3'}}]],
    [u=>u.searchParams.get('reviewer_username')==='fabio',[{references:{full:'grupo/sub/app!4'}},{references:{full:'outro/lib!1'}}]]
  ]);
  const found=await discoverRepositories('gitlab',{fetchImpl,credential:async()=>({token:'t'})});
  assert.deepEqual(found,[{repo:'grupo/sub/app',authored:1,review:1},{repo:'outro/lib',authored:0,review:1}]);
  assert.equal(calls.length,3);
});

test('Bitbucket suggestions list the repositories of your open PRs',async()=>{
  const id='{12345678-1234-1234-1234-123456789abc}';
  const {fetchImpl}=watch([
    [u=>u.pathname==='/2.0/user',{uuid:id}],
    [u=>u.pathname==='/2.0/user/workspaces',{values:[{workspace:{slug:'Time'}},{workspace:{slug:'../x'}}]}],
    [u=>u.pathname==='/2.0/workspaces/time/pullrequests/'+encodeURIComponent(id),{values:[{destination:{repository:{full_name:'time/app'}}}]}]
  ]);
  assert.deepEqual(await discoverRepositories('bitbucket',{fetchImpl,credential:async()=>({token:'t',email:''})}),
    [{repo:'time/app',authored:1,review:0}]);
});

test('discovery errors are plain messages and unknown providers are refused',async()=>{
  await assert.rejects(()=>discoverRepositories('svn'),TypeError);
  const fetchImpl=async()=>new Response('{}',{status:401});
  await assert.rejects(()=>discoverRepositories('github',{fetchImpl,credential:async()=>({token:'t'})}),
    e=>e.kind==='auth'&&!/\bt\b/.test(e.message.replace('terminal','')));
});

test('a pasted token is tested by asking the provider whose it is',async()=>{
  const { whoAmI }=await import('./connectors/identity.mjs');
  const seen=[];
  const fetchImpl=async(url,init)=>{seen.push([url,init.headers.Authorization??init.headers['PRIVATE-TOKEN']]);
    if(String(url).includes('gitlab'))return new Response('{}',{status:401});
    return new Response(JSON.stringify(String(url).includes('bitbucket')?{display_name:'Você Demo'}:{login:'octocat'}),{status:200});};
  assert.equal(await whoAmI('github',{token:'ghp_fictional_token',fetchImpl}),'octocat');
  assert.equal(await whoAmI('bitbucket',{token:'ATATT-fictional',email:'voce@exemplo.com',fetchImpl}),'Você Demo');
  await assert.rejects(whoAmI('gitlab',{token:'glpat-fictional',fetchImpl}),/não aceitou/);
  assert.equal(seen[0][0],'https://api.github.com/user');
  assert.equal(seen[0][1],'Bearer ghp_fictional_token');
  assert.match(seen[1][1],/^Basic /);
  await assert.rejects(whoAmI('svn',{token:'x',fetchImpl}),/Escolha/);
});

test('GitHub pick list pages through your repositories and drops archived or odd names',async()=>{
  const page=n=>Array.from({length:100},(_,i)=>({full_name:'octo/r'+n+'-'+i}));
  const {fetchImpl,calls}=watch([
    [u=>u.pathname==='/user/repos'&&u.searchParams.get('page')==='1',page(1)],
    [u=>u.pathname==='/user/repos'&&u.searchParams.get('page')==='2',[{full_name:'Octo/API'},{full_name:'octo/old',archived:true},{full_name:'evil/..'},{full_name:'octo/r1-0'}]]
  ]);
  const found=await listRepositories('github',{fetchImpl,credential:async()=>({token:'t'})});
  assert.equal(found.length,101);
  assert.equal(found.at(-1),'octo/api');
  assert.ok(!found.includes('octo/old'));
  assert.equal(calls.length,2);
  assert.equal(calls[0].url.searchParams.get('affiliation'),'owner,collaborator,organization_member');
});

test('GitLab and Bitbucket pick lists use the projects you are a member of',async()=>{
  const gl=watch([[u=>u.pathname==='/api/v4/projects',[{path_with_namespace:'Grupo/Sub/App'},{path_with_namespace:'x'}]]]);
  assert.deepEqual(await listRepositories('gitlab',{fetchImpl:gl.fetchImpl,credential:async()=>({token:'t'})}),['grupo/sub/app']);
  assert.equal(gl.calls[0].url.searchParams.get('membership'),'true');
  // Bitbucket no longer lists repositories across workspaces, so each workspace is read on its own.
  const bb=watch([[u=>u.pathname==='/2.0/user/workspaces',{values:[{workspace:{slug:'ws'}},{workspace:{slug:'team'}}]}],
    [u=>u.pathname==='/2.0/repositories/ws',{values:[{full_name:'ws/mobile'},{full_name:'bad name/x'}]}],
    [u=>u.pathname==='/2.0/repositories/team',{values:[{full_name:'team/api'}]}]]);
  assert.deepEqual(await listRepositories('bitbucket',{fetchImpl:bb.fetchImpl,credential:async()=>({token:'t'})}),['ws/mobile','team/api']);
  assert.equal(bb.calls[1].url.searchParams.get('role'),'member');
  const denied=async()=>new Response('{}',{status:403});
  await assert.rejects(listRepositories('bitbucket',{fetchImpl:denied,credential:async()=>({token:'t'})}),
    e=>e.kind==='scope'&&/read:workspace:bitbucket/.test(e.message));
  await assert.rejects(listRepositories('svn',{}),TypeError);
});
