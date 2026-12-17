<script lang="ts">
  import {label, display} from './i18n.svelte';
  import {onMount} from 'svelte';
  import {native,request} from './dashboard';
  let {simulate=false}:{simulate?:boolean}=$props();
  let example=$state(false);
  type Provider={id:string;repositories:string[];credential:{found:boolean;login?:string}};
  type Discovery={repositories:{repo:string;authored:number;review:number}[]};
  type State={providers:Provider[];githubDevice?:boolean};
  type Device={userCode:string;verificationUri:string;interval:number;expiresIn:number};
  let available=$state(false);
  let device=$state<Device>();
  let timer:ReturnType<typeof setTimeout>;
  let closed=false;
  function cancel(){
    clearTimeout(timer);
    device=undefined;
    void request('connections/device-cancel',{provider:'github'}).catch(()=>{});
  }
  async function start(){
    busy=true;message='';
    try{
      const code=await request<Device>('connections/device-start',{provider:'github'});
      if(closed){cancel();return;}
      device=code;
      const expires=Date.now()+code.expiresIn*1000;
      function schedule(interval:number){
        timer=setTimeout(async()=>{
          if(!device||closed)return;
          try{
            if(Date.now()>=expires)throw new Error();
            const result=await request<State|{pending:true;interval:number}>('connections/device-poll',{provider:'github'});
            if(!device||closed)return;
            if('pending' in result){schedule(result.interval);return;}
            providers=result.providers;device=undefined;select('github');message='Conta conectada.';
          }catch{
            if(device){cancel();message='O código expirou ou não foi autorizado. Tente novamente.';}
          }
        },Math.max(1,interval)*1000);
      }
      schedule(code.interval);
    }catch{message='Não foi possível iniciar a autorização.';}
    finally{busy=false;}
  }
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
        const state=await request<State>('connections/'+action,body);
        providers=state.providers;
        available=state.githubDevice===true;
        select(provider);
        if(action!=='read')message='Configuração atualizada. Atualize a fila para ver as mudanças.';
      }
    }catch{message='Não foi possível concluir a operação. Confira a conexão, o acesso e os repositórios.';}
    finally{busy=false;}
  }
  onMount(()=>{
    if(native&&!simulate)void submit('read');
    return ()=>{closed=true;if(device)cancel();};
  });
</script>
{#if !native || simulate}
  <h3>{label('GitHub · Simulação')}</h3>
  <p>{label('Repositórios fictícios')}</p>
  <ul><li>atlas/api</li><li>atlas/web</li></ul>
  {#if example}
    <p>{label('Código de exemplo')} <strong id="device-code">DEMO-1234</strong></p>
    <button class="quiet" onclick={()=>example=false}>{label('Cancelar')}</button>
  {:else}
    <button class="primary" data-action="device-start" onclick={()=>example=true}>{label('Simular entrada com GitHub')}</button>
  {/if}
  <p>{label('A demonstração usa dados fictícios. Para conectar uma conta local, execute')} <code>diffround start</code>.</p>
{:else}
  {#if device}
    <p>{label('Abra o GitHub e digite o código')} <strong id="device-code">{device.userCode}</strong>.</p>
    <a href="https://github.com/login/device" target="_blank" rel="noopener noreferrer">{label('Autorizar no GitHub')}</a>
    <button class="quiet" onclick={cancel}>{label('Cancelar autorização')}</button>
  {/if}
  <fieldset disabled={busy||!!device}>
    <label>{label('Provedor')} <select value={provider} onchange={e=>select(e.currentTarget.value)}>
      <option value="github">GitHub</option><option value="gitlab">GitLab</option><option value="bitbucket">Bitbucket</option>
    </select></label>
    {#if current?.credential?.found}
      <p>{label('Conta conectada')} · {current.credential.login ?? provider}</p>
      <button class="quiet" onclick={()=>submit('logout')}>{label('Sair da conta')}</button>
    {:else}
      {#if provider==='github' && available}
        <button class="primary" data-action="device-start" onclick={start}>{label('Entrar com GitHub')}</button>
      {/if}
      {#if provider==='bitbucket'}<label>{label('E-mail da Atlassian')} <input type="email" bind:value={email}></label>{/if}
      <label>{label('Token com acesso de leitura')} <input type="password" autocomplete="off" bind:value={token}></label>
      <button class="secondary" disabled={!token.trim()} onclick={()=>submit('login')}>{label('Testar e entrar')}</button>
    {/if}
    <button class="quiet" onclick={()=>submit('discover')}>{label('Descobrir repositórios')}</button>
    {#each found as item}
      <button class="quiet" onclick={()=>repositories=[...new Set([...repositories.split(/\s+/),item.repo])].filter(Boolean).join('\n')}>+ {item.repo}</button>
    {/each}
    <label>{label('Repositórios, um por linha')}<textarea bind:value={repositories} placeholder={label('grupo/projeto')}></textarea></label>
    <button class="primary" disabled={!repositories.trim()} onclick={()=>submit('connect')}>{label('Salvar repositórios')}</button>
    {#if current?.repositories?.length}<button class="quiet" onclick={()=>submit('disconnect')}>{label('Desconectar repositórios')}</button>{/if}
  </fieldset>
  <p role="status">{display(busy?'Aguarde…':message)}</p>
{/if}
<style>
fieldset,label {display:grid;gap:.6rem;min-width:0;border:0;padding:0}
input,textarea {width:100%;min-width:0}
</style>
