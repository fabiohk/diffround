<script lang="ts">
  import {label, display, language, chooseLanguage} from './i18n.svelte';
  import Connections from "./Connections.svelte";
  import {onMount} from 'svelte';
  import {uiGroups,uiViews,uiMarks} from './views';
  import {native,request,demoSource,demoState,offlineRows,preference,save,type Payload,type Row,type Action,type Prompts,type Trophy} from './dashboard';
  import Inspector from './Inspector.svelte';
  import Packet from './Packet.svelte';

  $effect(()=>{
    document.documentElement.lang=language.code;
    document.title='DiffRound · '+label('Sua fila de revisão');
  });

  const MAX_SNAPSHOT_BYTES=5*1024*1024;
  type View=keyof typeof uiViews;
  const views=Object.keys(uiViews) as View[];
  const menu={trophies:'Troféus',source:'Fonte de dados',connections:'Conexões',prompts:'Prompts'} as const;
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
  let source:unknown=native?null:demoSource(saved.round);

  let marks=saved.marks;

  function saveDemo(){
    if(demo)save('inbox-v2',JSON.stringify({v:3,round:Number(round),local:marks}));
  }
  function seed(advanced:boolean){
    demo=true;round=advanced;
    if(!advanced){marks={};history=null;}
    source=demoSource(round);
    applyOffline(offlineRows(source,marks,history));saveDemo();dialog.close();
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
  let history:unknown=null;
  let trophies=$state.raw<Trophy[]>([]);
  let all=$state.raw<Row[]>([]);
  function applyOffline(result:ReturnType<typeof offlineRows>){
    history=result.history;
    trophies=result.trophies;
    all=result.rows;
  }
  if(!native){
    try{applyOffline(offlineRows(source,marks,history));}
    catch{error='Não foi possível iniciar o motor de revisão. Recarregue a página.';}
  }
  // Only the built-in demo has translated titles. Leave snapshots and provider data intact.
  let items=$derived(mode==='Demo com dados fictícios' && language.code==='en'
    ? all.map(row=>({...row,title:display(row.title)})) : all);
  let rows=$derived.by(()=>{
    const needle=query.trim().toLowerCase();
    const result=items.filter(p=>(!repo||repo===p.repo)&&(!origin||origin===p.instance)&&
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
        applyOffline(offlineRows(source,marks,history,action==='take'?row:undefined));
        saveDemo();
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
        applyOffline(offlineRows(raw,{},null));source=raw;demo=false;marks={};
        mode='Snapshot local';
      }
      view='now';query=selected=repo=origin='';sort='priority';
    });
  }
