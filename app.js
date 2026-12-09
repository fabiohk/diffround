const el = id => document.getElementById(id);
const options = (target, values) => {
  [...new Set(values)].sort().forEach(value => target.add(new Option(value, value)));
};
const labels = {passed:'CI passou',pending:'CI em andamento',failed:'CI falhou'};
const visible = ['first','again','author'];
let selected = 'all';
let activeSnapshot = demoSnapshot(demo);
function create(tag, className, value) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = value;
  return node;
}
function render() {
  const list = getQueue(activeSnapshot, {origin:el('origin').value, repo:el('repo').value, stack:el('stack').value, query:el('search').value});
  const body = el('lanes');
  body.replaceChildren();
  let count=0;
  for(const key of visible) {
    if(selected!=='all' && selected!==key) continue;
    const items = list.filter(p=>p.lane===key);
    count += items.length;
    const section = create('section','lane '+key,'');
    section.append(create('h2','',lanes[key]),create('span','pill count',String(items.length)));
    const rows = create('ul','rows','');
    if(!items.length) rows.append(create('li','empty','Nenhuma mudança nesta fila.'));
    for(const p of items) {
      const line = create('li','pr','');
      const main = create('div','main','');
      main.append(create('h3','',p.title),create('p','why',p.reason),
        create('span','meta',`${p.repo} #${p.number} · ${p.stack || 'Stack não informada'} · ${p.identity.provider} / ${p.identity.host}`));
      const badges = create('div','badges','');
      const age = Math.max(0,Math.floor((Date.parse(activeSnapshot.asOf)-Date.parse(p.readyAt))/86400000));
      badges.append(create('span','pill',!Number.isFinite(age) ? 'Idade desconhecida' : age === 0 ? 'Hoje' : `${age}d em revisão`),
        create('span','pill ci '+p.ci,labels[p.ci] ?? 'CI desconhecido'));
      line.append(main,badges);
      rows.append(line);
    }
    section.append(rows);
    body.append(section);
  }
  el('summary').textContent = `${count} ${count===1?'mudança nesta visão':'mudanças nesta visão'}`;
}
for (const key of ['repo','stack','search','origin']) el(key).addEventListener('input',render);
function resetFilters() {
  for(const [key,label] of [['repo','Todos'],['stack','Todas'],['origin','Todas']]){
    el(key).replaceChildren(new Option(label,''));
    el(key).value='';
    options(el(key),activeSnapshot.prs.map(p=>p[key==='origin'?'instance':key]).filter(Boolean));
  }
  el('search').value='';
}
resetFilters();
el('snapshot').addEventListener('change', async () => {
  const pick=el('snapshot').files?.[0];
  if (!pick) return;
  try {
    if (pick.size > MAX_SNAPSHOT_BYTES) throw new Error('O limite é 5 MiB.');
    activeSnapshot=normalizeSnapshot(JSON.parse(await pick.text()));
    resetFilters();
    el('snapshot-status').textContent='Snapshot importado localmente. Nenhum dado foi enviado.';
    render();
  } catch (err) {
    el('snapshot-status').textContent='Não foi possível importar: '+err.message;
  } finally {
    el('snapshot').value='';
  }
});
el('tabs').querySelectorAll('button').forEach(button=>button.addEventListener('click',()=>{
  selected = button.dataset.lane;
  el('tabs').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b===button));
  render();
}));
render();
