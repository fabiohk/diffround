<script lang="ts">
  import {agentTargets,agentLaunch,agentFolder} from '../../../agents.mjs';
  import {agentBrief} from '../../../workspace.mjs';
  import {type Row,type Prompts,native,request,preference,save} from './dashboard';
  let {row,prompts,connected}:{row:Row;prompts:Prompts;connected:boolean}=$props();
  let target=$state(preference('target','codex'));
  let folder=$state('');
  $effect(()=>{folder=preference('folder-'+row.repo,'');});
  async function openTerminal(){
    try{
      await request('terminal',{target,folder,key:row.key,head:row.head,explain:intent==='explain'});
      save('folder-'+row.repo,folder);
      status='Terminal solicitado.';
    }catch{status='Não foi possível abrir o terminal. Use Copiar comando.';}
  }
  let intent=$state<'review'|'explain'>('review');
  let status=$state('');
  let prompt=$derived(agentBrief(row,intent,prompts[intent]));
  let local=$derived(agentLaunch(target,{prompt,dir:folder,repo:row.repo,provider:row.identity.provider}));
  async function copy(value:string){
    try{await navigator.clipboard.writeText(value);status='Copiado.';}
    catch{status='Selecione o texto e copie manualmente.';}
  }
  async function copyContext(){
    try{
      const context=await request('context',{key:row.key});
      await copy(JSON.stringify(context,null,2));
    }catch{status='Não foi possível copiar o contexto.';}
  }
  let remote=$state<typeof local>();
  let launch=$derived(remote??local);
  $effect(()=>{
    if(!native)return;
    const body={key:row.key,target,folder,explain:intent==='explain'};
    remote=undefined;
    let active=true;
    const timer=setTimeout(async()=>{
      try {
        const result=await request<typeof local>('launch',body);
        if(active) remote=result;
      }catch{if(active)status='Usando instrução gerada no navegador.';}
    },250);
    return ()=>{active=false;clearTimeout(timer);};
  });
</script>
<label>Objetivo <select bind:value={intent}><option value="review">Revisar</option><option value="explain">Explicar</option></select></label>
<label>Agente <select bind:value={target} onchange={e=>save('target',e.currentTarget.value)}>
  {#each Object.entries(agentTargets) as [id,item]}<option value={id}>{item.name}</option>{/each}
</select></label>
<label>Pasta local <input id="agent-folder" bind:value={folder} placeholder="/home/voce/code/api"></label>
{#if folder && !agentFolder(folder)}<p>Informe um caminho absoluto válido.</p>{/if}
<textarea readonly aria-label="Instrução" value={prompt}></textarea>
<div class="sheet-actions">
  <button class="primary" onclick={()=>copy(prompt)}>Copiar instrução</button>
  {#if native}<button class="quiet" onclick={copyContext}>Copiar JSON</button>{/if}
  {#if connected && (target==='codex'||target==='opencode')}
    <button class="quiet" disabled={!folder||!agentFolder(folder)} onclick={openTerminal}>Abrir no terminal</button>
  {/if}
  {#if launch.link}<a href={launch.link}>Abrir {launch.name}</a>
  {:else if launch.app}<a href={launch.app}>Abrir {launch.name}</a>{/if}
</div>
{#if launch.note}<p>{launch.note}</p>{/if}
{#if launch.command}
  <pre>{launch.command}</pre>
  <button class="quiet" onclick={()=>copy(launch.command ?? '')}>Copiar comando</button>
{/if}
<p role="status">{status}</p>
