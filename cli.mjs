#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { open } from 'node:fs/promises';
import { demoSnapshot, identityKey, MAX_SNAPSHOT_BYTES, normalizeSnapshot } from './sources.mjs';
import { demo } from './demo.mjs';
import { lanes, getQueue } from './engine.mjs';
import { exportContext } from './context.mjs';
const help = 'Uso: node cli.mjs [list|next] [--lane first|again|author|other] [--repo atlas/api] [--stack TypeScript] [--query TEXTO] [--origin origem@host] [--json]\n     node cli.mjs context <projeto#123|origem@host/projeto#id|next> [--json]; fonte opcional: --input arquivo.json';
try {
  const { values, positionals } = parseArgs({allowPositionals:true,options:{
    lane:{type:'string'}, repo:{type:'string'}, origin:{type:'string'}, stack:{type:'string'}, query:{type:'string'},
    input:{type:'string'}, json:{type:'boolean'},help:{type:'boolean'}
  }});
  const [cmd='list'] = positionals;
  if (values.help) console.log(help);
  else if (cmd === 'context') {
    const [, target] = positionals;
    if (positionals.length !== 2 || !(target==='next' || /^(?:[a-z0-9-]+@[a-z0-9.:-]+\/)?[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+#[a-z0-9_-]+$/i.test(target??''))) throw new Error('Informe projeto#123, origem@host/projeto#id ou next.');
    if (Object.keys(values).some(key=>key!=='json' && key!=='input')) throw new Error('context aceita somente --json e --input.');
    const data = await loadSource(values.input);
    const queue = getQueue(data);
    const matches=target==='next' ? [queue.find(p=>p.lane==='again') ?? queue.find(p=>p.lane==='first')] :
      queue.filter(p=>identityKey(p.identity)===target || (!target.includes('@') &&
        (p.repo+'#'+p.number).toLowerCase()===target.toLowerCase()));
    if (matches.length>1) throw new Error('Seleção ambígua. Informe origem@host/projeto#id.');
    const pr=matches[0];
    if (!pr) throw new Error('Nenhum PR encontrado para esse contexto.');
    console.log(JSON.stringify(exportContext(data, pr),null,2));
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
} catch(e) { console.error(e.message); process.exitCode=1; }

async function loadSource(file) {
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
