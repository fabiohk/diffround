#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { open } from 'node:fs/promises';
import { demoSnapshot, identityKey, MAX_SNAPSHOT_BYTES, normalizeSnapshot } from './sources.mjs';
import { demo } from './demo.mjs';
import { lanes, getQueue } from './engine.mjs';
import { exportContext } from './context.mjs';
import { agentTargets, agentFolder, agentLaunch } from './agents.mjs';
import { watchRounds, watchDuration, watchLabels } from './watch.mjs';
import { recordTrophies, trophyStatus } from './trophy-store.mjs';
import { agentBrief, activityMetrics, inboxSection, inView, nextInboxChange, releaseChecklist, workspaceRows } from './workspace.mjs';
import { providerFlags, selectConnectors, validateProjectRefs } from './connectors/index.mjs';
import { serveDashboard } from './dashboard.mjs';
import { connectionFlags, readConnections, saveConnection } from './local-config.mjs';
import { readPrompts, writePrompts } from './prompts.mjs';
import { readQueueMarks, setQueueMark } from './queue-marks.mjs';
import { localEnvironment, saveCredential } from './credential-store.mjs';
const localHelp = '\nConfiguração local: diffround connect <github|gitlab|bitbucket> grupo/repo [grupo/outro]\n     diffround connections [--check] [--json] | disconnect <provedor> | logout <provedor> | discover <provedor> [--json]\n     diffround start (abre o dashboard no navegador) | serve [--demo] | mcp | prompt <show|set|reset> <review|explain> [--file caminho]';
const githubHelp = '\nConectores: --github dono/repo, --gitlab grupo/projeto ou --bitbucket workspace/repo (repetíveis).\nGitHub usa gh auth login e GitLab usa glab auth login; Bitbucket usa credencial local. Um provedor público por vez com --public --viewer IDENTIDADE.\nDashboard: diffround serve --github dono/repo [--port 4782] [--limit 10]';
const help = 'Uso: node cli.mjs [list|next] [--lane first|again|author|other] [--repo atlas/api] [--stack TypeScript] [--query TEXTO] [--origin origem@host] [--json]\n     node cli.mjs inbox [now|watch|archive|next] [--input snapshot.json] [--json]\n     node cli.mjs inbox <take|return|hide|restore> <id|next>\n     node cli.mjs [review|active|approved|releases|mine|metrics] [--repo projeto] [--input snapshot.json] [--json]\n     node cli.mjs [brief|explain|context] <projeto#123|origem@host/projeto#id|next> [--json]; fonte opcional: --input arquivo.json\n     node cli.mjs open <projeto#123|next> [--agent claude-code|claude-desktop|codex|opencode] [--dir /caminho/do/clone] [--explain] [--json]\n     node cli.mjs watch [--once] [--new] [--reviews] [--interval 2m] [--timeout 30m] [--repo projeto] [--json]\n     node cli.mjs trophies [--json]' + localHelp + githubHelp;
const markActions={take:['taken',true],return:['taken',false],hide:['hidden',true],restore:['hidden',false]};
let connection=null;
try {
  const { values:rawValues, positionals } = parseArgs({allowPositionals:true,options:{
    lane:{type:'string'}, repo:{type:'string'}, origin:{type:'string'}, stack:{type:'string'}, query:{type:'string'},
    input:{type:'string'}, github:{type:'string',multiple:true},gitlab:{type:'string',multiple:true},bitbucket:{type:'string',multiple:true},limit:{type:'string'}, public:{type:'boolean'}, viewer:{type:'string'}, port:{type:'string'}, json:{type:'boolean'},agent:{type:'string'},dir:{type:'string'},explain:{type:'boolean'},once:{type:'boolean'},new:{type:'boolean'},reviews:{type:'boolean'},interval:{type:'string'},timeout:{type:'string'},demo:{type:'boolean'},check:{type:'boolean'},file:{type:'string'},help:{type:'boolean'}
  }});
  const [cmd='list'] = positionals;
  if (rawValues.help) console.log(help);
  else if (['connect','connections','disconnect','discover','logout'].includes(cmd)) await manageConnections(positionals,rawValues);
  else if(cmd==='prompt') await managePrompt(positionals,rawValues);
  else if(cmd==='trophies'){
      if(positionals.length!==1||Object.keys(rawValues).some(key=>key!=='json'))throw new Error(help);
      const list=await trophyStatus();
      const won=list.filter(t=>t.unlocked).length;
      console.log(rawValues.json?JSON.stringify({unlocked:won,total:list.length,trophies:list},null,2):
        'Troféus · '+won+' de '+list.length+'\n'+list.map(t=>'\n'+(t.unlocked?'★ ':'☆ ')+t.name+'  '+(t.unlocked?'conquistado em '+
          new Date(t.at).toLocaleDateString('pt-BR'):t.goal>1?t.value+' de '+t.goal:'ainda não')+'\n  '+t.description).join('\n')+
        '\n\nContados só neste computador, a partir da sua fila conectada.');
  }
  else {
    if(rawValues.check||rawValues.file!==undefined||cmd!=='open'&&(rawValues.agent!==undefined||rawValues.dir!==undefined||rawValues.explain)||
      cmd!=='watch'&&['once','new','reviews','interval','timeout'].some(k=>rawValues[k]!==undefined))throw new Error(help);
    const values=await connectionFlags(rawValues);
    const hasSource=providerFlags.some(id=>values[id]?.length);
    if(values.input&&hasSource)throw new Error('Escolha --input ou conectores diretos, nunca os dois.');
    if(!hasSource&&(values.public||values.viewer||values.limit!==undefined))throw new Error('Estas opções exigem um conector.');
    if(values.limit!==undefined&&(!/^\d{1,2}$/.test(values.limit)||Number(values.limit)<1||Number(values.limit)>20))throw new Error('O limite deve ficar entre 1 e 20 mudanças, por repositório.');
    if(values.port!==undefined&&!['serve','start'].includes(cmd))throw new Error('--port é uma opção de serve.');
    const fromProfile=!providerFlags.some(id=>rawValues[id]?.length);
    if(hasSource&&cmd!=='mcp'&&!(['serve','start'].includes(cmd)&&fromProfile))connection=await selectConnectors(values,{env:await localEnvironment()});
    if(cmd==='mcp'){
      if(positionals.length!==1||Object.keys(values).some(key=>![...providerFlags,'public','viewer','limit','input','demo'].includes(key)))throw new Error(help);
      const {serveMcp}=await import('./mcp.mjs');
      await serveMcp({readPrompts,readLocalMarks:data=>hasSource?readQueueMarks(data):{},readSource:async()=>{
        if(!hasSource&&!values.input&&!values.demo)throw new Error('Configure uma conexão local ou escolha --demo.');
        if(hasSource&&!connection)connection=await selectConnectors(values,{env:await localEnvironment()});
        return loadSource(values.input);
      }});
    }else if(cmd==='serve'||cmd==='start'){
      if(positionals.length!==1||Object.keys(values).some(key=>![...providerFlags,'public','viewer','port','limit','demo'].includes(key)))throw new Error(help);
      // Without --demo the dashboard can also set up connections, so it starts even with none saved.
      const setup=!values.demo&&fromProfile?(await import('./setup.mjs')).createSetup():null;
      if(setup)connection=await setup.connector();
      if(values.port!==undefined&&!/^\d{1,5}$/.test(values.port))throw new Error('Informe uma porta válida.');
      const {url}=await serveDashboard({connector:connection,offlineDemo:values.demo,setup,port:values.port===undefined?4782:Number(values.port)});
      console.log('DiffRound · abra '+url);
      // start = serve + open the browser, so getting going is one command.
      if(cmd==='start'){
        const {openBrowser}=await import('./browser.mjs');
        if(!await openBrowser(url))console.log('Não consegui abrir o navegador. Copie o endereço acima.');
        else if(setup&&!connection)console.log('Clique em Conexões para entrar no GitHub, GitLab ou Bitbucket.');
      }
    } else if (['context','brief','explain','open'].includes(cmd)) {
      const [, target] = positionals;
      if (positionals.length !== 2 || !(target==='next' || /^(?:[a-z0-9-]+@[a-z0-9.:-]+\/)?[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+#[a-z0-9_-]+$/i.test(target??''))) throw new Error('Informe projeto#123, origem@host/projeto#id ou next.');
      if (Object.keys(values).some(key=>![...providerFlags,'json','input','public','viewer','limit','demo',...(cmd==='open'?['agent','dir','explain']:[])].includes(key))) throw new Error('Filtros de fila não se aplicam a este comando.');
      if (values.agent!==undefined&&!Object.hasOwn(agentTargets,values.agent)) throw new Error('Agente: '+Object.keys(agentTargets).join(', ')+'.');
      if (values.dir!==undefined&&!agentFolder(values.dir)) throw new Error('--dir precisa ser o caminho completo da pasta do repositório.');
      const data = await loadSource(values.input);
      const queue = workspaceRows(data,{local:await localMarks(data)});
      const matches=target==='next' ? [nextInboxChange(queue)] :
        queue.filter(p=>identityKey(p.identity)===target || (!target.includes('@') &&
          (p.repo+'#'+p.number).toLowerCase()===target.toLowerCase()));
      if (matches.length>1) throw new Error('Seleção ambígua. Informe origem@host/projeto#id.');
      const pr=matches[0];
      if (!pr) throw new Error('Nenhum PR encontrado para esse contexto.');
      if(cmd==='context') console.log(JSON.stringify(exportContext(data, pr),null,2));
      else if(cmd==='open'){
        const mode=values.explain?'explain':'review', {provider,host,project}=pr.identity;
        const prompt=agentBrief(pr,mode,(await readPrompts())[mode]);
        const launches=(values.agent?[values.agent]:Object.keys(agentTargets)).map(id=>agentLaunch(id,{prompt,dir:values.dir??'',repo:project,
          provider:provider==='github'&&host==='github.com'?'github':provider}));
        console.log(values.json?JSON.stringify({id:identityKey(pr.identity),mode,agents:launches},null,2):
          identityKey(pr.identity)+' · '+(mode==='review'?'revisar':'entender')+'\n'+launches.map(l=>'\n'+l.name+
            (l.link?'\n  Link: '+l.link:'')+(l.command?'\n  Comando: '+l.command:'')+(l.note?'\n  '+l.note:'')).join('\n')+
          '\n\nNada foi executado. Os links só preenchem a instrução; os comandos abrem o agente em modo de leitura ou de plano.');
      }
      else {
        const mode=cmd==='explain'?'explain':'review';
        const brief=agentBrief(pr,mode,(await readPrompts())[mode]);
        console.log(values.json?JSON.stringify({brief, context:exportContext(data,pr)},null,2):brief);
      }
    } else if (cmd==='watch') {
      if(positionals.length!==1||Object.keys(values).some(key=>![...providerFlags,'json','input','public','viewer','limit','demo','repo',
        'once','new','reviews','interval','timeout'].includes(key)))throw new Error(help);
      const intervalMs=values.interval===undefined?120_000:watchDuration(values.interval);
      if(intervalMs===null||intervalMs<30_000||intervalMs>3_600_000)throw new Error('--interval vai de 30s a 1h, como 90, 2m ou 15m.');
      const timeoutMs=values.timeout===undefined?0:watchDuration(values.timeout);
      if(timeoutMs===null||values.timeout!==undefined&&(timeoutMs<1000||timeoutMs>86_400_000))throw new Error('--timeout vai de 1s a 24h, como 30m ou 2h.');
      const prompts=await readPrompts();
      const controller=new AbortController();
      process.once('SIGINT',()=>controller.abort());
      const minutes=ms=>ms%60_000?Math.round(ms/1000)+' s':ms/60_000+' min';
      if(!values.json)console.error('Esperando a próxima rodada de revisão'+(values.new?'':', começando pelo que já está em Agora')+
        '. Confere a cada '+minutes(intervalMs)+'. Ctrl+C para parar.');
      const result=await watchRounds({intervalMs,timeoutMs,once:values.once,fresh:values.new,reviews:values.reviews,signal:controller.signal,
        read:async()=>{
          const data=await loadSource(values.input),local=await localMarks(data);
          if(connection)for(const t of await recordTrophies({rows:workspaceRows(data,{local})}))console.error('Troféu conquistado: '+t.name+'.');
          return workspaceRows(data,{repo:values.repo,local});
        },
        onError:(error,failures)=>console.error((values.json?'':'Não consegui ler as origens agora ('+failures+'ª vez seguida). Tento de novo em instantes. ')+
          (error?.message??error)),
        onRound:({token,group,p})=>{
          const id=identityKey(p.identity);
          if(values.json)console.log(JSON.stringify({event:'round',at:new Date().toISOString(),id,round:token,group,title:p.title,head:p.head??null,
            reason:p.reason??null,ci:p.ci,...(group==='mine'?{authorStep:{kind:p.step.kind,text:p.step.text}}:{brief:agentBrief(p,'review',prompts.review)})}));
          else console.log((process.stdout.isTTY?new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})+'  ':'')+watchLabels[group]+'  '+id+'  '+p.title+
            '\n  '+(group==='mine'?p.step.text:'diffround open '+id));
        }});
      if(result.status==='timeout'){
        process.exitCode=2;
        console.log(values.json?JSON.stringify({event:'timeout',at:new Date().toISOString()}):'Nenhuma rodada nova no tempo pedido.');
      }
    } else if (cmd==='inbox') {
      const section=positionals[1]??'now';
      const action=Object.hasOwn(markActions,section);
      if((action?positionals.length!==3:positionals.length>2)||values.lane||
         !action&&!['now','watch','archive','next'].includes(section))throw new Error(help);
      if(action&&!connection)throw new Error('Conecte um provedor antes de marcar a fila local.');
      const data=await loadSource(values.input);
      const rows=workspaceRows(data,{...values,local:await localMarks(data)});
      if(action){
        const target=positionals[2];
        const matching=target==='next'&&section==='take'?[nextInboxChange(rows)]:rows.filter(p=>
          p.key===target||!target.includes('@')&&(p.repo+'#'+p.number).toLowerCase()===target.toLowerCase());
        if(matching.length>1)throw new Error('Seleção ambígua. Informe origem@host/projeto#id.');
        const row=matching[0];
        if(!row)throw new Error('Nenhuma mudança corresponde a esse ID.');
        if(section==='take'&&!(row.taken||row.pending&&!row.hidden))throw new Error('A revisão não está disponível na fila Agora.');
        const [prop,value]=markActions[section];
        const unlocked=section==='take'&&!row.taken?await recordTrophies({rows,took:row}):[];
        await setQueueMark(row,prop,value);
        if(!values.json)for(const t of unlocked)console.error('Troféu conquistado: '+t.name+'. '+t.description);
        console.log(values.json?JSON.stringify({id:row.key,action:section}):row.key+' · '+{
          take:'Em acompanhamento',return:'Devolvida',hide:'Ocultada',restore:'Restaurada'}[section]);
      }else if(section==='next'){
        if(connection)await recordTrophies({rows});
        const next=nextInboxChange(rows);
        console.log(values.json?JSON.stringify(next?exportContext(data,next):null,null,2):
          next?identityKey(next.identity)+'  '+next.title:'Nada para revisar.');
      }else{
        if(connection)await recordTrophies({rows});
        const selected=rows.filter(p=>inboxSection(p)===section);
        console.log(values.json?JSON.stringify(selected.map(p=>({identity:p.identity,title:p.title,section,ci:p.ci,
          ...(p.step?{authorStep:{kind:p.step.kind,yours:p.step.yours,text:p.step.text}}:{})})),null,2):
          selected.length?selected.map(p=>identityKey(p.identity)+'  '+p.title+(p.step?'\n  Seu PR · '+p.step.text:'')).join('\n'):'Nenhuma mudança nesta visão.');
      }
    } else if (['review','active','approved','releases','mine','metrics'].includes(cmd)) {
      if (positionals.length!==1 || values.lane) throw new Error(help);
      const data=await loadSource(values.input);
      const rows=workspaceRows(data,{...values,local:await localMarks(data)});
      if(cmd==='metrics'){
        const m=activityMetrics(data,rows);
        console.log(values.json?JSON.stringify(m,null,2):[m.recent,...m.weeks].map(r=>r.label+' · '+r.opened+' abertos · '+r.reviewed+' revisados').join('\n'));
      }else{
        const selected=rows.filter(p=>inView(p,cmd));
        const summary=selected.map(p=>({identity:p.identity,number:p.number,title:p.title,state:p.lane,ci:p.ci,
          ...(p.step?{authorStep:{kind:p.step.kind,yours:p.step.yours,text:p.step.text}}:{}),
          approvals:p.approvals?.length??null, size:p.size, release:releaseChecklist(p)}));
        console.log(values.json?JSON.stringify(summary,null,2):summary.length?summary.map(p=>identityKey(p.identity)+'  '+p.title+' · CI: '+p.ci+
          (p.release?' · '+p.release.covered.length+'/'+p.release.total+' cobertas':'')+(p.authorStep?' · '+p.authorStep.text:'')).join('\n'):'Nenhuma mudança nesta seleção.');
      }
    } else {
      if (positionals.length>1 || !['list','next'].includes(cmd)) throw new Error(help);
      if (values.lane && !Object.hasOwn(lanes, values.lane)) throw new Error('Fila inválida. '+help);
      const all = getQueue(await loadSource(values.input), values).filter(p => values.lane || p.lane !== 'other');
      const priority = {again:0,first:1,author:2,other:3};
      const sorted = [...all].sort((a,b) => priority[a.lane]-priority[b.lane]);
      const pick = cmd === 'next' ? sorted.filter(p=> values.lane || ['again','first'].includes(p.lane)).slice(0,1) : sorted;
      if(values.json) console.log(JSON.stringify(pick.map(({reviews, linearCommits, ...pr})=>pr),null,2));
      else console.log(pick.length ? pick.map(p => `${p.repo} #${p.number}  ${p.title}\n  ${lanes[p.lane]} · ${p.reason}`).join('\n') : 'Nenhuma mudança nesta seleção.');
    }
  }
} catch(e) { console.error(e.message); process.exitCode=1; }

async function localMarks(data){return connection?readQueueMarks(data):{};}

async function manageConnections([cmd,id,...refs],values){
  if(cmd==='connections'){
    if(id!==undefined||Object.keys(values).some(k=>!['check','json'].includes(k)))throw new Error(help);
    const saved=await readConnections();
    const rows=await Promise.all(providerFlags.map(async provider=>{
      const projects=saved[provider]??[];
      const row={provider,repositories:projects,status:projects.length?'configured':'not_configured'};
      if(values.check&&projects.length){
        try{
          const connector=await selectConnectors({[provider]:projects,limit:'1'},{env:await localEnvironment()});
          await connector.read();
          row.status='connected';
        }catch(e){row.status='error';row.error=e.message;}
      }
      return row;
    }));
    const labels={configured:'salvo (não testado)',connected:'leitura verificada',not_configured:'sem repositórios',error:'não conectou'};
    console.log(values.json?JSON.stringify(rows,null,2):rows.map(row=>row.provider+': '+labels[row.status]+
      (row.repositories.length?' · '+row.repositories.join(', '):'')+(row.error?' · '+row.error:'')).join('\n'));
    if(rows.some(row=>row.status==='error'))process.exitCode=1;
    return;
  }
  if(cmd==='discover'){
    if(refs.length||!providerFlags.includes(id)||Object.keys(values).some(k=>k!=='json'))throw new Error(help);
    const {discoverRepositories}=await import('./connectors/discover.mjs');
    const found=await discoverRepositories(id,{env:await localEnvironment()});
    if(values.json){console.log(JSON.stringify(found,null,2));return;}
    if(!found.length){console.log(id+': nenhum PR aberto seu ou pedido de revisão encontrado.');return;}
    const count=(n,one,many)=>n?n+' '+(n===1?one:many):'';
    console.log(found.map(r=>r.repo+'  '+[count(r.authored,'PR seu','PRs seus'),count(r.review,'pedido de revisão','pedidos de revisão')]
      .filter(Boolean).join(' · ')).join('\n'));
    console.log('\nPara acompanhar: diffround connect '+id+' '+found.slice(0,5).map(r=>r.repo).join(' '));
    return;
  }
  if(Object.keys(values).length||!providerFlags.includes(id))throw new Error(help);
  if(cmd==='logout'){
    if(refs.length)throw new Error(help);
    await saveCredential(id,null);
    console.log(id+': token salvo pelo dashboard apagado deste computador. Os repositórios continuam salvos.');
    return;
  }
  if(cmd==='disconnect'){
    if(refs.length)throw new Error(help);
    await saveConnection(id,null);
    console.log(id+': removido deste perfil local. O token não foi alterado; para apagar um token salvo, use diffround logout '+id+'.');
    return;
  }
  const projects=validateProjectRefs(id,refs);
  const connector=await selectConnectors({[id]:projects,limit:'1'},{env:await localEnvironment()});
  const snapshot=await connector.read();
  normalizeSnapshot(snapshot,id+'-live');
  await saveConnection(id,projects);
  console.log(id+': leitura verificada em '+projects.join(', ')+'.');
  console.log('Abra o painel com diffround serve ou veja a fila com diffround inbox.');
}

async function managePrompt([,action,mode,...rest],values){
  if(rest.length||!['show','set','reset'].includes(action)||!['review','explain'].includes(mode)||
     Object.keys(values).some(k=>k!=='file')||(action==='set')!==(typeof values.file==='string'))throw new Error(help);
  const prompts=await readPrompts();
  if(action==='show'){console.log(prompts[mode]);return;}
  let guidance='';
  if(action==='set'){
    const read=await open(values.file,'r');
    try{
      const stat=await read.stat();
      if(!stat.isFile()||stat.size>4800)throw new Error('O texto deve ser um arquivo local de até 1.200 caracteres.');
      const bytes=Buffer.alloc(4801);
      const {bytesRead}=await read.read(bytes);
      if(bytesRead>4800)throw new Error('O texto deve ser um arquivo local de até 1.200 caracteres.');
      guidance=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,bytesRead)).trim();
    }finally{await read.close();}
  }
  await writePrompts({...prompts,[mode]:guidance});
  console.log('Orientações '+(guidance?'salvas':'restauradas')+' no perfil local.');
}

async function loadSource(file) {
  if(connection){
    const raw=await connection.read();
    for(const warning of raw.sync?.warnings??[])console.error(warning);
    return normalizeSnapshot(raw,connection.id+'-live');
  }
  if (!file) return demoSnapshot(demo);
  let handle;
  try {
    handle=await open(file,'r');
    const stat=await handle.stat();
    if (!stat.isFile() || stat.size > MAX_SNAPSHOT_BYTES) throw new Error();
    const data=await handle.readFile();
    if (data.length > MAX_SNAPSHOT_BYTES) throw new Error();
    return normalizeSnapshot(JSON.parse(data.toString('utf8')));
  } catch(e) {
    if (/^Snapshot|^Identidade/.test(e.message)) throw e;
    throw new Error('O snapshot deve ser um arquivo JSON local de até 5 MiB.');
  } finally {
    await handle?.close();
  }
}
