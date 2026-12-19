<script lang="ts">
  import { label, display } from './i18n.svelte';
  import { onMount } from 'svelte';
  import { native, request } from './dashboard';
  let { simulate = false }: { simulate?: boolean } = $props();
  let example = $state(false);
  type Provider = {
    id: string;
    repositories: string[];
    credential: { found: boolean; login?: string };
  };
  type Discovery = { repositories: { repo: string; authored: number; review: number }[] };
  type State = { providers: Provider[]; githubDevice?: boolean };
  type Device = { userCode: string; verificationUri: string; interval: number; expiresIn: number };
  type ConnectionAction = 'read' | 'login' | 'logout' | 'connect' | 'disconnect' | 'discover';
  type DevicePoll = State | { pending: true; interval: number };
  const github = { provider: 'github' };

  let provider = $state('github');
  let token = $state('');
  let email = $state('');
  let repositories = $state('');
  let providers = $state<Provider[]>([]);
  let current = $derived(providers.find((item) => item.id === provider));
  let found = $state<Discovery['repositories']>([]);
  let busy = $state(false);
  let message = $state('');

  let deviceLoginAvailable = $state(false);
  let device = $state<Device>();
  let pollTimer: ReturnType<typeof setTimeout>;
  let closed = false;

  onMount(() => {
    if (native && !simulate) void submit('read');
    return () => {
      closed = true;
      if (device) cancelDeviceLogin();
    };
  });

  function selectProvider(id: string) {
    provider = id;
    token = '';
    email = '';
    message = '';
    found = [];
    repositories = providers.find((item) => item.id === id)?.repositories.join('\n') ?? '';
  }

  function addRepository(repo: string) {
    const selected = new Set(repositories.split(/\s+/).filter(Boolean));
    selected.add(repo);
    repositories = [...selected].join('\n');
  }

  function requestBody(action: ConnectionAction) {
    switch (action) {
      case 'read':
        return {};
      case 'login':
        return { provider, token, email };
      case 'connect':
        return { provider, repositories: repositories.trim().split(/\s+/) };
      default:
        return { provider };
    }
  }

  async function submit(action: ConnectionAction) {
    if (!native || busy) return;
    busy = true;
    message = '';
    const body = requestBody(action);
    token = '';
    try {
      if (action === 'discover') {
        const result = await request<Discovery>('connections/discover', body);
        found = result.repositories;
        if (!found.length) message = 'Nenhum repositório encontrado.';
        return;
      }

      const state = await request<State>('connections/' + action, body);
      providers = state.providers;
      deviceLoginAvailable = state.githubDevice === true;
      selectProvider(provider);
      if (action !== 'read')
        message = 'Configuração atualizada. Atualize a fila para ver as mudanças.';
    } catch {
      message =
        'Não foi possível concluir a operação. Confira a conexão, o acesso e os repositórios.';
    } finally {
      busy = false;
    }
  }

  async function startDeviceLogin() {
    busy = true;
    message = '';
    try {
      const code = await request<Device>('connections/device-start', github);
      if (closed) {
        cancelDeviceLogin();
        return;
      }
      device = code;
      schedulePoll(code.interval, Date.now() + code.expiresIn * 1000);
    } catch {
      message = 'Não foi possível iniciar a autorização.';
    } finally {
      busy = false;
    }
  }

  function cancelDeviceLogin() {
    clearTimeout(pollTimer);
    device = undefined;
    void request('connections/device-cancel', github).catch(() => {});
  }

  // GitHub may increase the interval while the user authorizes the device.
  function schedulePoll(seconds: number, expiresAt: number) {
    pollTimer = setTimeout(() => pollDeviceLogin(expiresAt), Math.max(1, seconds) * 1000);
  }

  async function pollDeviceLogin(expiresAt: number) {
    if (!device || closed) return;
    try {
      if (Date.now() >= expiresAt) throw new Error('Device code expired');
      const result = await request<DevicePoll>('connections/device-poll', github);
      if (!device || closed) return;
      if ('pending' in result) {
        schedulePoll(result.interval, expiresAt);
        return;
      }

      providers = result.providers;
      device = undefined;
      selectProvider('github');
      message = 'Conta conectada.';
    } catch {
      if (!device) return;
      cancelDeviceLogin();
      message = 'O código expirou ou não foi autorizado. Tente novamente.';
    }
  }
