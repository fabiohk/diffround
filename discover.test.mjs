import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverRepositories } from './connectors/discover.mjs';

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
    [u=>u.pathname==='/2.0/pullrequests/'+encodeURIComponent(id),{values:[{destination:{repository:{full_name:'time/app'}}}]}]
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
