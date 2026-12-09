import { TextDecoder } from 'node:util';
import pkg from './package.json' with {type:'json'};
import { exportContext } from './context.mjs';
import { identityKey } from './sources.mjs';
import { workspaceRows, inboxSection, nextInboxChange, agentBrief } from './workspace.mjs';

export const MCP_VERSIONS=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
export const MAX_MCP_LINE=64*1024;
const MAX_RESPONSE=256*1024;
const sections=['now','watch','archive'];
const obj=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const idOk=id=>typeof id==='string'||Number.isSafeInteger(id);
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const annotations={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true};
const tools=[
  {name:'review_queue',description:'Read a page of the local review inbox. Returns metadata, not code or diffs.',
    inputSchema:schema({section:{type:'string',enum:sections,default:'now'},offset:{type:'integer',minimum:0,maximum:10000,default:0},
      limit:{type:'integer',minimum:1,maximum:50,default:20}}),annotations},
  {name:'review_context',description:'Read context for the chosen change ID, or use next. Does not run reviews or modify anything.',
    inputSchema:schema({id:{type:'string',minLength:1,maxLength:600},mode:{type:'string',enum:['review','explain']}},['id']),annotations}
];
const argsAllowed=(args,keys)=>obj(args)&&Object.keys(args).every(k=>keys.includes(k));
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const validTarget=id=>typeof id==='string'&&id.length<=600&&
  (id==='next'||/^(?:[a-z0-9-]+@[a-z0-9.:-]+\/)?[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+#[a-z0-9_-]+$/i.test(id));
const toolError=text=>({isError:true,content:[{type:'text',text}]});
const payload=data=>({content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data});

async function* lines(input) {
  let parts=[],bytes=0,oversize=false;
  for await(const chunk of input){
    const b=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
    let start=0;
    while(start<b.length){
      const newline=b.indexOf(10,start);
      const end=newline===-1?b.length:newline;
      if(!oversize){
        const part=b.subarray(start,end);
        bytes+=part.length;
        if(bytes>MAX_MCP_LINE){oversize=true;parts=[];}
        else if(part.length)parts.push(part);
      }
      if(newline<0)break;
      yield oversize ? null : Buffer.concat(parts,bytes);
      parts=[];bytes=0;oversize=false;start=end+1;
    }
  }
  if(oversize||bytes)yield null;
}

async function runTool(name,args,readSource,readPrompts,readLocalMarks) {
  if(name==='review_queue'){
    if(!argsAllowed(args,['section','limit','offset']))return toolError('Argumentos inválidos para review_queue.');
    const {section='now',limit=20,offset=0}=args;
    if(!sections.includes(section)||!integer(limit,1,50)||!integer(offset,0,10000))
      return toolError('Informe uma seção válida, limite de 1 a 50 e deslocamento de 0 a 10000.');
    const data=await readSource();
    const rows=workspaceRows(data,{local:await readLocalMarks?.(data)}).filter(p=>inboxSection(p)===section);
    const items=rows.slice(offset,offset+limit).map(p=>({
      id:p.key,identity:p.identity,section,title:p.title,stack:p.stack,ageDays:p.age,
      ci:p.ci,state:p.lane,reason:p.reason
    }));
    const next=offset+items.length;
    return payload({schemaVersion:1,section,total:rows.length,items,nextOffset:next<rows.length&&next<=10000?next:null});
  }
  if(!argsAllowed(args,['id','mode'])||!validTarget(args.id)||
     (Object.hasOwn(args,'mode')&&!['review','explain'].includes(args.mode)))
    return toolError('Use um ID válido da fila, projeto#123 ou next, e opcionalmente review ou explain como modo.');
  const data=await readSource();
  const rows=workspaceRows(data,{local:await readLocalMarks?.(data)});
  const id=args.id;
  const matches=id==='next'?[nextInboxChange(rows)]:
    rows.filter(p=>identityKey(p.identity)===id||(!id.includes('@')&&(p.repo+'#'+p.number).toLowerCase()===id.toLowerCase()));
  if(matches.length>1)return toolError('ID ambíguo. Use o ID completo da origem.');
  if(!matches[0])return toolError('Nenhuma mudança corresponde a esse ID.');
  const context=exportContext(data,matches[0]);
  if(args.mode){
    const prompts=await readPrompts?.();
    context.suggestedPrompt=agentBrief(matches[0],args.mode,prompts?.[args.mode]??'');
  }
  return payload(context);
}

export async function serveMcp({readSource,readPrompts,readLocalMarks,input=process.stdin,output=process.stdout}) {
  if(typeof readSource!=='function')throw new TypeError('Uma fonte somente leitura é necessária.');
  let phase='new';
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const write=response=>new Promise((resolve,reject)=>{
    let line=JSON.stringify({jsonrpc:'2.0',...response});
    if(Buffer.byteLength(line)>MAX_RESPONSE)line=JSON.stringify({jsonrpc:'2.0',id:response.id,
      result:toolError('Resposta acima do limite. Solicite uma página menor.')});
    output.write(line+'\n',error=>error?reject(error):resolve());
  });
  const fail=(id,code,message)=>write({id,error:{code,message}});
  for await(const frame of lines(input)){
    let msg;
    try {
      if(frame!==null && !frame.length)continue;
      if(frame===null)throw new Error();
      msg=JSON.parse(decoder.decode(frame));
    }catch{await fail(null,-32700,'Parse error or frame too large');continue;}
    const id=msg?.id;
    if(!obj(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||(Object.hasOwn(msg,'id')&&!idOk(id))){
      if(obj(msg)&&msg.jsonrpc==='2.0'&&idOk(id)&&!Object.hasOwn(msg,'method')&&
         (Object.hasOwn(msg,'result')||Object.hasOwn(msg,'error')))continue;
      await fail(idOk(id)?id:null,-32600,'Invalid Request');continue;
    }
    if(!Object.hasOwn(msg,'id')){
      if(msg.method==='notifications/initialized'&&phase==='initializing')phase='ready';
      continue;
    }
    if(msg.method==='ping'){await write({id,result:{}});continue;}
    if(msg.method==='initialize'){
      const version=msg.params?.protocolVersion;
      if(phase!=='new'||typeof version!=='string'||!version.length||version.length>64){
        await fail(id,-32602,'Invalid initialize params');continue;
      }
      phase='initializing';
      await write({id,result:{protocolVersion:MCP_VERSIONS.includes(version)?version:MCP_VERSIONS[0],
        capabilities:{tools:{listChanged:false}},serverInfo:{name:pkg.name,version:pkg.version}}});
      continue;
    }
    if(!['tools/list','tools/call'].includes(msg.method)){
      await fail(id,-32601,'Method not found');continue;
    }
    if(phase!=='ready'){await fail(id,-32002,'Server not initialized');continue;}
    if(msg.method==='tools/list'){
      if(msg.params!==undefined&&(!obj(msg.params)||Object.hasOwn(msg.params,'cursor'))){
        await fail(id,-32602,'Invalid tools/list params');continue;
      }
      await write({id,result:{tools}});continue;
    }
    const name=msg.params?.name;
    if(!obj(msg.params)||!tools.some(t=>t.name===name)){
      await fail(id,-32602,'Unknown or missing tool');continue;
    }
    let result;
    try { result=await runTool(name,Object.hasOwn(msg.params,'arguments')?msg.params.arguments:{},readSource,readPrompts,readLocalMarks); }
    catch {result=toolError('Não foi possível ler a fonte de revisão local.');}
    await write({id,result});
  }
}
