#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { open } from 'node:fs/promises';
import { demoSnapshot, identityKey, MAX_SNAPSHOT_BYTES, normalizeSnapshot } from './sources.mjs';
import { demo } from './demo.mjs';
import { lanes, getQueue } from './engine.mjs';
import { exportContext } from './context.mjs';
import { agentBrief, activityMetrics, inboxSection, inView, nextInboxChange, releaseChecklist, workspaceRows } from './workspace.mjs';
import { providerFlags, selectConnectors } from './connectors/index.mjs';
import { serveDashboard } from './dashboard.mjs';
const githubHelp = '\nConectores: --github dono/repo, --gitlab grupo/projeto ou --bitbucket workspace/repo (repetíveis).\nGitHub usa gh auth login; demais usam credencial local. Um provedor público por vez com --public --viewer IDENTIDADE.\nDashboard: review-baton serve --github dono/repo [--port 4782] [--limit 10]';
const help = 'Uso: node cli.mjs [list|next] [--lane first|again|author|other] [--repo atlas/api] [--stack TypeScript] [--query TEXTO] [--origin origem@host] [--json]\n     node cli.mjs inbox [now|watch|archive|next] [--input snapshot.json] [--json]\n     node cli.mjs [review|active|approved|releases|mine|metrics] [--repo projeto] [--input snapshot.json] [--json]\n     node cli.mjs [brief|explain|context] <projeto#123|origem@host/projeto#id|next> [--json]; fonte opcional: --input arquivo.json' + githubHelp;
let connection=null;
try {
  const { values, positionals } = parseArgs({allowPositionals:true,options:{
    lane:{type:'string'}, repo:{type:'string'}, origin:{type:'string'}, stack:{type:'string'}, query:{type:'string'},
    input:{type:'string'}, github:{type:'string',multiple:true},gitlab:{type:'string',multiple:true},bitbucket:{type:'string',multiple:true},limit:{type:'string'}, public:{type:'boolean'}, viewer:{type:'string'}, port:{type:'string'}, json:{type:'boolean'},help:{type:'boolean'}
  }});
  const [cmd='list'] = positionals;
  if (values.help) console.log(help);
  else {
    const hasSource=providerFlags.some(id=>values[id]?.length);
    if(values.input&&hasSource)throw new Error('Escolha --input ou conectores diretos, nunca os dois.');
    if(!hasSource&&(values.public||values.viewer||values.limit!==undefined))throw new Error('Estas opções exigem um conector.');
    if(values.limit!==undefined&&(!/^\d{1,2}$/.test(values.limit)||Number(values.limit)<1||Number(values.limit)>20))throw new Error('O limite deve ficar entre 1 e 20 mudanças, por repositório.');
    if(values.port!==undefined&&cmd!=='serve')throw new Error('--port é uma opção de serve.');
    if(hasSource)connection=await selectConnectors(values);
    if(cmd==='serve'){
      if(!connection||positionals.length!==1||Object.keys(values).some(key=>![...providerFlags,'public','viewer','port','limit'].includes(key)))throw new Error(help);
      if(values.port!==undefined&&!/^\d{1,5}$/.test(values.port))throw new Error('Informe uma porta válida.');
      const {url}=await serveDashboard({connector:connection,port:values.port===undefined?4782:Number(values.port)});
      console.log('ReviewBaton · abra '+url);
    } else if (['context','brief','explain'].includes(cmd)) {
      const [, target] = positionals;
      if (positionals.length !== 2 || !(target==='next' || /^(?:[a-z0-9-]+@[a-z0-9.:-]+\/)?[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+#[a-z0-9_-]+$/i.test(target??''))) throw new Error('Informe projeto#123, origem@host/projeto#id ou next.');
      if (Object.keys(values).some(key=>![...providerFlags,'json','input','public','viewer','limit'].includes(key))) throw new Error('Filtros de fila não se aplicam a este comando.');
      const data = await loadSource(values.input);
      const queue = getQueue(data);
      const matches=target==='next' ? [queue.find(p=>p.lane==='again') ?? queue.find(p=>p.lane==='first')] :
        queue.filter(p=>identityKey(p.identity)===target || (!target.includes('@') &&
          (p.repo+'#'+p.number).toLowerCase()===target.toLowerCase()));
      if (matches.length>1) throw new Error('Seleção ambígua. Informe origem@host/projeto#id.');
      const pr=matches[0];
      if (!pr) throw new Error('Nenhum PR encontrado para esse contexto.');
      if(cmd==='context') console.log(JSON.stringify(exportContext(data, pr),null,2));
      else {
        const brief=agentBrief(pr,cmd==='explain'?'explain':'review');
        console.log(values.json?JSON.stringify({brief, context:exportContext(data,pr)},null,2):brief);
      }
    } else if (cmd==='inbox') {
      const section=positionals[1]??'now';
      if (positionals.length>2||values.lane||!['now','watch','archive','next'].includes(section)) throw new Error(help);
      const data=await loadSource(values.input);
      const rows=workspaceRows(data,values);
      if(section==='next'){
        const next=nextInboxChange(rows);
        console.log(values.json?JSON.stringify(next?exportContext(data,next):null,null,2):
          next?identityKey(next.identity)+'  '+next.title:'Nada para revisar.');
      }else{
        const selected=rows.filter(p=>inboxSection(p)===section);
        console.log(values.json?JSON.stringify(selected.map(p=>({identity:p.identity,title:p.title,section,ci:p.ci})),null,2):
          selected.length?selected.map(p=>identityKey(p.identity)+'  '+p.title).join('\n'):'Nenhuma mudança nesta visão.');
      }
    } else if (['review','active','approved','releases','mine','metrics'].includes(cmd)) {
      if (positionals.length!==1 || values.lane) throw new Error(help);
      const data=await loadSource(values.input);
      const rows=workspaceRows(data,values);
      if(cmd==='metrics'){
        const m=activityMetrics(data,rows);
        console.log(values.json?JSON.stringify(m,null,2):[m.recent,...m.weeks].map(r=>r.label+' · '+r.opened+' abertos · '+r.reviewed+' revisados').join('\n'));
      }else{
        const selected=rows.filter(p=>inView(p,cmd));
        const summary=selected.map(p=>({identity:p.identity,number:p.number,title:p.title,state:p.lane,ci:p.ci,
          approvals:p.approvals?.length??null, size:p.size, release:releaseChecklist(p)}));
        console.log(values.json?JSON.stringify(summary,null,2):summary.length?summary.map(p=>identityKey(p.identity)+'  '+p.title+' · CI: '+p.ci+
          (p.release?' · '+p.release.covered.length+'/'+p.release.total+' cobertas':'')).join('\n'):'Nenhuma mudança nesta seleção.');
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
