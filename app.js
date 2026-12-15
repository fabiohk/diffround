import { identityKey, demoRaw, normalizeSnapshot, MAX_SNAPSHOT_BYTES } from './sources.mjs';
import { demo } from './demo.mjs';
import { workspaceRows, inboxSection, inboxGroup, nextInboxChange, releaseChecklist, agentBrief } from './workspace.mjs';
import { exportContext } from './context.mjs';

const uiId=id=>document.getElementById(id);
const uiEsc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
const uiMarks={
  search:'<circle cx="9.5" cy="9.5" r="4.5"/><path d="m13 13 4 4"/>',
  refresh:'<path d="M16.5 8a6 6 0 1 0 .1 4.2M17 4v4.8h-4.8"/>',
  filter:'<path d="M3.5 6h13M6 10h8m-5 4h2"/>',
  inbox:'<path d="M3 11 5 5h10l2 6v4.5h-14zm0 0h5l1 2h2l1-2h5"/>',
  watch:'<circle cx="10" cy="10" r="6.5"/><path d="M10 6v4l2.5 1.5"/>',
  archive:'<path d="M4.5 8v8h11V8M3.5 4.5h13v3.5h-13zM8 11h4"/>',
  box:'<path d="M3.5 6 10 3l6.5 3v8L10 17l-6.5-3zm0 0L10 9l6.5-3M10 9v8"/>',
  layers:'<path d="m3 7 7-4 7 4-7 4zm0 3 7 4 7-4m-14 3 7 4 7-4"/>',
  trophy:'<path d="M6 3h8v4a4 4 0 0 1-8 0zM6 5H3.5a2.5 2.5 0 0 0 2.7 3.4M14 5h2.5a2.5 2.5 0 0 1-2.7 3.4M10 11v3m-3 3h6m-5-3h4v3H8z"/>',
  close:'<path d="m5.5 5.5 9 9m0-9-9 9"/>',
  code:'<path d="m7.5 6-4 4 4 4m5-8 4 4-4 4"/>',
};
const uiIcon=k=>'<span class="icon" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">'+(uiMarks[k]||'')+'</svg></span>';
document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=uiIcon(el.dataset.icon));
const uiViews={
  now:{name:'Agora',title:'O que pede revisão',description:'Comece pelo que voltou ou por um PR que ainda precisa do seu olhar.',icon:'inbox'},
  watch:{name:'Acompanhando',title:'Em acompanhamento',description:'Suas revisões em andamento e mudanças que estão com outra pessoa.',icon:'watch'},
  archive:{name:'Fora da fila',title:'Fora da fila',description:'Aprovações, itens ocultos e mudanças que não pedem ação sua.',icon:'archive'}
};
const uiGroups={
  now:[['returning','Voltaram pra você'],['mine','Seus PRs pedem você'],['first','Ainda pra revisar']],
  watch:[['owned','Você assumiu'],['waiting','Na vez do autor'],['authored','Seus PRs'],['release','Releases abertas'],['reviewing','Outras em revisão']],
  archive:[['approved','Você aprovou'],['hidden','Ocultos por você'],['outside','Sem ação sua']]
};
const uiMedium=()=>matchMedia('(max-width: 860px)').matches;
const uiStore='diffround-inbox-v2';
// Carry demo state saved before the rename over to the new key, once.
try{const legacy='reviewbaton-inbox-v2';if(localStorage.getItem(uiStore)===null&&localStorage.getItem(legacy)!==null){localStorage.setItem(uiStore,localStorage.getItem(legacy));localStorage.removeItem(legacy);}}catch{}
const uiEmptyMarks=()=>Object.create(null);
const uiLive=!!document.querySelector('meta[name="diffround-local"]');
let uiConnected=false,uiLoading=false,uiMarkBusy=false,uiSyncVersion=0,uiStatus='';
// Demo marks saved by an older build start over, so the page opens as the README shows it.
const uiStateVersion=3;
function uiRead(){try{const x=JSON.parse(localStorage.getItem(uiStore));return x&&typeof x==='object'&&x.v===uiStateVersion?x:{};}catch{return {};}}
let uiSaved=uiRead(),uiRound=uiSaved.round===1?1:0,uiLocal=Object.assign(uiEmptyMarks(),uiSaved.local||{});
let uiData,uiRaw,uiDemo=true,uiView='now',uiFocus='',uiTimer,uiPopup=null,uiTrigger=null,uiRows=[];
const uiProvider=p=>({github:'GitHub',gitlab:'GitLab',bitbucket:'Bitbucket'})[p]||p;
function uiSeed(){
  uiRaw=demoRaw(demo);
  if(uiRound){uiRaw.asOf='2026-12-08T16:00:00Z';uiRaw.prs=uiRaw.prs.map(p=>p.repo==='atlas/infra'&&p.number===16?
    {...p,head:'b',linearCommits:['a','b'],ci:'passed'}:p);}
  uiData=normalizeSnapshot(uiRaw,'fictional-offline-demo');
}
function uiSave(){try{localStorage.setItem(uiStore,JSON.stringify({v:uiStateVersion,round:uiRound,local:uiDemo?uiLocal:uiSaved.local}));uiSaved=uiRead();}catch{}}
function uiToast(message){
  const n=uiId('toast');n.textContent=message;n.hidden=false;clearTimeout(uiTimer);
  uiTimer=setTimeout(()=>{n.hidden=true;},4100);
}
function uiControls(){
  for(const [id,prompt,prop] of [['repo','Todos','repo'],['origin','Todas','instance']]){
    const n=uiId(id),v=n.value;n.replaceChildren(new Option(prompt,''));
    for(const val of [...new Set(uiData.prs.map(p=>p[prop]).filter(Boolean))].sort())n.add(new Option(val,val));
    n.value=[...n.options].some(o=>o.value===v)?v:'';
  }
}
function uiClear(){
  for(const id of ['search','repo','origin'])uiId(id).value='';
  uiId('sort').value='priority';
}
const uiFew=n=>new Intl.NumberFormat('pt-BR').format(n);
const uiAge=p=>p.age==null?'':!p.age?'hoje':p.age+'d';
const uiCI=p=>({passed:'Passou',pending:'Rodando',failed:'Falhou',unknown:'Não informado'})[p.ci];
const uiCommitCount=p=>p.lane==='again'?exportContext(uiData,p).commitsAfterReview?.length??0:0;
const uiAction=(act,label,kind='quiet',icon='')=>'<button type="button" class="'+kind+'" data-action="'+act+'">'+(icon?uiIcon(icon):'')+label+'</button>';
function uiEntry(p){
  const delta=uiCommitCount(p), repoNick=p.repo.split('/').at(-1)?.slice(0,2).toUpperCase();
  return '<div class="entry"><button type="button" data-key="'+uiEsc(p.key)+'"'+(p.key===uiFocus?' aria-current="true"':'')+'>'+
    '<span class="repo-mark" aria-hidden="true">'+uiEsc(repoNick)+'</span><span><span class="entry-title">'+uiEsc(p.title)+'</span>'+
    '<span class="entry-meta"><b>'+uiEsc(p.repo)+' #'+p.number+'</b><span>'+uiEsc(p.authorLabel||p.author||'Sem autoria')+'</span>'+
    '<span>'+uiEsc(uiProvider(p.identity.provider))+'</span></span></span><span class="entry-tail">'+
    (delta?'<span class="delta" aria-label="'+delta+(delta===1?' commit novo':' commits novos')+'">+'+delta+' '+(delta===1?'commit':'commits')+'</span>':'')+
    (p.ci==='failed'?'<span class="bad">CI falhou</span>':p.step&&p.yours?'<span class="'+(p.step.kind==='ready'?'ok':'bad')+'">'+uiEsc(p.step.label)+'</span>':
      !delta&&uiAge(p)?'<span>'+uiAge(p)+'</span>':'')+'</span></button></div>';
}
function uiWhy(p){
  if(p.hidden)return 'Você ocultou este PR. Restaure para que ele volte à fila correspondente.';
  if(p.taken)return 'Você marcou este PR como em andamento na sua fila.';
  if(p.lane==='again')return uiCommitCount(p)+' '+(uiCommitCount(p)===1?'commit chegou':'commits chegaram')+' depois da sua última revisão.';
  if(p.approved)return 'Sua aprovação ainda vale para o commit atual no snapshot.';
  if(p.release)return 'Confira quais mudanças dessa release já tiveram a sua revisão.';
  if(p.pending&&p.requested&&p.lane!=='first')return 'Seu review foi solicitado na origem.';
  return p.reason;
}
function uiInspect(p){
  if(!p)return '<p class="empty-inspect">Selecione um PR para ver o próximo passo.</p>';
  const c=releaseChecklist(p);
  const size=p.size?('+'+uiFew(p.size.additions)+' / −'+uiFew(p.size.deletions)):'Não informado';
  const approved=p.approvals===null?'Não informado':String(p.approvals.length)+(p.approvalsRequired===null?'':'/'+p.approvalsRequired);
  let lane=p.hidden?'OCULTO':p.taken?'EM ANDAMENTO':p.lane==='again'?'VOLTOU PRA VOCÊ':
    p.lane==='author'?'COM O AUTOR':p.release?'RELEASE':p.step?'SEU PR · '+p.step.label.toUpperCase():p.own?'SEU PR':p.approved?'APROVADO':p.pending?'PARA REVISAR':'CONTEXTO';
  return '<div data-current="'+uiEsc(p.key)+'"><header class="inspector-top"><div class="eyebrow">'+lane+'</div>'+
    '<h2>'+uiEsc(p.title)+'</h2><p>'+uiEsc(p.repo)+' #'+p.number+' · '+uiEsc(uiProvider(p.identity.provider))+' · '+uiEsc(p.authorLabel||p.author||'Sem autoria')+
    (p.base?' · base '+uiEsc(p.base):'')+'</p></header><div class="inspect-body"><div class="inspect-block">'+
    '<h3>'+(p.yours?'O que falta pra você':p.step?'Com quem está':'Por que este PR aparece aqui?')+'</h3><p>'+uiEsc(uiWhy(p))+'</p>'+
    '<dl class="facts"><div><dt>CI</dt><dd class="'+(p.ci==='failed'?'bad':p.ci==='passed'?'ok':'')+'">'+uiCI(p)+'</dd></div>'+
    '<div><dt>Aprovações</dt><dd>'+approved+'</dd></div><div><dt>Linhas</dt><dd>'+size+'</dd></div></dl></div>'+
    (c?'<div class="inspect-block"><h3>Cobertura da release</h3><p>'+c.covered.length+' de '+c.total+' mudanças já aprovadas por você</p>'+
      (c.warnings.length?'<div class="note"><b>Pontos para checar</b><ul>'+c.warnings.map(x=>'<li>'+uiEsc(x)+'</li>').join('')+'</ul></div>':'')+'</div>':'')+
    '<div class="inspect-block"><h3>Próximo passo</h3><div class="inspect-actions">'+
    (p.hidden?uiAction('hide','Restaurar na mesa','primary'):
      (p.taken?uiAction('take','Devolver à fila','secondary'):p.pending?uiAction('take','Iniciar revisão','primary'):'')+
      uiAction('packet','Contexto pro agente',p.pending?'secondary':'primary','code'))+
    '</div><div class="inspect-actions">'+
    (p.webUrl?'<a href="'+uiEsc(p.webUrl)+'" target="_blank" rel="noopener noreferrer">Abrir na origem</a>':'')+
    (!p.hidden?uiAction('hide','Ocultar da mesa','quiet'):'')+'</div>'+
    (p.pending&&!p.taken&&uiStartAgent()!=='mark'?'<p class="caption">Iniciar revisão marca o PR na sua fila local e abre o '+uiEsc(agentTargets[uiStartAgent()].name)+
      '. Você muda isso em Contexto pro agente.</p>':
      p.pending||p.taken?'<p class="caption">Iniciar ou devolver muda só a sua fila local.</p>':'')+'</div></div></div>';
}
function uiRender() {
  uiRows=workspaceRows(uiData,{repo:uiId('repo').value,origin:uiId('origin').value,
    query:uiId('search').value,sort:uiId('sort').value,local:uiLocal});
  const visible=uiRows.filter(p=>inboxSection(p)===uiView);
  if(!visible.some(p=>p.key===uiFocus))uiFocus=visible[0]?.key||'';
  const names=uiConnected?(uiRaw.sync?.sources??[]).map(s=>uiProvider(s.provider)).join(' + '):'';
  uiId('mode').textContent=uiConnected?(names||'Conectores')+' · Só leitura':uiDemo?'Demo com dados fictícios':'Snapshot local';
  uiId('source-note').textContent=uiConnected?(uiRaw.sync?.sources??[]).flatMap(s=>s.projects??[]).join(', '):uiDemo?'Sem conexão com repositórios':'Arquivo mantido nesta aba';
  uiId('scope').textContent=uiConnected?(names||'Conectores')+' · Só leitura':uiLive&&!uiDemo&&!uiData.prs.length?'Conectores locais':uiDemo?'Dados fictícios':'Snapshot local';
  uiId('refresh-label').textContent=uiLoading?'Buscando PRs…':uiLive?'Atualizar conectores':uiDemo?'Simular novo commit':'Abrir novo snapshot';
  uiId('refresh').disabled=uiLoading;
  const state=uiId('connect-state');state.textContent=uiStatus;state.hidden=!uiStatus;
  uiId('nav').innerHTML=Object.entries(uiViews).map(([k,v])=>'<button type="button" class="nav-item" data-view="'+k+'"'+
    (k===uiView?' aria-current="page"':'')+'>'+uiIcon(v.icon)+'<span class="label">'+v.name+'</span><span class="counter">'+uiRows.filter(p=>inboxSection(p)===k).length+'</span></button>').join('');
  const v=uiViews[uiView];
  uiId('queue-heading').textContent=v.title;uiId('queue-description').textContent=v.description;
  uiId('next').hidden=uiView!=='now'||!visible.length;
  uiId('queue-count').textContent=visible.length===1?'1 mudança':visible.length+' mudanças';
  const more=[uiId('repo').value,uiId('origin').value,uiId('sort').value!=='priority'].filter(Boolean).length;
  uiId('filters').innerHTML=uiIcon('filter')+'Filtros'+(more?' ('+more+')':'');
  uiId('feed').innerHTML=visible.length?uiGroups[uiView].map(([tag,label])=>{
    const list=visible.filter(p=>inboxGroup(p,uiView)===tag);
    return list.length?'<section class="group" aria-label="'+label+'"><h2>'+label+' <span>'+list.length+'</span></h2><div class="group-list">'+list.map(uiEntry).join('')+'</div></section>':'';
  }).join(''):'<p class="empty">Nada nesta visão.'+
    (uiId('repo').value||uiId('origin').value||uiId('search').value?'<br>'+uiAction('clear','Limpar busca e filtros'):'')+'</p>';
  uiId('inspector').classList.add('wide-context');
  uiId('inspector').innerHTML=uiInspect(visible.find(p=>p.key===uiFocus));
}
function uiHeader(title){return '<div class="sheet-head"><h2 id="dialog-title">'+title+'</h2><button type="button" class="quiet" data-action="close" aria-label="Fechar">'+uiIcon('close')+'</button></div>';}
function uiCommand(p,intent){
  const quote=s=>"'"+String(s).replace(/'/g,String.fromCharCode(39,34,39,34,39))+"'";
  const command="diffround "+(intent==='review'?'brief':'explain')+" "+quote(p.key);
  if(uiConnected){
    const sources=(uiRaw.sync?.sources??[]).filter(s=>['github','gitlab','bitbucket'].includes(s.provider)&&Array.isArray(s.projects));
    return command+sources.flatMap(source=>source.projects.map(repo=>' --'+source.provider+' '+quote(repo))).join('')+
      (sources.length===1&&sources[0].publicOnly?' --public --viewer '+quote(uiRaw.viewer):'');
  }
  return command+(uiDemo&&!uiRound?' --demo':" --input snapshot.json");
}
let uiPrompts={review:'',explain:''},uiPromptReady=false,uiPromptLoading=null;
const uiBrief=(p,intent)=>agentBrief(p,intent,uiPrompts[intent]||'');
async function uiRequestPrompts(action,values){
  const headers={'X-DiffRound-Request':'1'};
  if(values)headers['Content-Type']='application/json';
  const res=await fetch('/api/prompts/'+action,{method:'POST',headers,cache:'no-store',
    ...(values?{body:JSON.stringify(values)}:{})});
  const result=await res.json();
  if(!res.ok||typeof result.prompts?.review!=='string'||typeof result.prompts?.explain!=='string')
    throw new Error(typeof result.error==='string'?result.error:'Não consegui carregar as sugestões.');
  return result.prompts;
}
function uiLoadPrompts(){
  if(!uiLive)return Promise.resolve(false);
  if(!uiPromptLoading)uiPromptLoading=uiRequestPrompts('read').then(p=>{
    uiPrompts=p;uiPromptReady=true;
    if(uiPopup?.kind==='packet'){
      const field=uiId('instruction');
      if(field&&!field.matches(':focus'))field.value=uiBrief(uiPopup.p,uiPopup.intent);
    }
    return true;
  }).catch(()=>false).finally(()=>{uiPromptLoading=null;});
  return uiPromptLoading;
}
function uiPromptsSheet(p,trigger,intent){
  uiDialog('prompts',p,trigger,intent);
  if(!uiPromptReady)void uiLoadPrompts().then(ok=>{
    if(uiPopup?.kind!=='prompts')return;
    if(ok)uiDialog('prompts',p,trigger,intent);
    else {
      uiId('prompt-state').textContent='Não consegui ler as preferências locais. Feche e tente novamente.';
    }
  });
}
let uiSetup=null;
const uiProviderHint={github:'dono/repo',gitlab:'grupo/projeto',bitbucket:'workspace/repo'};
async function uiConnectionRequest(path,body){
  const res=await fetch(path,{method:'POST',cache:'no-store',headers:{'X-DiffRound-Request':'1',...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  const result=await res.json();
  if(!res.ok)throw new Error(typeof result.error==='string'?result.error:'Não consegui salvar a conexão.');
  if(!Array.isArray(result.providers)&&!Array.isArray(result.suggestions)&&!Array.isArray(result.repositories)&&!result.device)throw new Error('Resposta inesperada do servidor local.');
  return result;
}
// Where to create a read-only token for each provider, and what it needs. The token is pasted once and sent only to the local server.
const uiTokenHelp={
  github:{url:'https://github.com/settings/tokens/new?scopes=repo&description=DiffRound',label:'Criar token no GitHub',
    text:'Token classic com o escopo repo. Um token fine-grained com leitura em Pull requests, Contents e Commit statuses também serve, mas sem os checks de CI.'},
  gitlab:{url:'https://gitlab.com/-/user_settings/personal_access_tokens?name=DiffRound&scopes=read_api',label:'Criar token no GitLab',
    text:'Token pessoal com o escopo read_api.'},
  bitbucket:{url:'https://id.atlassian.com/manage-profile/security/api-tokens',label:'Criar token na Atlassian',
    text:'Token de API com read:user:bitbucket, read:workspace:bitbucket, read:repository:bitbucket e read:pullrequest:bitbucket, mais o e-mail da sua conta Atlassian.'}
};
// The demo shows the same screen with a pretend login: nothing is sent or saved.
const uiDemoSuggestions={github:['atlas/api','atlas/web'],gitlab:['atlas/infra'],bitbucket:['atlas/mobile']};
const uiDemoRepos={github:['atlas/api','atlas/web','atlas/design-system','atlas/docs','atlas/billing','voce-demo/dotfiles'],
  gitlab:['atlas/infra','atlas/data-pipeline'],bitbucket:['atlas/mobile','atlas/legacy-admin']};
let uiDemoSetup={githubDevice:true,providers:['github','gitlab','bitbucket'].map(id=>({id,repos:[],credential:{found:false,source:null}}))};
const uiTokenOpen=new Set();
// "Entrar com GitHub": the local server holds GitHub's device code; the page shows the code to type and asks the server
// every few seconds whether it was entered. The token never comes to the page.
let uiDevice=null;
function uiDeviceHtml(c){
  const cred=c.credential||{};
  if(c.id!=='github'||!uiSetup?.githubDevice||cred.source==='terminal'||(cred.found&&!uiTokenOpen.has('github')&&!uiDevice))return '';
  if(!uiDevice)return '<div class="device-login"><button type="button" class="primary" data-action="device-start">Entrar com GitHub</button>'+
    '<p class="caption">Abre o GitHub para você aprovar o DiffRound, sem criar token. Ou cole um token abaixo.</p></div>';
  return '<div class="device-login"><p>Digite este código no GitHub:</p><p class="device-code" id="device-code">'+uiEsc(uiDevice.code)+'</p>'+
    '<div class="sheet-actions"><a class="primary" href="'+uiEsc(uiDevice.uri)+'" target="_blank" rel="noopener noreferrer">Abrir github.com/login/device</a>'+
    '<button type="button" class="secondary" data-action="device-copy">Copiar código</button>'+
    '<button type="button" class="quiet" data-action="device-cancel">Cancelar</button></div>'+
    '<p class="caption" role="status">Esperando você aprovar no GitHub. Esta tela atualiza sozinha.</p></div>';
}
function uiDeviceRender(){if(uiPopup?.kind==='connections')uiId('sheet').innerHTML=uiConnectionsHtml();}
function uiDeviceStop(){if(uiDevice)clearTimeout(uiDevice.timer);uiDevice=null;}
function uiDeviceSchedule(seconds){
  if(!uiDevice)return;
  clearTimeout(uiDevice.timer);
  uiDevice.timer=setTimeout(()=>void uiDevicePoll(),Math.max(1,seconds)*1000);
}
async function uiDeviceStart(button){
  const state=uiId('connection-state');
  button.disabled=true;state.textContent='Pedindo um código ao GitHub…';
  try{
    const {device}=uiLive?await uiConnectionRequest('/api/github/device/start'):
      {device:{userCode:'DEMO-2026',verificationUri:'https://github.com/login/device',expiresIn:900,interval:3}};
    if(!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(device?.userCode||'')||device.verificationUri!=='https://github.com/login/device')
      throw new Error('Resposta inesperada do servidor local.');
    uiDeviceStop();
    uiDevice={code:device.userCode,uri:device.verificationUri,expiresAt:Date.now()+device.expiresIn*1000,polls:0,timer:0};
    uiDeviceRender();
    const now=uiId('connection-state');if(now)now.textContent='';
    uiDeviceSchedule(device.interval);
  }catch(err){button.disabled=false;state.textContent=err.message||'Não consegui falar com o GitHub agora.';}
}
async function uiDevicePoll(){
  const flow=uiDevice;if(!flow)return;
  if(Date.now()>flow.expiresAt){uiDeviceStop();uiDeviceRender();uiToast('O código do GitHub expirou. Clique em Entrar com GitHub de novo.');return;}
  let result;
  try{
    flow.polls++;
    if(uiLive)result=await uiConnectionRequest('/api/github/device/poll');
    else if(flow.polls<2)result={device:{state:'pending',interval:3}};
    else{
      uiDemoSetup={...uiDemoSetup,providers:uiDemoSetup.providers.map(c=>c.id!=='github'?c:{...c,credential:{found:true,source:'saved',login:'voce-demo'}})};
      result={...uiDemoSetup,login:'voce-demo',device:{state:'done'},active:false};
    }
  }catch(err){
    if(uiDevice!==flow)return;
    uiDeviceStop();uiDeviceRender();
    const now=uiId('connection-state');
    if(now)now.textContent=err.message||'Não consegui concluir o login com o GitHub.';else uiToast(err.message||'Não consegui concluir o login com o GitHub.');
    return;
  }
  if(uiDevice!==flow)return;
  if(result.device?.state!=='done'){uiDeviceSchedule(result.device?.interval||5);return;}
  uiDeviceStop();uiSetup=result;uiTokenOpen.delete('github');
  const message='Conectado ao GitHub como '+(result.login||'sua conta')+'.'+(result.warning?' '+result.warning:'');
  if(uiPopup?.kind!=='connections'){uiToast(message);if(uiLive&&result.active){uiConnected=false;void uiLoadRemote();}return;}
  uiDeviceRender();
  uiId('connection-state').textContent=message;
  const row=result.providers.find(c=>c.id==='github');
  if(row&&!row.repos.length)await uiDiscover('github',null);
  else if(uiLive&&result.active){uiConnected=false;void uiLoadRemote();}
}
async function uiConnections(trigger){
  if(uiLive){
    try{uiSetup=await uiConnectionRequest('/api/connections/read');}
    catch(e){uiToast(e.message||'Não consegui ler as conexões.');return;}
  }else uiSetup=uiDemoSetup;
  uiDialog('connections',null,trigger);
}
function uiLoginLine(c){
  const cred=c.credential||{},id=uiEsc(c.id);
  const change=(label)=>'<button type="button" class="quiet" data-action="toggle-token" data-provider="'+id+'">'+label+'</button>';
  if(cred.source==='saved')return '<div class="login-line ok"><p><b>Conectado como '+uiEsc(cred.login||'sua conta')+'.</b> Token salvo só neste computador.</p>'+
    '<div class="sheet-actions">'+change('Trocar token')+'<button type="button" class="quiet" data-action="forget-token" data-provider="'+id+'">Esquecer token</button></div></div>';
  if(cred.source==='terminal')return '<p class="login-line ok">Usando o token do terminal (variável de ambiente).</p>';
  if(cred.source==='cli')return '<div class="login-line ok"><p>'+(c.id==='bitbucket'?'Usando o token do twg (TWG_BBC_TOKEN e TWG_USER).':'Usando seu login do '+(c.id==='gitlab'?'glab (GitLab CLI)':'GitHub CLI')+'.')+'</p><div class="sheet-actions">'+change('Usar um token')+'</div></div>';
  if(c.id==='github'&&uiSetup?.githubDevice)return '<p class="login-line">Entre com sua conta do GitHub ou cole um token de leitura.</p>';
  if(c.id==='gitlab')return '<p class="login-line">Rode <code>glab auth login</code> no terminal e reabra esta tela, ou cole um token de leitura. O token é testado com o GitLab antes de ser salvo.</p>';
  return '<p class="login-line">Cole um token de leitura para entrar. Ele é testado com o '+uiEsc(uiProvider(c.id))+' antes de ser salvo.</p>';
}
function uiTokenForm(c){
  const id=uiEsc(c.id),help=uiTokenHelp[c.id]||{},cred=c.credential||{};
  const open=!cred.found||uiTokenOpen.has(c.id);
  if(cred.source==='terminal'||!open)return '';
  return '<div class="token-form">'+
    '<label for="token-'+id+'">Token</label>'+
    '<input id="token-'+id+'" type="password" autocomplete="off" spellcheck="false" placeholder="Cole o token aqui">'+
    (c.id==='bitbucket'?'<label for="email-'+id+'">E-mail da conta Atlassian</label><input id="email-'+id+'" type="email" autocomplete="off" spellcheck="false" placeholder="voce@exemplo.com">':'')+
    '<p class="caption">'+uiEsc(help.text||'')+(help.url?' <a href="'+uiEsc(help.url)+'" target="_blank" rel="noopener noreferrer">'+uiEsc(help.label)+'</a>':'')+'</p>'+
    '<div class="sheet-actions"><button type="button" class="primary" data-action="save-token" data-provider="'+id+'">Testar e entrar</button></div></div>';
}
// The repository picker: the repositories your account can reach, with search and up to 5 ticks per provider.
// Its state outlives each redraw of the sheet; what is saved is only what you tick.
const uiPickMax=5;
let uiPick={};
const uiSame=(a,b)=>a.toLowerCase()===b.toLowerCase();
function uiPickFor(c){
  const saved=Array.isArray(c.repos)?c.repos:[];
  const key=saved.join('\n');
  let x=uiPick[c.id];
  if(!x||x.saved!==key){
    x={options:x?.options??[],loaded:x?.loaded??false,loading:x?.loading??false,error:'',query:x?.query??'',suggested:x?.suggested??[],
      saved:key,selected:[...saved]};
    uiPick[c.id]=x;
  }
  return x;
}
const uiRefOk=v=>/^[A-Za-z0-9][\w.-]*(\/[\w.-]+){1,20}$/.test(v)&&!/\/\.{1,2}(\/|$)/.test(v);
function uiPickListHtml(id){
  const x=uiPick[id];if(!x)return '';
  const q=x.query.trim().toLowerCase(),full=x.selected.length>=uiPickMax;
  const rest=x.options.filter(r=>!x.selected.some(s=>uiSame(s,r)));
  const ordered=[...x.suggested.filter(r=>rest.some(o=>uiSame(o,r))),...rest.filter(r=>!x.suggested.some(s=>uiSame(s,r)))];
  const shown=ordered.filter(r=>!q||r.toLowerCase().includes(q));
  const row=(repo,on)=>'<label class="repo-option'+(on?' on':'')+'"><input type="checkbox" data-pick="'+uiEsc(id)+'" value="'+uiEsc(repo)+'"'+
    (on?' checked':full?' disabled':'')+'><span>'+uiEsc(repo)+'</span>'+
    (x.suggested.some(s=>uiSame(s,repo))?'<em class="repo-tag">seus PRs</em>':'')+'</label>';
  const typed=x.query.trim();
  const canAdd=typed&&uiRefOk(typed)&&!x.options.some(r=>uiSame(r,typed))&&!x.selected.some(r=>uiSame(r,typed));
  const limit=60;
  return x.selected.map(r=>row(r,true)).join('')+shown.slice(0,limit).map(r=>row(r,false)).join('')+
    (canAdd?'<button type="button" class="quiet repo-add" data-action="add-repo" data-provider="'+uiEsc(id)+'"'+(full?' disabled':'')+'>Adicionar '+uiEsc(typed)+'</button>':'')+
    (shown.length>limit?'<p class="caption mini">Mais '+(shown.length-limit)+' repositórios. Busque pelo nome para achar.</p>':'')+
    (x.loading?'<p class="caption mini">Carregando seus repositórios…</p>':
      x.error?'<p class="caption mini">'+uiEsc(x.error)+' Você ainda pode digitar o nome na busca.</p>':
      x.loaded&&!x.options.length?'<p class="caption mini">Não encontrei repositórios nesta conta. Digite o nome na busca.</p>':
      q&&!shown.length&&!canAdd&&x.loaded?'<p class="caption mini">Nenhum repositório com esse nome.</p>':'');
}
function uiPickRedraw(id){
  const list=uiId('repo-list-'+id),count=uiId('repo-count-'+id),x=uiPick[id];
  if(list)list.innerHTML=uiPickListHtml(id);
  if(count&&x)count.textContent=x.selected.length+' de '+uiPickMax;
}
async function uiPickLoad(id){
  const x=uiPick[id];if(!x||x.loaded||x.loading)return;
  x.loading=true;uiPickRedraw(id);
  try{
    const {repositories}=uiLive?await uiConnectionRequest('/api/connections/repos',{provider:id}):{repositories:uiDemoRepos[id]||[]};
    x.options=repositories.filter(r=>typeof r==='string');x.loaded=true;
  }catch(err){x.error=err.message||'Não consegui listar os repositórios.';}
  finally{x.loading=false;uiPickRedraw(id);}
}
function uiConnectionsHtml(){
  const load=[];
  const rows=(uiSetup?.providers??[]).map(c=>{
    const id=uiEsc(c.id),found=!!c.credential?.found,hasRepos=Array.isArray(c.repos)&&c.repos.length>0;
    let picker='';
    if(found||hasRepos){
      const x=uiPickFor(c);
      if(found&&!x.loaded)load.push(c.id);
      picker='<div class="repo-pick"><div class="repo-pick-head"><label for="repo-search-'+id+'">Repositórios</label>'+
        '<span class="caption" id="repo-count-'+id+'" aria-live="polite">'+x.selected.length+' de '+uiPickMax+'</span></div>'+
        '<input id="repo-search-'+id+'" type="search" data-pick-search="'+id+'" spellcheck="false" autocomplete="off" placeholder="Buscar ou digitar '+uiEsc(uiProviderHint[c.id]||'')+'" value="'+uiEsc(x.query)+'">'+
        '<div class="repo-list" id="repo-list-'+id+'" role="group" aria-label="Repositórios do '+uiEsc(uiProvider(c.id))+'">'+uiPickListHtml(c.id)+'</div>'+
        '<div class="sheet-actions"><button type="button" class="primary" data-action="save-connection" data-provider="'+id+'">Salvar repositórios</button>'+
        (found?'<button type="button" class="secondary" data-action="discover-connection" data-provider="'+id+'">Sugerir pelos meus PRs</button>':'')+
        (hasRepos?'<button type="button" class="quiet" data-action="remove-connection" data-provider="'+id+'">Remover</button>':'')+'</div></div>';
    }
    return '<fieldset class="connection"><legend>'+uiEsc(uiProvider(c.id))+'</legend>'+uiLoginLine(c)+uiDeviceHtml(c)+uiTokenForm(c)+picker+'</fieldset>';
  }).join('');
  if(load.length)queueMicrotask(()=>load.forEach(id=>void uiPickLoad(id)));
  return uiHeader('Conexões')+'<p>Entre no GitHub, GitLab ou Bitbucket e marque até 5 repositórios em cada um. '+
    (uiLive?'Os tokens ficam só neste computador, num arquivo que só você lê, e o navegador nunca recebe um token de volta.':
      'Esta é a demo: o login é de mentira e nada é enviado ou salvo.')+'</p>'+
    rows+'<p class="caption" id="connection-state" role="status"></p>';
}
async function uiDiscover(id,button){
  const state=uiId('connection-state'),x=uiPick[id];
  if(button)button.disabled=true;
  state.textContent='Procurando repositórios com PRs seus ou pedidos de revisão…';
  try{
    const {suggestions}=uiLive?await uiConnectionRequest('/api/connections/discover',{provider:id}):
      {suggestions:(uiDemoSuggestions[id]||[]).map(repo=>({repo}))};
    if(!x)return;
    const names=suggestions.map(r=>r.repo).filter(r=>typeof r==='string');
    x.suggested=names;
    for(const r of names)if(!x.options.some(o=>uiSame(o,r)))x.options.unshift(r);
    const added=names.filter(r=>!x.selected.some(c=>uiSame(c,r))).slice(0,Math.max(0,uiPickMax-x.selected.length));
    x.selected.push(...added);x.query='';
    const search=uiId('repo-search-'+id);if(search)search.value='';
    uiPickRedraw(id);
    state.textContent=!names.length?'Não encontrei PRs abertos seus nem pedidos de revisão em '+uiProvider(id)+'.':
      added.length?'Marquei '+added.length+(added.length===1?' repositório':' repositórios')+' pelos seus PRs e pedidos de revisão. Confira e salve.':
      'Os repositórios sugeridos já estão marcados, ou você já tem 5.';
  }catch(err){state.textContent=err.message||'Não consegui buscar sugestões agora.';}
  finally{if(button)button.disabled=false;}
}
function uiDialog(kind,p=null,trigger=document.activeElement,intent='review'){
  const d=uiId('dialog'),s=uiId('sheet');
  if(!d.open)uiTrigger=trigger;
  uiPopup={kind,p,intent};
  if(kind==='prompts'){
    s.innerHTML=uiHeader('Sugestões de prompt')+
      '<p>Acrescente uma orientação para cada modo. Deixe o campo vazio para usar só o padrão. As instruções ficam neste computador e não executam o agente.</p>'+
      '<div class="prompt-fields">'+
      '<label for="prompt-review">Revisar</label><textarea id="prompt-review" rows="3" maxlength="1200" placeholder="Ex.: Priorize compatibilidade e cobertura dos testes."'+(uiPromptReady?'':' disabled')+'>'+uiEsc(uiPrompts.review)+'</textarea>'+
      '<label for="prompt-explain">Entender a mudança</label><textarea id="prompt-explain" rows="3" maxlength="1200" placeholder="Ex.: Explique primeiro o fluxo e depois o impacto para o usuário."'+(uiPromptReady?'':' disabled')+'>'+uiEsc(uiPrompts.explain)+'</textarea></div>'+
      '<p class="caption">Até 1.200 caracteres por modo. Não cole senhas, tokens, chaves ou código do repositório.</p>'+
      '<div class="sheet-actions">'+(uiPromptReady?uiAction('save-prompts','Salvar instruções','primary'):'')+(p?uiAction('return-packet','Voltar à instrução'):'')+'</div>'+
      '<p class="caption" id="prompt-state" role="status">'+(uiPromptReady?'':'Carregando preferências locais…')+'</p>';
  }else if(kind==='trophies'){
    s.innerHTML=uiTrophiesHtml();
  }else if(kind==='connections'){
    s.innerHTML=uiConnectionsHtml();
  }else if(kind==='source'){
    const githubActions=uiLive?uiAction('remote','Atualizar conectores','primary'):'';
    s.innerHTML=uiHeader('Fonte de dados')+'<p>'+ (uiConnected?'Conectores somente leitura. O processo local busca os PRs ou MRs; a aba não recebe credenciais.':
      uiDemo&&!uiLive?'Você está vendo a demo. Para ler PRs reais, abra o dashboard local com a CLI.':'Arquivo opcional. Você pode voltar a consultar os conectores a qualquer momento.')+'</p>'+
      (!uiLive?'<pre>diffround connect github dono/repo\ndiffround serve</pre>':'')+
      (uiLive?'<label class="auto-refresh"><input type="checkbox" id="auto-refresh"'+(uiAutoOn()?' checked':'')+'> Atualizar sozinho a cada 2 minutos enquanto esta aba estiver aberta</label>'+
        '<p class="caption mini">Pausa com a aba escondida e espera mais se a origem limitar as leituras.</p>':'')+
      '<p class="caption">O snapshot exportado pode ser usado offline; ele não inclui seu progresso local.</p>'+
      '<div class="sheet-actions">'+githubActions+uiAction('import','Abrir snapshot JSON')+uiAction('download','Baixar snapshot para a CLI')+
      (uiLive?'':uiAction('reset','Restaurar demo'))+'</div>';
  }else if(kind==='detail'){
    s.innerHTML='<div class="narrow-detail">'+uiHeader('Detalhes do PR')+uiInspect(p)+'</div>';
  }else {
    const cmd=uiCommand(p,intent);
    const json=JSON.stringify(exportContext(uiData,p),null,2);
    s.innerHTML=uiHeader('Contexto pro agente')+'<p>'+uiEsc(p.title)+'</p>'+
      '<div class="sheet-actions"><button type="button" data-action="mode-review" class="'+(intent==='review'?'primary':'quiet')+'" aria-pressed="'+(intent==='review')+'">Revisar</button>'+
      '<button type="button" data-action="mode-explain" class="'+(intent==='explain'?'primary':'quiet')+'" aria-pressed="'+(intent==='explain')+'">Entender a mudança</button></div>'+
      uiAgentSection(p,intent)+
      '<label class="caption" for="instruction">Instrução que vai para o agente</label><textarea id="instruction" readonly>'+uiEsc(uiBrief(p,intent))+'</textarea>'+
      '<details><summary>Comando CLI</summary><pre>'+uiEsc(cmd)+'</pre>'+uiAction('copy-cli','Copiar comando')+'</details>'+
      '<details><summary>Contexto JSON</summary><pre>'+uiEsc(json)+'</pre>'+uiAction('copy-json','Copiar JSON')+'</details>'+
      '<div class="sheet-actions">'+uiAction('copy-brief','Copiar instrução','primary')+(uiLive?uiAction('edit-prompts','Configurar sugestões'):'')+'</div><p class="caption" id="clipboard-state" role="status"></p>';
  }
  if(!d.open)d.showModal();
}
// Where each repository lives on this computer, so links and commands open the agent in the right folder.
const uiFolderStore='diffround-folders-v1';
function uiFolders(){try{const x=JSON.parse(localStorage.getItem(uiFolderStore));return x&&typeof x==='object'&&!Array.isArray(x)?x:{};}catch{return {};}}
const uiRepoKey=p=>p.identity.provider+'@'+p.identity.host+'/'+p.identity.project;
function uiSaveFolder(p,dir){
  const all=uiFolders(),key=uiRepoKey(p);
  if(dir)all[key]=dir;else delete all[key];
  try{localStorage.setItem(uiFolderStore,JSON.stringify(all));}catch{}
}
function uiLaunch(p,intent,id){
  const {provider,host,project}=p.identity;
  return agentLaunch(id,{prompt:uiBrief(p,intent),dir:agentFolder(uiFolders()[uiRepoKey(p)]),repo:project,
    provider:provider==='github'&&host==='github.com'?'github':provider});
}
// Codex and opencode have no link that opens their terminal app, so on the local dashboard "Abrir" asks this computer's
// server to open a terminal with the same read-only command. The Codex app has its own link.
const uiTerminalAgents=new Set(['codex','opencode']);
const uiStartStore='diffround-start-v1';
function uiStartAgent(){
  try{const v=localStorage.getItem(uiStartStore);return v==='mark'||v&&Object.hasOwn(agentTargets,v)?v:'claude-code';}catch{return 'claude-code';}
}
function uiSetStartAgent(v){try{localStorage.setItem(uiStartStore,v);}catch{}}
function uiFollow(link){const a=document.createElement('a');a.href=link;a.rel='noopener noreferrer';a.click();}
// Opens one agent with this PR's instruction. Links are followed at once, inside the click, so the browser lets them through.
async function uiOpenAgent(p,intent,id){
  const l=uiLaunch(p,intent,id);
  if(uiTerminalAgents.has(id)&&uiLive){
    const dir=agentFolder(uiFolders()[uiRepoKey(p)]);
    const res=await fetch('/api/agents/open',{method:'POST',cache:'no-store',headers:{'X-DiffRound-Request':'1','Content-Type':'application/json'},
      body:JSON.stringify({target:id,prompt:uiBrief(p,intent),...(dir?{dir}:{})})});
    const result=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(typeof result.error==='string'?result.error:'Não consegui abrir o terminal.');
    return 'Abri o '+l.name+' num terminal deste computador, em modo '+(id==='codex'?'só leitura':'de plano')+'.';
  }
  const link=l.link||l.app;
  if(!link)throw new Error(uiTerminalAgents.has(id)&&!uiLive?'Na demo nada abre. No dashboard local, o Abrir abre o '+l.name+' num terminal.':
    'A instrução não cabe no link. Use Copiar comando.');
  uiFollow(link);
  return 'Abrindo o '+l.name+'. Se nada acontecer, o app não está instalado ou ainda não registrou o link: use o comando.';
}
function uiAgentRows(p,intent){
  const start=uiStartAgent();
  return Object.keys(agentTargets).map(id=>{
    const l=uiLaunch(p,intent,id),style=id===start||start==='mark'&&id==='claude-code'?'primary':'quiet';
    const terminal=uiTerminalAgents.has(id)&&(uiLive||!l.app);
    const open=terminal?'<button type="button" class="'+style+'" data-action="terminal-agent" data-agent="'+id+'">Abrir</button>':
      l.link||l.app?'<a class="'+style+'" href="'+uiEsc(l.link||l.app)+'" data-action="open-agent" data-agent="'+id+'">Abrir</a>':'';
    const app=terminal&&l.app?'<a class="quiet" href="'+uiEsc(l.app)+'" data-action="open-agent" data-agent="'+id+'">No app</a>':'';
    const note=l.note||(id==='codex'&&terminal?'Abre num terminal deste computador, em modo só leitura. No app abre o app do Codex.':
      id==='opencode'?'Abre num terminal deste computador, no agente plan, que não edita arquivos.':'');
    return '<div class="agent-row"><b>'+uiEsc(l.name)+'</b><span class="agent-actions">'+open+app+
      (l.command?'<button type="button" class="quiet" data-action="copy-agent" data-agent="'+id+'">Copiar comando</button>':'')+
      '</span>'+(note?'<span class="caption mini">'+uiEsc(note)+'</span>':'')+'</div>';
  }).join('');
}
function uiStartHtml(){
  const start=uiStartAgent();
  const option=(v,label)=>'<option value="'+v+'"'+(v===start?' selected':'')+'>'+uiEsc(label)+'</option>';
  return '<label for="start-agent">Ao clicar em Iniciar revisão</label><select id="start-agent">'+option('mark','Só marcar na fila')+
    Object.keys(agentTargets).map(id=>option(id,'Marcar e abrir o '+agentTargets[id].name)).join('')+'</select>';
}
function uiAgentSection(p,intent){
  const saved=String(uiFolders()[uiRepoKey(p)]??'');
  return '<section class="agent-launch" aria-labelledby="agent-title"><h3 id="agent-title">Abrir no agente</h3>'+
    '<label for="agent-folder">Pasta local de '+uiEsc(p.repo)+' <span class="caption">(opcional)</span></label>'+
    '<input id="agent-folder" type="text" spellcheck="false" autocomplete="off" placeholder="/Users/voce/code/'+uiEsc(String(p.repo).split('/').pop())+'" value="'+uiEsc(saved)+'">'+
    '<p class="caption mini" id="agent-folder-state" role="status"></p>'+
    '<div id="agent-rows">'+uiAgentRows(p,intent)+'</div>'+
    '<p class="caption mini">Os links só preenchem a instrução no app, e você confere antes de enviar. Os comandos e o terminal abrem o agente em modo de leitura ou de plano.</p>'+
    '<div class="start-agent">'+uiStartHtml()+'</div></section>';
}
function uiSelect(p,trigger){
  uiFocus=p.key;uiRender();
  const row=[...uiId('feed').querySelectorAll('[data-key]')].find(b=>b.dataset.key===p.key);
  if(uiMedium())uiDialog('detail',p,row??trigger);
  else row?.focus();
}
async function uiCopy(v){
  const status=uiId('clipboard-state');if(!status)return;
  try{await navigator.clipboard.writeText(v);status.textContent='Copiado. Nenhum agente foi executado.';}
  catch{
    const field=uiId('instruction');field.value=v;field.focus();field.select();
    let ok=false;try{ok=document.execCommand('copy');}catch{}
    status.textContent=ok?'Copiado. Nenhum agente foi executado.':'Não copiou automaticamente. O texto está selecionado para copiar.';
  }
}
// Trophies: the local server keeps them for a connected queue; the demo and snapshots keep them in this browser.
const uiTrophyStore='diffround-trophies-v1';
let uiTrophyView=null,uiTrophyLoading=false;
function uiTrophyRead(){try{return trophyClean(JSON.parse(localStorage.getItem(uiTrophyStore)));}catch{return trophyEmpty();}}
function uiTrophyShow(view,unlocked){
  uiTrophyView=view;
  const won=view.filter(t=>t.unlocked).length;
  uiId('trophy-count').textContent=won+'/'+view.length;
  uiId('trophies').setAttribute('aria-label','Troféus, '+won+' de '+view.length);
  if(unlocked?.length)uiToast((unlocked.length===1?'Troféu conquistado: ':'Troféus conquistados: ')+unlocked.join(', ')+'.');
  if(uiPopup?.kind==='trophies')uiId('sheet').innerHTML=uiTrophiesHtml();
}
function uiTrophyLocal(took=null){
  if(uiConnected||uiLive)return;
  const before=localStorage.getItem(uiTrophyStore);
  const {state,unlocked}=trophyRecord(uiTrophyRead(),{rows:workspaceRows(uiData,{local:uiLocal}),took});
  const text=JSON.stringify(state);
  if(text!==before)try{localStorage.setItem(uiTrophyStore,text);}catch{}
  uiTrophyShow(trophyView(state),unlocked.map(t=>t.name));
}
function uiTrophiesHtml(){
  const view=uiTrophyView??trophyView(trophyEmpty()),won=view.filter(t=>t.unlocked).length;
  return uiHeader('Troféus')+'<p>'+(won?'Você tem '+won+' de '+view.length+'.':'Nenhum ainda. O primeiro vem quando você começa uma revisão.')+
    ' Contados só '+(uiConnected?'neste computador':'neste navegador')+', a partir da sua fila. Nada é publicado.</p>'+
    (uiTrophyLoading?'<p class="caption" role="status">Carregando…</p>':'')+
    '<ul class="trophy-list">'+view.map(t=>'<li class="trophy'+(t.unlocked?' won':'')+'"><span class="trophy-mark">'+uiIcon('trophy')+'</span>'+
      '<div><b>'+uiEsc(t.name)+'</b><span>'+uiEsc(t.description)+'</span>'+
      (t.unlocked?'<span class="trophy-state">Conquistado em '+new Date(t.at).toLocaleDateString('pt-BR')+'</span>':
        '<span class="trophy-state">'+(t.goal>1?t.value+' de '+t.goal:'Ainda não')+'</span>'+
        (t.goal>1?'<span class="trophy-bar" aria-hidden="true"><span style="width:'+Math.round(100*t.value/t.goal)+'%"></span></span>':''))+
      '</div></li>').join('')+'</ul>';
}
async function uiTrophies(trigger){
  if(uiConnected||uiLive){
    uiTrophyLoading=!uiTrophyView;uiDialog('trophies',null,trigger);
    try{
      const res=await fetch('/api/trophies/read',{method:'POST',headers:{'X-DiffRound-Request':'1'},cache:'no-store'});
      const result=await res.json();
      if(res.ok&&Array.isArray(result.trophies)){uiTrophyLoading=false;uiTrophyShow(result.trophies);}
      else throw new Error(result.error);
    }catch(e){uiTrophyLoading=false;if(uiPopup?.kind==='trophies'){uiId('sheet').innerHTML=uiTrophiesHtml();uiToast(e?.message||'Não consegui ler seus troféus.');}}
    return;
  }
  uiDialog('trophies',null,trigger);
}
async function uiApply(action,p){
  if(!p)return;
  if(action==='packet'){if(p.hidden)return;uiDialog('packet',p);return;}
  if(action!=='take'&&action!=='hide')return;
  const prop=action==='take'?'taken':'hidden',next=!p[prop];
  if(action==='take'&&!p.taken&&!p.pending||uiMarkBusy)return;
  // Opening first keeps the click's permission to follow an app link.
  const startWith=action==='take'&&next?uiStartAgent():'mark';
  // The demo and a snapshot only say what would open; the local dashboard opens it.
  const opening=startWith==='mark'?null:!uiLive?Promise.resolve('No dashboard local, isso também abre o '+agentTargets[startWith].name+'.'):
    uiOpenAgent(p,'review',startWith).catch(error=>error.message||'Não consegui abrir o agente.');
  if(uiConnected){
    const version=uiSyncVersion;
    uiMarkBusy=true;
    try{
      const res=await fetch('/api/queue/write',{method:'POST',headers:{'X-DiffRound-Request':'1','Content-Type':'application/json'},
        body:JSON.stringify({id:p.key,mark:prop,value:next}),cache:'no-store'});
      const result=await res.json();
      if(version!==uiSyncVersion||!uiConnected)return;
      if(!res.ok)throw new Error(result.error||'Não foi possível marcar a revisão.');
      uiLocal=Object.assign(uiEmptyMarks(),result.local);
      if(Array.isArray(result.trophies))uiTrophyShow(result.trophies,result.unlocked);
    }catch(error){uiToast(error.message||'Não foi possível marcar a revisão.');return;}
    finally{uiMarkBusy=false;}
  }else{
    if(action==='take'&&next)uiTrophyLocal(p);
    uiLocal[p.key]={...uiLocal[p.key],[prop]:next};
    uiSave();
  }
  const updated=workspaceRows(uiData,{local:uiLocal}).find(r=>r.key===p.key);
  if(updated){uiView=inboxSection(updated);uiFocus=updated.key;}
  if(uiId('dialog').open)uiId('dialog').close();
  uiRender();
  uiId('queue-heading').focus();
  const done=action==='take'?(next?'Revisão iniciada. Está em Acompanhando.':'PR devolvido à fila correspondente.'):(next?'PR guardado em Fora da fila.':'PR restaurado na mesa.');
  uiToast(opening?done+' '+await opening:done);
}
uiId('next').addEventListener('click',async()=>{
  const p=nextInboxChange(uiRows);if(!p||uiView!=='now')return;
  await uiApply('take',p);
  const row=uiRows.find(candidate=>candidate.key===p.key);
  if(row&&uiMedium())uiSelect(row,uiId('queue-heading'));
});
uiId('nav').addEventListener('click',e=>{
  const b=e.target.closest('[data-view]');if(!b)return;uiView=b.dataset.view;uiFocus='';uiRender();uiId('queue-heading').focus();
});
uiId('feed').addEventListener('click',e=>{
  if(e.target.closest('[data-action=clear]')){uiClear();uiRender();uiId('search').focus();return;}
  const b=e.target.closest('[data-key]'),p=uiRows.find(row=>row.key===b?.dataset.key);if(p)uiSelect(p,b);
});
uiId('inspector').addEventListener('click',e=>{
  const a=e.target.closest('[data-action]');if(a)uiApply(a.dataset.action,uiRows.find(p=>p.key===uiFocus));
});
uiId('filters').addEventListener('click',()=>{
  const panel=uiId('filter-panel');panel.hidden=!panel.hidden;uiId('filters').setAttribute('aria-expanded',String(!panel.hidden));
});
for(const id of ['repo','origin','sort','search'])uiId(id).addEventListener(id==='search'?'input':'change',uiRender);
uiId('trophies').addEventListener('click',e=>void uiTrophies(e.currentTarget));
uiId('prompt-settings').addEventListener('click',e=>uiPromptsSheet(null,e.currentTarget));
uiId('source').addEventListener('click',()=>uiDialog('source'));
uiId('connections').addEventListener('click',e=>void uiConnections(e.currentTarget));
uiId('refresh').addEventListener('click',()=>{
  if(uiLive){void uiLoadRemote();return;}
  if(!uiDemo){uiId('snapshot').click();return;}
  if(uiRound){uiToast('O cenário já recebeu o commit novo. Você pode restaurar a demo em Fonte de dados.');return;}
  uiRound=1;uiSeed();uiSave();uiClear();uiView='now';uiFocus='';
  uiRender();uiTrophyLocal();uiToast('atlas/infra #16 voltou pra sua fila com um commit novo.');
});
uiId('dialog').addEventListener('close',()=>{
  if(uiId('dialog').open)return;
  uiPopup=null;
  if(uiTrigger?.isConnected)uiTrigger.focus();else uiId('queue-heading').focus();
});
uiId('sheet').addEventListener('input',e=>{
  const pickSearch=e.target.dataset?.pickSearch;
  if(pickSearch&&uiPick[pickSearch]){uiPick[pickSearch].query=e.target.value;uiPickRedraw(pickSearch);return;}
  if(e.target.id!=='agent-folder'||!uiPopup?.p)return;
  const {p,intent}=uiPopup,value=e.target.value.trim(),dir=agentFolder(value);
  uiSaveFolder(p,dir);
  uiId('agent-folder-state').textContent=value&&!dir?'Use o caminho completo da pasta, como /Users/voce/code/api.':'';
  uiId('agent-rows').innerHTML=uiAgentRows(p,intent);
});
uiId('sheet').addEventListener('change',e=>{
  if(e.target.id==='auto-refresh'){
    try{localStorage.setItem(uiAutoStore,e.target.checked?'on':'off');}catch{}
    uiAutoSchedule();
    uiToast(e.target.checked?'A fila vai se atualizar sozinha a cada 2 minutos.':'Atualização automática desligada.');
    return;
  }
  if(e.target.id==='start-agent'&&uiPopup?.p){
    uiSetStartAgent(e.target.value);
    uiId('agent-rows').innerHTML=uiAgentRows(uiPopup.p,uiPopup.intent);
    uiRender();
    const status=uiId('clipboard-state');
    if(status)status.textContent=e.target.value==='mark'?'Iniciar revisão agora só marca o PR na fila.':
      'Iniciar revisão agora também abre o '+agentTargets[e.target.value].name+'.';
    return;
  }
  const id=e.target.dataset?.pick,x=id&&uiPick[id];
  if(!x||e.target.type!=='checkbox')return;
  const repo=e.target.value;
  if(e.target.checked){if(x.selected.length<uiPickMax&&!x.selected.some(r=>uiSame(r,repo)))x.selected.push(repo);}
  else x.selected=x.selected.filter(r=>!uiSame(r,repo));
  uiPickRedraw(id);
  uiId('repo-list-'+id)?.querySelector('input[value="'+CSS.escape(repo)+'"]')?.focus();
});
uiId('sheet').addEventListener('keydown',e=>{
  const id=e.target.dataset?.pickSearch;
  if(id&&e.key==='Enter'){e.preventDefault();uiId('repo-list-'+id)?.querySelector('.repo-add:not([disabled])')?.click();}
});
uiId('sheet').addEventListener('click',async e=>{
  const a=e.target.closest('[data-action]')?.dataset.action;
  if(!a||!uiPopup)return;
  const {p,intent}=uiPopup;
  if(a==='close'){uiId('dialog').close();return;}
  if(a==='device-start'&&uiPopup.kind==='connections'){void uiDeviceStart(e.target.closest('[data-action]'));return;}
  if(a==='device-copy'&&uiDevice){
    try{await navigator.clipboard.writeText(uiDevice.code);uiToast('Código copiado.');}
    catch{uiToast('Não consegui copiar. Digite o código '+uiDevice.code+'.');}
    return;
  }
  if(a==='device-cancel'){
    uiDeviceStop();uiDeviceRender();
    if(uiLive)void uiConnectionRequest('/api/github/device/cancel').catch(()=>{});
    return;
  }
  if(a==='toggle-token'&&uiPopup.kind==='connections'){
    const id=e.target.closest('[data-action]').dataset.provider;
    if(uiTokenOpen.has(id))uiTokenOpen.delete(id);else uiTokenOpen.add(id);
    uiId('sheet').innerHTML=uiConnectionsHtml();uiId('token-'+id)?.focus();return;
  }
  if((a==='save-token'||a==='forget-token')&&uiPopup.kind==='connections'){
    const button=e.target.closest('[data-action]'),id=button.dataset.provider,state=uiId('connection-state');
    const field=uiId('token-'+id),email=uiId('email-'+id);
    const token=a==='forget-token'?null:(field?.value||'').trim();
    if(field)field.value='';
    if(a==='save-token'&&!token){state.textContent='Cole o token antes de testar.';return;}
    button.disabled=true;state.textContent=a==='save-token'?'Testando o token com o '+uiProvider(id)+'…':'Apagando o token deste computador…';
    try{
      let result;
      if(uiLive)result=await uiConnectionRequest('/api/credentials/write',{provider:id,token,...(email&&email.value.trim()?{email:email.value.trim()}:{})});
      else{
        uiDemoSetup={...uiDemoSetup,providers:uiDemoSetup.providers.map(c=>c.id!==id?c:{...c,credential:token?{found:true,source:'saved',login:'voce-demo'}:{found:false,source:null}})};
        result={...uiDemoSetup,login:token?'voce-demo':undefined,active:false};
      }
      uiSetup=result;uiTokenOpen.delete(id);
      if(uiPopup?.kind!=='connections')return;
      uiId('sheet').innerHTML=uiConnectionsHtml();
      const now=uiId('connection-state');
      if(!token){now.textContent='Token apagado deste computador.';if(uiLive&&!result.active){uiConnected=false;void uiLoadRemote();}return;}
      now.textContent='Conectado como '+(result.login||'sua conta')+'.'+(result.warning?' '+result.warning:'');
      const row=result.providers.find(c=>c.id===id);
      if(row&&!row.repos.length)await uiDiscover(id,null);
      else if(uiLive&&result.active){uiConnected=false;void uiLoadRemote();}
    }catch(err){
      button.disabled=false;
      const now=uiId('connection-state');if(now)now.textContent=err.message||'Não consegui testar o token.';
    }
    return;
  }
  if((a==='save-connection'||a==='remove-connection')&&uiPopup.kind==='connections'){
    const button=e.target.closest('[data-action]'),id=button.dataset.provider;
    const repos=a==='remove-connection'?null:[...(uiPick[id]?.selected??[])];
    button.disabled=true;
    try{
      let result;
      if(uiLive)result=await uiConnectionRequest('/api/connections/write',{provider:id,repos:repos&&repos.length?repos:null});
      else{
        uiDemoSetup={...uiDemoSetup,providers:uiDemoSetup.providers.map(c=>c.id!==id?c:{...c,repos:(repos||[]).slice(0,5)})};
        result={...uiDemoSetup,active:false,warning:'Na demo, as conexões não são salvas.'};
      }
      uiSetup=result;
      if(uiPopup?.kind!=='connections')return;
      uiId('sheet').innerHTML=uiConnectionsHtml();
      uiId('connection-state').textContent=result.warning||(result.active?'Conexão salva. Buscando sua fila…':'Conexão salva. Falta o login para começar a buscar.');
      if(result.active){uiConnected=false;void uiLoadRemote();}
    }catch(err){
      button.disabled=false;
      const state=uiId('connection-state');if(state)state.textContent=err.message||'Não consegui salvar a conexão.';
    }
    return;
  }
  if(a==='add-repo'&&uiPopup.kind==='connections'){
    const id=e.target.closest('[data-action]').dataset.provider,x=uiPick[id];
    const typed=(x?.query||'').trim();
    if(x&&uiRefOk(typed)&&x.selected.length<uiPickMax&&!x.selected.some(r=>uiSame(r,typed))){
      x.selected.push(typed);x.query='';
      const search=uiId('repo-search-'+id);if(search){search.value='';search.focus();}
      uiPickRedraw(id);
    }
    return;
  }
  if(a==='discover-connection'&&uiPopup.kind==='connections'){
    const button=e.target.closest('[data-action]');
    await uiDiscover(button.dataset.provider,button);
    return;
  }
  if(a==='edit-prompts'&&uiLive){uiPromptsSheet(p,uiTrigger,intent);return;}
  if(a==='return-packet'&&p){uiDialog('packet',p,uiTrigger,intent);return;}
  if(a==='save-prompts'&&uiLive&&uiPopup.kind==='prompts'){
    const popup=uiPopup,button=e.target.closest('[data-action]'),status=uiId('prompt-state');
    const values={review:uiId('prompt-review').value,explain:uiId('prompt-explain').value};
    button.disabled=true;
    try{
      uiPrompts=await uiRequestPrompts('write',values);uiPromptReady=true;
      if(uiPopup===popup){
        if(uiId('prompt-review').value===values.review)uiId('prompt-review').value=uiPrompts.review;
        if(uiId('prompt-explain').value===values.explain)uiId('prompt-explain').value=uiPrompts.explain;
        status.textContent='Instruções salvas neste computador.';
      }
    }catch(err){if(uiPopup===popup)status.textContent=err.message||'Não consegui salvar as instruções.';}
    finally{button.disabled=false;}
    return;
  }
  if(a==='reset'){
    uiDemo=true;uiRound=0;uiLocal=uiEmptyMarks();uiSeed();uiSave();uiView='now';uiFocus='';
    uiClear();uiControls();uiRender();uiId('dialog').close();uiToast('Demo restaurada.');return;
  }
  if(a==='import'){uiId('dialog').close();uiId('snapshot').click();return;}
  if(a==='remote'){uiId('dialog').close();void uiLoadRemote();return;}
  if(a==='download'){
    const url=URL.createObjectURL(new Blob([JSON.stringify(uiRaw,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='snapshot.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);return;
  }
  if(a==='mode-review'||a==='mode-explain'){
    uiDialog('packet',p,uiTrigger,a==='mode-review'?'review':'explain');
    uiId('sheet').querySelector('[aria-pressed=true]')?.focus();return;
  }
  if(a==='copy-json')return uiCopy(JSON.stringify(exportContext(uiData,p),null,2));
  if(a==='copy-brief')return uiCopy(uiBrief(p,intent));
  if(a==='copy-cli')return uiCopy(uiCommand(p,intent));
  if(a==='copy-agent'){const l=uiLaunch(p,intent,e.target.closest('[data-agent]').dataset.agent);return uiCopy(l.command);}
  if(a==='open-agent'){
    const l=uiLaunch(p,intent,e.target.closest('[data-agent]').dataset.agent),status=uiId('clipboard-state');
    if(status)status.textContent='Abrindo o '+l.name+'. Se nada acontecer, o app não está instalado ou ainda não registrou o link: use o comando.';
    return;
  }
  if(a==='terminal-agent'){
    const button=e.target.closest('[data-agent]'),status=uiId('clipboard-state');
    button.disabled=true;
    try{const message=await uiOpenAgent(p,intent,button.dataset.agent);if(status)status.textContent=message;}
    catch(error){if(status)status.textContent=error.message||'Não consegui abrir o agente.';}
    finally{button.disabled=false;}
    return;
  }
  uiApply(a,p);
});
uiId('snapshot').addEventListener('change',async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  try{
    if(file.size>MAX_SNAPSHOT_BYTES)throw new Error();
    const raw=JSON.parse(await file.text()), normalized=normalizeSnapshot(raw);
    if(uiDemo||normalized.viewer!==uiData.viewer)uiLocal=uiEmptyMarks();
    else{
      const existing=new Map(uiData.prs.map(p=>[identityKey(p.identity),p.viewer]));
      const allowed=new Set(normalized.prs.filter(p=>existing.get(identityKey(p.identity))===p.viewer).map(p=>identityKey(p.identity)));
      for(const key of Object.keys(uiLocal))if(!allowed.has(key))delete uiLocal[key];
    }
    uiSyncVersion++;uiLoading=false;uiStatus='';uiConnected=false;uiRaw=raw;uiData=normalized;uiDemo=false;uiView='now';uiFocus='';
    uiClear();uiControls();uiRender();uiTrophyLocal();uiToast('Snapshot aberto localmente.');
  }catch{uiToast('Não foi possível abrir. Use um snapshot v1 de até 5 MiB.');}
});
// Automatic refresh on the local dashboard: every 2 minutes while the tab is visible, paused while it is hidden,
// and slower after a failed read (up to 15 minutes), like `diffround watch`. It can be turned off in Fonte de dados.
const uiAutoStore='diffround-auto-v1',uiAutoEvery=120_000;
let uiLastLoad=0,uiAutoTimer=0,uiAutoFailures=0;
function uiAutoOn(){try{return localStorage.getItem(uiAutoStore)!=='off';}catch{return true;}}
function uiNowCount(){return workspaceRows(uiData,{local:uiLocal}).filter(r=>inboxSection(r)==='now').length;}
function uiAutoSchedule(){
  clearTimeout(uiAutoTimer);uiAutoTimer=0;
  if(!uiLive||!uiAutoOn()||document.visibilityState!=='visible')return;
  const every=Math.min(uiAutoEvery*2**Math.min(uiAutoFailures,3),15*60_000);
  uiAutoTimer=setTimeout(()=>void uiAutoRun(),Math.max(1000,uiLastLoad+every-Date.now()));
}
async function uiAutoRun(){
  uiAutoTimer=0;
  if(!uiLive||!uiAutoOn()||document.visibilityState!=='visible')return;
  if(uiLoading||uiMarkBusy||!uiConnected){uiLastLoad=Date.now();uiAutoSchedule();return;}
  const ok=await uiLoadRemote({quiet:true});
  uiAutoFailures=ok?0:uiAutoFailures+1;
  if(!ok)uiLastLoad=Date.now();
  uiAutoSchedule();
}
document.addEventListener('visibilitychange',uiAutoSchedule);
async function uiLoadRemote({quiet=false}={}){
  if(!uiLive||uiLoading||uiMarkBusy)return false;
  const id=++uiSyncVersion;
  const before=uiConnected?uiNowCount():0;
  uiLoading=true;if(!quiet)uiStatus='Buscando nas origens configuradas…';uiRender();
  try{
    // Only the automatic refresh may reuse the server's last read; anything you start reads the sources again.
    const res=await fetch('/api/snapshot',{method:'POST',headers:{'X-DiffRound-Request':'1',...(quiet?{}:{'X-DiffRound-Fresh':'1'})},cache:'no-store'});
    const result=await res.json();
    if(id!==uiSyncVersion)return false;
    if(!res.ok&&result.setup===true){
      uiStatus='Conecte um repositório para ver sua fila.';
      if(!uiId('dialog').open&&!quiet)void uiConnections(uiId('connections'));
      return false;
    }
    if(!res.ok)throw new Error(typeof result.error==='string'?result.error:'Não consegui atualizar a fila.');
    if(!['github','gitlab','bitbucket','connected'].includes(result.connector))throw new Error('Fonte inesperada no servidor local.');
    const normalized=normalizeSnapshot(result.snapshot,result.connector+'-live');
    if(!uiConnected||normalized.viewer!==uiData.viewer){
      uiLocal=uiEmptyMarks();uiView='now';uiFocus='';uiClear();
    }
    uiConnected=true;uiDemo=false;uiRaw=result.snapshot;uiData=normalized;
    uiLocal=Object.assign(uiEmptyMarks(),result.local);
    if(Array.isArray(result.trophies))uiTrophyShow(result.trophies,result.unlocked);
    uiControls();
    const warnings=Array.isArray(uiRaw.sync?.warnings)?uiRaw.sync.warnings.filter(x=>typeof x==='string').join(' '):'';
    uiStatus=[result.cached?'Usando a leitura dos últimos 30 segundos.':'',warnings].filter(Boolean).join(' ');
    uiLastLoad=Date.now();uiAutoSchedule();
    if(quiet){
      const added=uiNowCount()-before;
      if(!warnings&&added>0)uiToast(added===1?'Um PR novo em Agora.':added+' PRs novos em Agora.');
      if(!warnings)uiStatus='';
    }else if(!warnings)uiToast('Fila atualizada direto das origens.');
    return true;
  }catch(e){
    if(id!==uiSyncVersion)return false;
    uiStatus=(uiConnected?'Última leitura mantida. ':'')+(e.message||'Falha ao consultar os conectores.');
    return false;
  }finally{
    if(id===uiSyncVersion){uiLoading=false;uiRender();}
  }
}
window.addEventListener('focus',async()=>{
  if(!uiConnected||uiLoading||uiMarkBusy)return;
  const version=uiSyncVersion;
  try{
    const res=await fetch('/api/queue/read',{method:'POST',headers:{'X-DiffRound-Request':'1'},cache:'no-store'});
    if(!res.ok)return;
    const {local}=await res.json();
    if(version===uiSyncVersion&&uiConnected&&!uiMarkBusy){
      uiLocal=Object.assign(uiEmptyMarks(),local);
      uiRender();
    }
  }catch{}
});
if(uiLive){
  uiId('prompt-settings').hidden=false;void uiLoadPrompts();
  uiDemo=false;uiLocal=uiEmptyMarks();
  uiRaw={schemaVersion:1,viewer:'local',asOf:new Date().toISOString(),prs:[]};
  uiData=normalizeSnapshot(uiRaw,'connecting');
  uiControls();uiRender();void uiLoadRemote().then(()=>{uiLastLoad=Date.now();uiAutoSchedule();});
}else{
  uiSeed();uiControls();uiRender();uiTrophyLocal();
}
