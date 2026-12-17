<script lang="ts">
  import {onMount} from 'svelte';
  import {native,request} from './dashboard';
  type Provider={id:string;repositories:string[];credential:{found:boolean;login?:string}};
  type Discovery={repositories:{repo:string;authored:number;review:number}[]};
  let provider=$state('github'),token=$state(''),email=$state(''),repositories=$state('');
  let providers=$state<Provider[]>([]);
  let current=$derived(providers.find(p=>p.id===provider));
  let found=$state<Discovery['repositories']>([]);
  let busy=$state(false),message=$state('');
  function select(id:string){
    provider=id; token=email=message='';found=[];
    repositories=providers.find(p=>p.id===id)?.repositories.join('\n')??'';
  }
  async function submit(action:string){
    if(!native||busy)return;
    busy=true;message='';
    const body=action==='read'?{}:{provider,
      ...(action==='login'?{token,email}:{}),
      ...(action==='connect'?{repositories:repositories.trim().split(/\s+/)}:{})};
    token='';
    try{
      if(action==='discover'){
        found=(await request<Discovery>('connections/discover',body)).repositories;
        if(!found.length)message='Nenhum repositório encontrado.';
      }else{
        providers=(await request<{providers:Provider[]}>('connections/'+action,body)).providers;
        select(provider);
        if(action!=='read')message='Configuração atualizada. Atualize a fila para ver as mudanças.';
      }
    }catch{message='Não foi possível concluir a operação. Confira a conexão, o acesso e os repositórios.';}
    finally{busy=false;}
  }
  onMount(()=>{if(native)void submit('read');});
</script>
{#if !native}
  <p>A demonstração usa dados fictícios. Para conectar uma conta local, execute <code>diffround start</code>.</p>
{:else}
  <fieldset disabled={busy}>
    <label>Provedor <select value={provider} onchange={e=>select(e.currentTarget.value)}>
      <option value="github">GitHub</option><option value="gitlab">GitLab</option><option value="bitbucket">Bitbucket</option>
    </select></label>
    {#if current?.credential?.found}
      <p>Conta conectada · {current.credential.login ?? provider}</p>
      <button class="quiet" onclick={()=>submit('logout')}>Sair da conta</button>
    {:else}
      {#if provider==='bitbucket'}<label>E-mail da Atlassian <input type="email" bind:value={email}></label>{/if}
      <label>Token com acesso de leitura <input type="password" autocomplete="off" bind:value={token}></label>
      <button class="secondary" disabled={!token.trim()} onclick={()=>submit('login')}>Testar e entrar</button>
    {/if}
    <button class="quiet" onclick={()=>submit('discover')}>Descobrir repositórios</button>
    {#each found as item}
      <button class="quiet" onclick={()=>repositories=[...new Set([...repositories.split(/\s+/),item.repo])].filter(Boolean).join('\n')}>+ {item.repo}</button>
    {/each}
    <label>Repositórios, um por linha<textarea bind:value={repositories} placeholder="grupo/projeto"></textarea></label>
    <button class="primary" disabled={!repositories.trim()} onclick={()=>submit('connect')}>Salvar repositórios</button>
    {#if current?.repositories?.length}<button class="quiet" onclick={()=>submit('disconnect')}>Desconectar repositórios</button>{/if}
  </fieldset>
  <p role="status">{busy?'Aguarde…':message}</p>
{/if}
<style>
fieldset,label {display:grid;gap:.6rem;min-width:0;border:0;padding:0}
input,textarea {width:100%;min-width:0}
</style>
