<script lang="ts">
  import { label, display, language } from './i18n.svelte';
  import { engine } from './engine';
  import { type Row, type Prompts, native, request, preference, save } from './dashboard';

  const agentTargets = {
    'claude-code': 'Claude Code',
    'claude-desktop': 'Claude Desktop',
    codex: 'Codex',
    opencode: 'opencode',
  };

  interface Launch {
    prompt: string;
    name: string;
    link?: string;
    app?: string;
    command?: string;
    note?: string;
  }

  let { row, prompts, connected }: { row: Row; prompts: Prompts; connected: boolean } = $props();
  const savedTarget = preference('target', 'codex');
  let target = $state(Object.hasOwn(agentTargets, savedTarget) ? savedTarget : 'codex');
  let folder = $state('');
  let intent = $state<'review' | 'explain'>('review');
  let status = $state('');
  let launch = $state.raw<Launch>();
  let failed = $state(false);

  $effect(() => {
    folder = preference('folder-' + row.repo, '');
  });

  $effect(() => {
    const explain = intent === 'explain';
    const body = { lang: language.code, key: row.key, target, folder, explain };
    launch = undefined;
    failed = false;
    status = '';
    // Svelte state is proxied. Capture plain values before crossing the worker boundary.
    const offlineInput = native ? undefined : $state.snapshot({ row, prompts });
    const preview = native
      ? () => request<Launch>('launch', body)
      : () => engine<Launch>({ op: 'launch', ...offlineInput, ...body });

    // A folder edit can invalidate both the timer and an in-flight preview.
    let active = true;
    const timer = setTimeout(
      async () => {
        try {
          const result = await preview();
          if (active) launch = result;
        } catch {
          if (active) failed = true;
        }
      },
      native ? 150 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  async function openTerminal() {
    try {
      await request('terminal', {
        lang: language.code,
        target,
        folder,
        key: row.key,
        head: row.head,
        explain: intent === 'explain',
      });
      save('folder-' + row.repo, folder);
      status = 'Terminal solicitado.';
    } catch {
      status = 'Não foi possível abrir o terminal. Use Copiar comando.';
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      status = 'Copiado.';
    } catch {
      status = 'Selecione o texto e copie manualmente.';
    }
  }

  async function copyContext() {
    try {
      const context = await request('context', { key: row.key });
      await copy(JSON.stringify(context, null, 2));
    } catch {
      status = 'Não foi possível copiar o contexto.';
    }
  }
</script>

<label>
  {label('Objetivo')}
  <select bind:value={intent}>
    <option value="review">{label('Revisar')}</option>
    <option value="explain">{label('Explicar')}</option>
  </select>
</label>
<label>
  {label('Agente')}
  <select bind:value={target} onchange={(e) => save('target', e.currentTarget.value)}>
    {#each Object.entries(agentTargets) as [id, item]}<option value={id}>{item}</option>{/each}
  </select>
</label>
<label>
  {label('Pasta local')}
  <input id="agent-folder" bind:value={folder} placeholder={label('/home/voce/code/api')} />
</label>
{#if failed}<p role="alert">
    {label(
      'Não foi possível preparar a instrução. Confira o agente e o caminho absoluto da pasta.',
    )}
  </p>
{:else if launch}
  <textarea readonly aria-label={label('Instrução')} value={launch.prompt}></textarea>
  <div class="sheet-actions">
    <button class="primary" onclick={() => copy(launch?.prompt ?? '')}>
      {label('Copiar instrução')}
    </button>
    {#if native}<button class="quiet" onclick={copyContext}>{label('Copiar JSON')}</button>{/if}
    {#if connected && (target === 'codex' || target === 'opencode')}
      <button class="quiet" disabled={!folder} onclick={openTerminal}>
        {label('Abrir no terminal')}
      </button>
    {/if}
    {#if launch.link}<a href={launch.link}>{label('Abrir')} {launch.name}</a>
    {:else if launch.app}<a href={launch.app}>{label('Abrir')} {launch.name}</a>{/if}
  </div>
  {#if launch.note}<p>{display(launch.note)}</p>{/if}
  {#if launch.command}
    <pre>{launch.command}</pre>
    <button class="quiet" onclick={() => copy(launch?.command ?? '')}>
      {label('Copiar comando')}
    </button>
  {/if}
{:else}<p>{label('Preparando instrução…')}</p>{/if}
<p role="status">{display(status)}</p>
