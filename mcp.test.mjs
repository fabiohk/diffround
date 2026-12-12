import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable,Writable} from 'node:stream';
import {execFileSync} from 'node:child_process';
import {serveMcp,MAX_MCP_LINE} from './mcp.mjs';
import {demoSnapshot} from './sources.mjs';
import {demo} from './demo.mjs';

const init=(protocolVersion='2025-11-25')=>({jsonrpc:'2.0',id:0,method:'initialize',params:{protocolVersion,capabilities:{},clientInfo:{name:'test',version:'1'}}});
const ready={jsonrpc:'2.0',method:'notifications/initialized'};
const request=(id,method,params)=>({jsonrpc:'2.0',id,method,params});
const call=(id,name,args)=>request(id,'tools/call',{name,arguments:args});
const encode=items=>items.map(x=>JSON.stringify(x)+'\n').join('');
async function exchange(chunks,readSource=async()=>demoSnapshot(demo),readPrompts){
  let out='';
  const output=new Writable({write(chunk,encoding,callback){out+=chunk.toString();callback();}});
  await serveMcp({input:Readable.from(chunks),output,readSource,readPrompts});
  return out.trim().split('\n').filter(Boolean).map(s=>JSON.parse(s));
}
test('negotiates tools-only availability, honors notifications, and does not load a source during discovery',async()=>{
  const r=await exchange([encode([request(1,'server/discover'),init('2025-06-18'),ready,request(2,'tools/list'),request(3,'ping')])],async()=>{throw Error('must not read');});
  assert.equal(r[0].error.code,-32601);
  assert.equal(r[1].result.protocolVersion,'2025-06-18');
  assert.deepEqual(Object.keys(r[1].result.capabilities),['tools']);
  assert.deepEqual(r[2].result.tools.map(t=>t.name),['review_queue','review_context','wait_for_review_round']);
  assert.ok(r[2].result.tools.every(t=>t.annotations.readOnlyHint&&t.annotations.destructiveHint===false));
  assert.deepEqual(r[3].result,{});
});
test('queue and context use the same normalized source and JSON-only framing',async()=>{
  const input=Buffer.from(encode([init(),ready,call(1,'review_queue',{section:'now',limit:1}),call(2,'review_context',{id:'next'})]));
  const r=await exchange([input.subarray(0,15),input.subarray(15,81),input.subarray(81)]);
  const queue=r[1].result.structuredContent;
  const context=r[2].result.structuredContent;
  assert.equal(queue.items.length,1);
  assert.equal(queue.nextOffset,1);
  assert.equal(queue.items[0].id.endsWith('#83'),true);
  assert.equal(context.pullRequest.number,83);
  assert.equal(context.policy.allowRemoteWrites,false);
  assert.deepEqual(context.commitsAfterReview,['b','c']);
  assert.deepEqual(JSON.parse(r[2].result.content[0].text),context);
  assert.equal(context.pullRequest.diff,undefined);
  assert.equal(context.pullRequest.body,undefined);
});
test('source errors are redacted; invalid tools are refused without calling sources',async()=>{
  let calls=0;
  const r=await exchange([encode([request(1,'tools/list'),init('2030-01-01'),ready,
    call(2,'approve',{}),call(3,'review_queue',{limit:500}),call(4,'review_context',{id:'next'})])],
    async()=>{calls++;throw Error('private path SECRET-value');});
  assert.equal(r[0].error.code,-32002);
  assert.equal(r[1].result.protocolVersion,'2025-11-25');
  assert.equal(r[2].error.code,-32602);
  assert.equal(r[3].result.isError,true);
  assert.equal(r[4].result.isError,true);
  assert.equal(calls,1);
  assert.doesNotMatch(JSON.stringify(r),/SECRET-value|private path/);
});
test('oversized, malformed, and partial frames are capped and subsequent lines recover',async()=>{
  const r=await exchange([Buffer.alloc(MAX_MCP_LINE,97),Buffer.from('ZZ\n[bad\n'),
    encode([init(),ready,request(2,'ping')]),'{"partial":']);
  assert.deepEqual(r.map(x=>x.error?.code),[-32700,-32700,undefined,undefined,-32700]);
  assert.equal(r[3].id,2);
});
test('a Node child process interoperates via stdin and stdout',()=>{
  const boot="import {serveMcp} from './mcp.mjs';import {demo} from './demo.mjs';import {demoSnapshot} from './sources.mjs';await serveMcp({readSource:async()=>demoSnapshot(demo)});";
  const stdout=execFileSync(process.execPath,['--input-type=module','-e',boot],{
    input:encode([init(),ready,call('lookup','review_context',{id:'atlas/api#83'})]),encoding:'utf8',timeout:4000});
  const lines=stdout.trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(lines.length,2);
  assert.equal(lines[1].id,'lookup');
  assert.equal(lines[1].result.structuredContent.pullRequest.number,83);
});

test('suggested prompts are opt-in and never executed',async()=>{
  let loads=0;
  const r=await exchange([encode([init(),ready,call(1,'review_context',{id:'next'}),
    call(2,'review_context',{id:'next',mode:'explain'}),
    call(3,'review_context',{id:'next',mode:'execute'})])],
   undefined,async()=>{loads++;return {review:'contexto de revisão',explain:'considere compatibilidade entre versões'};});
  assert.equal(loads,1);
  assert.equal(r[1].result.structuredContent.suggestedPrompt,undefined);
  assert.match(r[2].result.structuredContent.suggestedPrompt,/considere compatibilidade entre versões/);
  assert.equal(r[2].result.structuredContent.policy.invokesAgent,false);
  assert.equal(r[3].result.isError,true);
});