</script>

{#if !native || simulate}
  <h3>{label('GitHub · Simulação')}</h3>
  <p>{label('Repositórios fictícios')}</p>
  <ul>
    <li>atlas/api</li>
    <li>atlas/web</li>
  </ul>
  {#if example}
    <p>
      {label('Código de exemplo')}
      <strong id="device-code">DEMO-1234</strong>
    </p>
    <button class="quiet" onclick={() => (example = false)}>{label('Cancelar')}</button>
  {:else}
    <button class="primary" data-action="device-start" onclick={() => (example = true)}>
      {label('Simular entrada com GitHub')}
    </button>
  {/if}
  <p>
    {label('A demonstração usa dados fictícios. Para conectar uma conta local, execute')}
    <code>diffround start</code>
    .
  </p>
{:else}
  {#if device}
    <p>
      {label('Abra o GitHub e digite o código')}
      <strong id="device-code">{device.userCode}</strong>
      .
    </p>
    <a href="https://github.com/login/device" target="_blank" rel="noopener noreferrer">
      {label('Autorizar no GitHub')}
    </a>
    <button class="quiet" onclick={cancelDeviceLogin}>{label('Cancelar autorização')}</button>
  {/if}
  <fieldset disabled={busy || !!device}>
    <label>
      {label('Provedor')}
      <select value={provider} onchange={(e) => selectProvider(e.currentTarget.value)}>
        <option value="github">GitHub</option>
        <option value="gitlab">GitLab</option>
        <option value="bitbucket">Bitbucket</option>
      </select>
    </label>
    {#if current?.credential?.found}
      <p>{label('Conta conectada')} · {current.credential.login ?? provider}</p>
      <button class="quiet" onclick={() => submit('logout')}>{label('Sair da conta')}</button>
    {:else}
      {#if provider === 'github' && deviceLoginAvailable}
        <button class="primary" data-action="device-start" onclick={startDeviceLogin}>
          {label('Entrar com GitHub')}
        </button>
      {/if}
      {#if provider === 'bitbucket'}<label>
          {label('E-mail da Atlassian')}
          <input type="email" bind:value={email} />
        </label>{/if}
      <label>
        {label('Token com acesso de leitura')}
        <input type="password" autocomplete="off" bind:value={token} />
      </label>
      <button class="secondary" disabled={!token.trim()} onclick={() => submit('login')}>
        {label('Testar e entrar')}
      </button>
    {/if}
    <button class="quiet" onclick={() => submit('discover')}>
      {label('Descobrir repositórios')}
    </button>
    {#each found as item}
      <button class="quiet" onclick={() => addRepository(item.repo)}>+ {item.repo}</button>
    {/each}
    <label>
      {label('Repositórios, um por linha')}
      <textarea bind:value={repositories} placeholder={label('grupo/projeto')}></textarea>
    </label>
    <button class="primary" disabled={!repositories.trim()} onclick={() => submit('connect')}>
      {label('Salvar repositórios')}
    </button>
    {#if current?.repositories?.length}<button class="quiet" onclick={() => submit('disconnect')}>
        {label('Desconectar repositórios')}
      </button>{/if}
  </fieldset>
  <p role="status">{display(busy ? 'Aguarde…' : message)}</p>
{/if}

<style>
  fieldset,
  label {
    display: grid;
    gap: 0.6rem;
    min-width: 0;
    border: 0;
    padding: 0;
  }
  input,
  textarea {
    width: 100%;
    min-width: 0;
  }
</style>