</script>
{#snippet icon(name:keyof typeof uiMarks)}
  <span class="icon" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">{@html uiMarks[name]}</svg></span>
{/snippet}
<a class="skip" href="#queue-heading">{label('Ir para a fila')}</a>
<div class="shell">
  <aside class="rail">
    <div class="brand">
      <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true"><rect width="36" height="36" rx="9" fill="currentColor"/><path d="M9.5 23.5 21 12m-3.5 13 9-9m-4 9h4v-4" stroke="#13233b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="13" cy="13" r="2" fill="#13233b"/></svg>
      <div><strong>DiffRound</strong><span>{label('Fila de revisão')}</span></div>
    </div>
    <nav id="nav" aria-label={label('Visualizações')}>
      {#each views as key}
        <button class="nav-item" data-view={key} aria-current={view === key ? 'page' : undefined}
          onclick={() => { view = key; selected = ''; }}>
          {@render icon(key==='now'?'inbox':key)}<span class="label">{label(uiViews[key].name)}</span>
          <span class="counter">{rows.filter(row => row.section === key).length}</span>
        </button>
      {/each}
    </nav>
    <div class="rail-bottom">
      {#each Object.keys(menu) as id}
        {@const key=id as keyof typeof menu}
        <button id={key} class="rail-link" aria-label={label(menu[key])} onclick={()=>show(key)}>
          {@render icon(icons[key])}<span class="rail-text">{label(menu[key])}</span>
          {#if key==='trophies'}<span class="trophy-count">{trophies.filter(t=>t.unlocked).length}</span>{/if}
        </button>
      {/each}
      <div class="rail-note"><b id="mode">{display(mode)}</b></div>
    </div>
  </aside>
  <main id="main">
    <header class="worktop">
      <div class="statusline"><span class="eyebrow">WORKSPACE</span><b>{label('Fila pessoal')}</b></div>
      <label class="theme-picker">
        <span>{label('Idioma')}</span>
        <select id="language" value={language.code} onchange={e=>chooseLanguage(e.currentTarget.value)}>
          <option lang="en" value="en">EN</option>
          <option lang="pt-BR" value="pt-BR">PT-BR</option>
        </select>
      </label>
      <label class="theme-picker"><span>{label('Tema')}</span>
        <select bind:value={theme}><option value="system">{label('Sistema')}</option><option value="light">{label('Claro')}</option><option value="dark">{label('Escuro')}</option></select>
      </label>
      {#if native && mode==='Demo com dados fictícios'}
        <button id="refresh" class="quiet" disabled={busy||round} onclick={()=>run(async()=>{update(await request('simulate',{}));round=true;})}>{@render icon('refresh')} {label('Simular novo commit')}</button>
      {:else if native}
        <button id="refresh" class="quiet" disabled={busy} onclick={()=>run(async()=>update(await request('refresh',{})))}>{@render icon('refresh')} {label('Atualizar')}</button>
      {:else if demo}
        <button id="refresh" class="quiet" disabled={round} onclick={()=>seed(true)}>{@render icon('refresh')} {label('Simular novo commit')}</button>
      {/if}
    </header>
    {#if error}<p role="alert">{display(error)}</p>{/if}
    <div class="workgrid">
    <section class="queue" aria-labelledby="queue-heading">
      <header class="queue-head">
        <div class="queue-kicker">
          <span class="eyebrow">{visible.length} {label(visible.length===1?'mudança':'mudanças')}</span>
          {#if view==='now' && next}<button id="next" class="next" onclick={()=>next&&select(next)}>{label('Pegar próximo')}</button>{/if}
        </div>
        <h1 id="queue-heading" tabindex="-1">{label(uiViews[view].title)}</h1>
        <p id="queue-description">{label(uiViews[view].description)}</p>
      </header>
      <div class="tools">
        <label class="search">{@render icon('search')}<input id="search" type="search" bind:value={query} placeholder={label('Buscar título, repo ou #PR')} aria-label={label('Buscar na fila')}></label>
        <button id="filters" class="quiet" aria-expanded={filters} onclick={()=>filters=!filters}>{@render icon('filter')}{label('Filtros')}</button>
      </div>
      <div class="filter-panel" hidden={!filters}>
        <label>{label('Repositório')}<select id="repo" bind:value={repo}><option value="">{label('Todos')}</option>
          {#each [...new Set(all.map(p=>p.repo))].sort() as name}<option>{name}</option>{/each}
        </select></label>
        <label>{label('Origem')}<select id="origin" bind:value={origin}><option value="">{label('Todas')}</option>
          {#each [...new Set(all.map(p=>p.instance))].sort() as name}<option>{name}</option>{/each}
        </select></label>
        <label>{label('Ordenação')}<select id="sort" bind:value={sort}><option value="priority">{label('Prioridade')}</option><option value="oldest">{label('Mais antigos')}</option><option value="size">{label('Menor mudança')}</option></select></label>
      </div>
      <div id="feed">
        {#each groups as group}
          {#if group.items.length}
            <section class="group" aria-label={label(group.label)}>
              <h2>{label(group.label)} <span>{group.items.length}</span></h2>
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
        {#if !visible.length}<p role="status">{label('Nenhuma mudança encontrada.')}</p>
          {#if native && !all.length && !busy}<button class="primary" onclick={()=>show('connections')}>{label('Configurar conexões')}</button>{/if}{/if}
      </div>
    </section>
    <aside id="inspector" class="inspector" aria-label={label('Contexto da mudança')}>
      {#if current}<Inspector row={current} {mark} packet={()=>show('packet')}/>{:else}<p class="empty-inspect">{label('Selecione uma mudança na fila.')}</p>{/if}
    </aside>
    </div>
  </main>
</div>
<input id="snapshot" hidden type="file" accept=".json,application/json" bind:this={input} onchange={load}>
<dialog id="dialog" bind:this={dialog} aria-labelledby="dialog-title" onclose={()=>sheet='source'}>
  <div class="sheet">
    <div class="sheet-head">
      <h2 id="dialog-title">{label(sheet==='details'?'Detalhes':sheet==='packet'?'Contexto pro agente':menu[sheet])}</h2>
      <button class="quiet" aria-label={label('Fechar')} onclick={()=>dialog.close()}>{@render icon('close')}</button>
    </div>
    {#if sheet==='details' && current}
      <Inspector row={current} {mark} packet={()=>show('packet')}/>
    {:else if sheet==='packet' && current}
      <Packet row={current} {prompts} connected={mode==='Conectores · Só leitura'}/>
    {:else if sheet==='source'}
      <p>{display(mode)} · {all.length} {label(all.length===1?'mudança':'mudanças')}</p>
      {#if native && mode==='Conectores · Só leitura'}
        <label><input type="checkbox" bind:checked={autoRefresh} onchange={e=>save('auto-refresh',e.currentTarget.checked?'on':'off')}> {label('Atualizar a cada 2 minutos')}</label>
      {/if}
      <button class="primary" data-action="import" onclick={()=>input.click()}>{label('Abrir snapshot')}</button>
      <button class="secondary" disabled={busy||mode==='Sem conexões'} onclick={()=>run(download)}>{label('Exportar snapshot')}</button>
      {#if native && mode==='Demo com dados fictícios'}
        <button class="quiet" onclick={()=>run(async()=>{update(await request('refresh',{}));round=false;dialog.close();})}>{label('Restaurar demonstração')}</button>
      {:else if !native}
        <button class="quiet" onclick={()=>seed(false)}>{label('Restaurar demonstração')}</button>
      {/if}
      <p>{label('Use um snapshot v1 em JSON de até 5 MiB.')}</p>
    {:else if sheet==='trophies'}
      {#each trophies as t}
        <div class="trophy" class:won={t.unlocked}><span class="trophy-mark">{@render icon('trophy')}</span><div><b>{display(t.name)} · {t.value}/{t.goal}</b><span>{display(t.description)}</span></div></div>
      {/each}
    {:else if sheet==='prompts'}
      <label>{label('Revisão')}<textarea maxlength="1200" bind:value={draft.review}></textarea></label>
      <label>{label('Explicação')}<textarea maxlength="1200" bind:value={draft.explain}></textarea></label>
      <button class="primary" disabled={busy} onclick={()=>run(async()=>{
        prompts=native?await request<Prompts>('prompts',draft):{...draft};dialog.close();
      })}>{label('Salvar')}</button>
      {#if error}<p role="alert">{display(error)}</p>{/if}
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
  .worktop {grid-template-columns:minmax(0,1fr) auto auto auto}
  @media(max-width:600px){
    .worktop {grid-template-columns:auto auto auto;justify-content:space-between}
    .statusline {display:none}
  }
</style>
