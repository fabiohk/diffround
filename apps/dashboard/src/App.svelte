<script lang="ts">
  import Connections from "./Connections.svelte";
  import {onMount} from 'svelte';
  import {normalizeSnapshot, MAX_SNAPSHOT_BYTES} from '../../../sources.mjs';
  import {trophyRecord,trophyView,trophyEmpty} from '../../../trophies.mjs';
  import {uiGroups,uiViews,uiMarks} from './views';
  import {native,request,demoSource,demoState,offlineRows,preference,save,type Payload,type Row,type Action,type Prompts,type Trophy} from './dashboard';
  import Inspector from './Inspector.svelte';
  import Packet from './Packet.svelte';

  type View=keyof typeof uiViews;
  const views=Object.keys(uiViews) as View[];
  const menu={trophies:'Troféus',source:'Fonte de dados',connections:'Conexões',prompts:'Prompts'};
  type Sheet=keyof typeof menu|'details'|'packet';
  const icons={trophies:'trophy',source:'box',connections:'layers',prompts:'code'} as const;
  let sheet=$state<Sheet>('source');
  let dialog:HTMLDialogElement;
  let input:HTMLInputElement;
  let view=$state<View>('now');
  let query=$state(''),selected=$state(''),repo=$state(''),origin=$state(''),sort=$state('priority');
  let filters=$state(false),busy=$state(false);
  let mode=$state(native?'Carregando…':'Demo com dados fictícios'),error=$state('');
  let autoRefresh=$state(preference('auto-refresh','on')==='on');
  let theme=$state(preference('theme','system'));
  let prompts=$state<Prompts>({review:'',explain:''});
  let draft=$state<Prompts>({review:'',explain:''});
  const saved=demoState();
  let round=$state(!native&&saved.round);
  let demo=$state(!native);
  let source=demoSource(saved.round);
  let data=normalizeSnapshot(source);
  let marks=saved.marks;

  function saveDemo(){
    if(demo)save('inbox-v2',JSON.stringify({v:3,round:Number(round),local:marks}));
  }
  function seed(advanced:boolean){
    demo=true;round=advanced;
    if(!advanced){marks={};history=trophyEmpty();trophies=trophyView(history);}
    source=demoSource(round);data=normalizeSnapshot(source);
    all=offlineRows(data,marks);saveDemo();dialog.close();
    view='now';query=selected=repo=origin='';sort='priority';
    mode='Demo com dados fictícios';
  }
  async function download(){
    const snapshot=native?await request('export',{}):source;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'}));
    link.download='snapshot.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  let history=trophyEmpty();
  let trophies=$state.raw<Trophy[]>(trophyView(history));
  let all=$state.raw<Row[]>(native?[]:offlineRows(data,marks));
  let rows=$derived.by(()=>{
    const needle=query.trim().toLowerCase();
    const result=all.filter(p=>(!repo||repo===p.repo)&&(!origin||origin===p.instance)&&
      [p.repo,'#'+p.number,p.title,p.stack,p.author,p.authorLabel].join(' ').toLowerCase().includes(needle));
    if(sort==='oldest') result.sort((a,b)=>(b.age??-1)-(a.age??-1));
    if(sort==='size') result.sort((a,b)=>(a.churn??Infinity)-(b.churn??Infinity));
    return result;
  });
  let visible=$derived(rows.filter(row=>row.section===view));
  let current=$derived(visible.find(row=>row.key===selected)??visible[0]);
  let groups=$derived(uiGroups[view].map(([tag,label])=>({label,items:visible.filter(row=>row.group===tag)})));
  let next=$derived(visible.find(p=>!p.yours&&p.lane==='again')??visible.find(p=>!p.yours));

  $effect(()=>{
    const system=matchMedia('(prefers-color-scheme: dark)');
    function apply(){document.documentElement.dataset.diffTheme=theme==='system'?(system.matches?'dark':'light'):theme;}
    apply();save('theme',theme);
    system.addEventListener('change',apply);
    return ()=>system.removeEventListener('change',apply);
  });
  function update(payload:Payload){
    all=payload.rows;mode=payload.mode;
    if(payload.prompts) prompts=payload.prompts;
    if(payload.trophies) trophies=payload.trophies.trophies;
  }
  async function run(action:()=>Promise<void>){
    if(busy)return;
    busy=true;error='';
    try{await action();}catch{error='Não foi possível concluir a ação. Confira a fonte de dados e tente novamente.';}
    finally{busy=false;}
  }
  onMount(()=>{
    if(!native)return;
    void run(async()=>update(await request('rows')));
    const timer=setInterval(()=>{
      if(autoRefresh&&!document.hidden&&!dialog.open&&mode==='Conectores · Só leitura')
        void run(async()=>update(await request('refresh',{})));
    },120000);
    return ()=>clearInterval(timer);
  });
  function show(id:Sheet){
    sheet=id;
    if(id==='prompts')draft={...prompts};
    if(!dialog.open)dialog.showModal();
  }
  function select(row:Row){
    selected=row.key;
    if(matchMedia('(max-width:860px)').matches)show('details');
  }
  function mark(action:Action){
    const row=current;
    if(!row)return;
    dialog.close();
    void run(async()=>{
      if(native){
        update(await request('mark',{key:row.key,action}));
      }
      else{
        const local=marks[row.key]??={};
        if(action==='take'||action==='return') local.taken=action==='take';
        else local.hidden=action==='hide';
        all=offlineRows(data,marks);saveDemo();
        const record=trophyRecord(history,{rows:all as never[],took:action==='take'?row as never:null});
        history=record.state;
        trophies=trophyView(history);
      }
      selected='';
    });
  }
  function load(){
    const file=input.files?.[0];input.value='';
    if(!file)return;
    dialog.close();
    void run(async()=>{
      if(file.size>MAX_SNAPSHOT_BYTES)throw new Error();
      const raw=JSON.parse(await file.text());
      if(native)update(await request('import',raw));
      else{
        data=normalizeSnapshot(raw);source=raw;demo=false;marks={};all=offlineRows(data,marks);
        mode='Snapshot local';history=trophyEmpty();trophies=trophyView(history);
      }
      view='now';query=selected=repo=origin='';sort='priority';
    });
  }
</script>
{#snippet icon(name:keyof typeof uiMarks)}
  <span class="icon" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">{@html uiMarks[name]}</svg></span>
{/snippet}
<a class="skip" href="#queue-heading">Ir para a fila</a>
<div class="shell">
  <aside class="rail">
    <div class="brand">
      <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true"><rect width="36" height="36" rx="9" fill="currentColor"/><path d="M9.5 23.5 21 12m-3.5 13 9-9m-4 9h4v-4" stroke="#13233b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="13" cy="13" r="2" fill="#13233b"/></svg>
      <div><strong>DiffRound</strong><span>Fila de revisão</span></div>
    </div>
    <nav id="nav" aria-label="Visualizações">
      {#each views as key}
        <button class="nav-item" data-view={key} aria-current={view === key ? 'page' : undefined}
          onclick={() => { view = key; selected = ''; }}>
          {@render icon(key==='now'?'inbox':key)}<span class="label">{uiViews[key].name}</span>
          <span class="counter">{rows.filter(row => row.section === key).length}</span>
        </button>
      {/each}
    </nav>
    <div class="rail-bottom">
      {#each Object.keys(menu) as id}
        {@const key=id as keyof typeof menu}
        <button id={key} class="rail-link" aria-label={menu[key]} onclick={()=>show(key)}>
          {@render icon(icons[key])}<span class="rail-text">{menu[key]}</span>
          {#if key==='trophies'}<span class="trophy-count">{trophies.filter(t=>t.unlocked).length}</span>{/if}
        </button>
      {/each}
      <div class="rail-note"><b id="mode">{mode}</b></div>
    </div>
  </aside>
  <main id="main">
    <header class="worktop">
      <div class="statusline"><span class="eyebrow">WORKSPACE</span><b>Fila pessoal</b></div>
      <label class="theme-picker"><span>Tema</span>
        <select bind:value={theme}><option value="system">Sistema</option><option value="light">Claro</option><option value="dark">Escuro</option></select>
      </label>
      {#if native && mode==='Demo com dados fictícios'}
        <button id="refresh" class="quiet" disabled={busy||round} onclick={()=>run(async()=>{update(await request('simulate',{}));round=true;})}>{@render icon('refresh')} Simular novo commit</button>
      {:else if native}
        <button id="refresh" class="quiet" disabled={busy} onclick={()=>run(async()=>update(await request('refresh',{})))}>{@render icon('refresh')} Atualizar</button>
      {:else if demo}
        <button id="refresh" class="quiet" disabled={round} onclick={()=>seed(true)}>{@render icon('refresh')} Simular novo commit</button>
      {/if}
    </header>
    {#if error}<p role="alert">{error}</p>{/if}
    <div class="workgrid">
    <section class="queue" aria-labelledby="queue-heading">
      <header class="queue-head">
        <div class="queue-kicker">
          <span class="eyebrow">{visible.length} {visible.length===1?'mudança':'mudanças'}</span>
          {#if view==='now' && next}<button id="next" class="next" onclick={()=>next&&select(next)}>Pegar próximo</button>{/if}
        </div>
        <h1 id="queue-heading" tabindex="-1">{uiViews[view].title}</h1>
        <p id="queue-description">{uiViews[view].description}</p>
      </header>
      <div class="tools">
        <label class="search">{@render icon('search')}<input id="search" type="search" bind:value={query} placeholder="Buscar título, repo ou #PR" aria-label="Buscar na fila"></label>
        <button id="filters" class="quiet" aria-expanded={filters} onclick={()=>filters=!filters}>{@render icon('filter')}Filtros</button>
      </div>
      <div class="filter-panel" hidden={!filters}>
        <label>Repositório<select id="repo" bind:value={repo}><option value="">Todos</option>
          {#each [...new Set(all.map(p=>p.repo))].sort() as name}<option>{name}</option>{/each}
        </select></label>
        <label>Origem<select id="origin" bind:value={origin}><option value="">Todas</option>
          {#each [...new Set(all.map(p=>p.instance))].sort() as name}<option>{name}</option>{/each}
        </select></label>
        <label>Ordenação<select id="sort" bind:value={sort}><option value="priority">Prioridade</option><option value="oldest">Mais antigos</option><option value="size">Menor mudança</option></select></label>
      </div>
      <div id="feed">
        {#each groups as group}
          {#if group.items.length}
            <section class="group" aria-label={group.label}>
              <h2>{group.label} <span>{group.items.length}</span></h2>
              <div class="group-list">
                {#each group.items as row (row.key)}
                  <div class="entry">
                    <button data-key={row.key} aria-current={current?.key === row.key}
                      onclick={()=>select(row)}>
                      <span class="repo-mark" aria-hidden="true">{row.repo.split('/').at(-1)?.slice(0,2).toUpperCase()}</span>
                      <span>
                        <span class="entry-title">{row.title}</span>
                        <span class="entry-meta">
                          <b>{row.repo} #{row.number}</b>
                          <span>{row.authorLabel || row.author}</span>
                          <span>{row.identity.provider}</span>
                        </span>
                      </span>
                    </button>
                  </div>
                {/each}
              </div>
            </section>
          {/if}
        {/each}
        {#if !visible.length}<p role="status">Nenhuma mudança encontrada.</p>
          {#if native && !all.length && !busy}<button class="primary" onclick={()=>show('connections')}>Configurar conexões</button>{/if}{/if}
      </div>
    </section>
    <aside id="inspector" class="inspector" aria-label="Contexto da mudança">
      {#if current}<Inspector row={current} {mark} packet={()=>show('packet')}/>{:else}<p class="empty-inspect">Selecione uma mudança na fila.</p>{/if}
    </aside>
    </div>
  </main>
</div>
<input id="snapshot" hidden type="file" accept=".json,application/json" bind:this={input} onchange={load}>
<dialog id="dialog" bind:this={dialog} aria-labelledby="dialog-title" onclose={()=>sheet='source'}>
  <div class="sheet">
    <div class="sheet-head">
      <h2 id="dialog-title">{sheet==='details'?'Detalhes':sheet==='packet'?'Contexto pro agente':menu[sheet]}</h2>
      <button class="quiet" aria-label="Fechar" onclick={()=>dialog.close()}>{@render icon('close')}</button>
    </div>
    {#if sheet==='details' && current}
      <Inspector row={current} {mark} packet={()=>show('packet')}/>
    {:else if sheet==='packet' && current}
      <Packet row={current} {prompts} connected={mode==='Conectores · Só leitura'}/>
    {:else if sheet==='source'}
      <p>{mode} · {all.length} mudanças</p>
      {#if native && mode==='Conectores · Só leitura'}
        <label><input type="checkbox" bind:checked={autoRefresh} onchange={e=>save('auto-refresh',e.currentTarget.checked?'on':'off')}> Atualizar a cada 2 minutos</label>
      {/if}
      <button class="primary" data-action="import" onclick={()=>input.click()}>Abrir snapshot</button>
      <button class="secondary" disabled={busy||mode==='Sem conexões'} onclick={()=>run(download)}>Exportar snapshot</button>
      {#if native && mode==='Demo com dados fictícios'}
        <button class="quiet" onclick={()=>run(async()=>{update(await request('refresh',{}));round=false;dialog.close();})}>Restaurar demonstração</button>
      {:else if !native}
        <button class="quiet" onclick={()=>seed(false)}>Restaurar demonstração</button>
      {/if}
      <p>Use um snapshot v1 em JSON de até 5 MiB.</p>
    {:else if sheet==='trophies'}
      {#each trophies as t}
        <div class="trophy" class:won={t.unlocked}><span class="trophy-mark">{@render icon('trophy')}</span><div><b>{t.name} · {t.value}/{t.goal}</b><span>{t.description}</span></div></div>
      {/each}
    {:else if sheet==='prompts'}
      <label>Revisão<textarea maxlength="1200" bind:value={draft.review}></textarea></label>
      <label>Explicação<textarea maxlength="1200" bind:value={draft.explain}></textarea></label>
      <button class="primary" disabled={busy} onclick={()=>run(async()=>{
        prompts=native?await request<Prompts>('prompts',draft):{...draft};dialog.close();
      })}>Salvar</button>
      {#if error}<p role="alert">{error}</p>{/if}
    {:else if sheet==='connections'}
      <Connections simulate={mode==='Demo com dados fictícios'||mode==='Snapshot local'}/>
    {/if}
  </div>
</dialog>
<style>
  .entry-title,.sheet {overflow-wrap:anywhere}
  [role="alert"],[role="status"] {padding:1rem}
  @media(max-width:860px){
    #refresh {font-size:.75rem;padding-inline:4px}
    .rail-bottom .rail-text {display:none}
    .rail-bottom .icon {display:inline-flex}
    .rail-bottom .rail-link {padding:4px}
    .inspector {display:none}
  }
  @media(max-width:480px){ .statusline {display:none} }
</style>
