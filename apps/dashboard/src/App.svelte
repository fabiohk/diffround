<script lang="ts">
  import { onMount } from 'svelte';
  import Connections from './Connections.svelte';
  import Inspector from './Inspector.svelte';
  import Packet from './Packet.svelte';
  import QueueGroups from './QueueGroups.svelte';
  import { label, display, language, chooseLanguage } from './i18n.svelte';
  import { uiViews, uiMarks } from './views';
  import {
    modes,
    native,
    request,
    preference,
    save,
    readSnapshot,
    downloadSnapshot,
    type Payload,
    type Row,
    type Action,
    type Prompts,
    type Trophy,
  } from './dashboard';
  import { OfflineQueue } from './offline';
  import { defaultFilters, filterQueue, nextReview } from './queue';

  const REFRESH_INTERVAL_MS = 2 * 60 * 1000;
  const menu = {
    trophies: 'Troféus',
    source: 'Fonte de dados',
    connections: 'Conexões',
    prompts: 'Prompts',
  } as const;
  const icons = {
    trophies: 'trophy',
    source: 'box',
    connections: 'layers',
    prompts: 'code',
  } as const;
  const sheetTitles = { ...menu, details: 'Detalhes', packet: 'Contexto pro agente' } as const;
  type Sheet = keyof typeof sheetTitles;
  type View = keyof typeof uiViews;
  const views = Object.keys(uiViews) as View[];

  let dialog: HTMLDialogElement;
  let snapshotInput: HTMLInputElement;
  let sheet = $state<Sheet>('source');
  let theme = $state(preference('theme', 'system'));
  let autoRefresh = $state(preference('auto-refresh', 'on') === 'on');
  // Provider reads run independently from changes to the displayed queue.
  let sync = $state<'loading' | 'refreshing' | 'cancelling' | 'idle'>(native ? 'loading' : 'idle');
  let syncFailed = $state(false);
  let partial = $state(false);
  let revision = -1;
  let syncRequest: AbortController | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;

  let mutation = $state<'load' | 'mark' | 'import' | 'demo' | null>(null);
  let saving = $state(false);
  let exporting = $state(false);
  let promptRevision = -1;
  let error = $state('');

  const offline = native ? null : new OfflineQueue();
  let mode = $state<Payload['mode']>(native ? modes.loading : modes.demo);
  let simulatedCommit = $state(offline?.simulated ?? false);
  let isDemo = $derived(mode === modes.demo);
  let isConnected = $derived(mode === modes.connected);
  let prompts = $state<Prompts>({ review: '', explain: '' });
  let promptDraft = $state<Prompts>({ review: '', explain: '' });
  let trophies = $state.raw<Trophy[]>([]);
  let unlockedCount = $derived(trophies.filter((trophy) => trophy.unlocked).length);

  // Apply filters before splitting the queue into tabs so their counts match the feed.
  let allRows = $state.raw<Row[]>([]);
  let filters = $state(defaultFilters());
  let filtersOpen = $state(false);
  let view = $state<View>('now');
  let selectedKey = $state('');
  let repositories = $derived([...new Set(allRows.map((row) => row.repo))].sort());
  let origins = $derived([...new Set(allRows.map((row) => row.instance))].sort());

  // Imported and live titles belong to users. Only translate the built-in demo.
  let displayRows = $derived(
    isDemo && language.code === 'en'
      ? allRows.map((row) => ({ ...row, title: display(row.title) }))
      : allRows,
  );
  let filteredRows = $derived(filterQueue(displayRows, filters));
  let visible = $derived(filteredRows.filter((row) => row.section === view));
  let current = $derived(visible.find((row) => row.key === selectedKey) ?? visible[0]);
  let next = $derived(nextReview(visible));

  function resetQueueView() {
    view = 'now';
    filters = defaultFilters();
    selectedKey = '';
  }

  function show(id: Sheet) {
    sheet = id;
    if (id === 'prompts') promptDraft = { ...prompts };
    if (!dialog.open) dialog.showModal();
  }

  function select(row: Row) {
    selectedKey = row.key;
    if (matchMedia('(max-width:860px)').matches) show('details');
  }

  $effect(() => {
    document.documentElement.lang = language.code;
    document.title = 'DiffRound · ' + label('Sua fila de revisão');
  });

  $effect(() => {
    const darkMode = matchMedia('(prefers-color-scheme: dark)');
    function applyTheme() {
      const systemTheme = darkMode.matches ? 'dark' : 'light';
      document.documentElement.dataset.diffTheme = theme === 'system' ? systemTheme : theme;
    }
    applyTheme();
    save('theme', theme);
    darkMode.addEventListener('change', applyTheme);
    return () => darkMode.removeEventListener('change', applyTheme);
  });

  function updateQueue(payload: Payload) {
    // A slow refresh may arrive after a newer mark, import or cancellation.
    if (payload.revision !== undefined) {
      if (payload.revision < revision) return false;
      revision = payload.revision;
    }
    allRows = payload.rows;
    mode = payload.mode;
    if (payload.prompts && revision >= promptRevision) prompts = payload.prompts;
    if (payload.trophies) trophies = payload.trophies.trophies;
    partial = !!payload.partial;
    syncFailed = !!payload.syncFailed;
    return true;
  }

  function stopPolling() {
    clearTimeout(pollTimer);
    syncRequest?.abort();
    syncRequest = undefined;
    sync = 'idle';
  }

  async function synchronize(endpoint: 'rows' | 'refresh' | 'cancel-refresh', pollDelay = 60) {
    if (endpoint === 'refresh' && sync !== 'idle') return;
    clearTimeout(pollTimer);
    syncRequest?.abort();
    const controller = new AbortController();
    syncRequest = controller;
    if (endpoint === 'refresh') sync = 'refreshing';
    if (endpoint === 'cancel-refresh') sync = 'cancelling';

    try {
      const body = endpoint === 'rows' ? undefined : {};
      const payload = await request(endpoint, body, controller.signal);
      if (controller.signal.aborted) return;
      const applied = updateQueue(payload);
      // Startup refresh runs on the server before the browser connects. Poll
      // until it finishes, without starting another provider request.
      if (!applied || payload.refreshing) {
        sync = 'refreshing';
        // Check quickly at startup, then back off for slower providers.
        const nextDelay = Math.min(pollDelay * 2, 1000);
        pollTimer = setTimeout(() => void synchronize('rows', nextDelay), pollDelay);
      } else {
        sync = 'idle';
      }
    } catch {
      if (controller.signal.aborted) return;
      sync = 'idle';
      syncFailed = true;
    }
  }

  onMount(() => {
    if (offline) {
      void changeQueue('load', () => offline.rows());
      return;
    }
    void synchronize('rows');
    const timer = setInterval(() => {
      if (autoRefresh && isConnected && !document.hidden && !dialog.open && !mutation)
        void synchronize('refresh');
    }, REFRESH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      stopPolling();
    };
  });

  // Serialize changes to the same snapshot. Browsing, filtering, agent
  // context and background sync do not require this lock.
  async function changeQueue(kind: NonNullable<typeof mutation>, action: () => Promise<Payload>) {
    if (mutation) return;
    mutation = kind;
    error = '';
    try {
      const payload = await action();
      if (!updateQueue(payload)) return;
      if (kind === 'import') {
        stopPolling();
        resetQueueView();
      }
    } catch {
      error =
        kind === 'load'
          ? 'Não foi possível iniciar o motor de revisão. Recarregue a página.'
          : 'Não foi possível concluir a ação. Confira a fonte de dados e tente novamente.';
    } finally {
      mutation = null;
    }
  }

  function mark(action: Action) {
    const row = current;
    if (!row) return;
    dialog.close();
    void changeQueue('mark', async () => {
      const payload = offline
        ? await offline.mark(row, action)
        : await request('mark', { key: row.key, action });
      if (selectedKey === row.key) selectedKey = '';
      return payload;
    });
  }

  function importSnapshot() {
    const file = snapshotInput.files?.[0];
    snapshotInput.value = '';
    if (!file) return;
    dialog.close();
    void changeQueue('import', async () => {
      const snapshot = await readSnapshot(file);
      return offline ? offline.importSnapshot(snapshot) : request('import', snapshot);
    });
  }

  async function exportSnapshot() {
    exporting = true;
    error = '';
    try {
      const snapshot = offline ? offline.snapshot : await request<unknown>('export', {});
      downloadSnapshot(snapshot);
    } catch {
      error = 'Não foi possível concluir a ação. Confira a fonte de dados e tente novamente.';
    } finally {
      exporting = false;
    }
  }

  async function savePrompts() {
    saving = true;
    error = '';
    try {
      if (native) {
        // A prompt save returns no rows. Keep its revision separate so a mark
        // already in flight can still update the queue without undoing the save.
        const saved = await request<Prompts & { revision: number }>('prompts', promptDraft);
        if (saved.revision >= revision) {
          prompts = { review: saved.review, explain: saved.explain };
          promptRevision = saved.revision;
        }
      } else {
        prompts = { ...promptDraft };
      }
      if (sheet === 'prompts') dialog.close();
    } catch {
      error = 'Não foi possível concluir a ação. Confira a fonte de dados e tente novamente.';
    } finally {
      saving = false;
    }
  }

  function changeDemo(action: 'simulate' | 'restore') {
    const simulate = action === 'simulate';
    return changeQueue('demo', async () => {
      const payload = offline
        ? await offline.loadDemo(simulate)
        : await request(simulate ? 'simulate' : 'refresh', {});
      simulatedCommit = simulate;
      if (offline) resetQueueView();
      if (!simulate && sheet === 'source') dialog.close();
      return payload;
    });
  }
</script>

{#snippet icon(name: keyof typeof uiMarks)}
  <span class="icon" aria-hidden="true">
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.55"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      {@html uiMarks[name]}
    </svg>
  </span>
{/snippet}
<a class="skip" href="#queue-heading">{label('Ir para a fila')}</a>
<div class="shell">
  <aside class="rail">
    <div class="brand">
      <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
        <rect width="36" height="36" rx="9" fill="currentColor" />
        <path
          d="M9.5 23.5 21 12m-3.5 13 9-9m-4 9h4v-4"
          stroke="#13233b"
          stroke-width="2.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <circle cx="13" cy="13" r="2" fill="#13233b" />
      </svg>
      <div>
        <strong>DiffRound</strong>
        <span>{label('Fila de revisão')}</span>
      </div>
    </div>
    <nav id="nav" aria-label={label('Visualizações')}>
      {#each views as key}
        <button
          class="nav-item"
          data-view={key}
          aria-current={view === key ? 'page' : undefined}
          onclick={() => {
            view = key;
            selectedKey = '';
          }}
        >
          {@render icon(key === 'now' ? 'inbox' : key)}
          <span class="label">{label(uiViews[key].name)}</span>
          <span class="counter">{filteredRows.filter((row) => row.section === key).length}</span>
        </button>
      {/each}
    </nav>
    <div class="rail-bottom">
      {#each Object.keys(menu) as id}
        {@const key = id as keyof typeof menu}
        <button id={key} class="rail-link" aria-label={label(menu[key])} onclick={() => show(key)}>
          {@render icon(icons[key])}
          <span class="rail-text">{label(menu[key])}</span>
          {#if key === 'trophies'}<span class="trophy-count">{unlockedCount}</span>{/if}
        </button>
      {/each}
      <div class="rail-note"><b id="mode">{display(mode)}</b></div>
    </div>
  </aside>
  <main id="main">
    <header class="worktop">
      <div class="statusline">
        <span class="eyebrow">WORKSPACE</span>
        <b>{label('Fila pessoal')}</b>
      </div>
      <label class="theme-picker">
        <span>{label('Idioma')}</span>
        <select
          id="language"
          value={language.code}
          onchange={(e) => chooseLanguage(e.currentTarget.value)}
        >
          <option lang="en" value="en">EN</option>
          <option lang="pt-BR" value="pt-BR">PT-BR</option>
        </select>
      </label>
      <label class="theme-picker">
        <span>{label('Tema')}</span>
        <select bind:value={theme}>
          <option value="system">{label('Sistema')}</option>
          <option value="light">{label('Claro')}</option>
          <option value="dark">{label('Escuro')}</option>
        </select>
      </label>
      {#if isDemo}
        <button
          id="refresh"
          class="quiet"
          disabled={!!mutation || simulatedCommit}
          onclick={() => changeDemo('simulate')}
        >
          {@render icon('refresh')}
          {label('Simular novo commit')}
        </button>
      {:else if native && (sync === 'refreshing' || sync === 'cancelling')}
        <button
          id="cancel-refresh"
          class="quiet"
          disabled={sync === 'cancelling'}
          onclick={() => synchronize('cancel-refresh')}
        >
          {label('Cancelar atualização')}
        </button>
      {:else if native}
        <button
          id="refresh"
          class="quiet"
          disabled={sync === 'loading' || mutation === 'import'}
          onclick={() => synchronize('refresh')}
        >
          {@render icon('refresh')}
          {label('Atualizar')}
        </button>
      {/if}
    </header>
    <div role="status" class="sync-status">
      {#if mutation === 'import'}{label('Abrindo snapshot…')}
      {:else if mutation === 'load' || sync === 'loading'}{label('Carregando…')}
      {:else if sync === 'refreshing'}{label('Atualizando a fila…')}
      {:else if sync === 'cancelling'}{label('Cancelando atualização…')}
      {:else if syncFailed}{label('Não foi possível atualizar a fila. Tente novamente.')}
      {:else if partial}{label(
          'Algumas origens não responderam. A fila mostra apenas as disponíveis.',
        )}
      {/if}
    </div>
    {#if error}<p role="alert">{display(error)}</p>{/if}
    <div class="workgrid">
      <section class="queue" aria-labelledby="queue-heading">
        <header class="queue-head">
          <div class="queue-kicker">
            <span class="eyebrow">
              {visible.length}
              {label(visible.length === 1 ? 'mudança' : 'mudanças')}
            </span>
            {#if view === 'now' && next}<button
                id="next"
                class="next"
                onclick={() => next && select(next)}
              >
                {label('Pegar próximo')}
              </button>{/if}
          </div>
          <h1 id="queue-heading" tabindex="-1">{label(uiViews[view].title)}</h1>
          <p id="queue-description">{label(uiViews[view].description)}</p>
        </header>
        <div class="tools">
          <label class="search">
            {@render icon('search')}
            <input
              id="search"
              type="search"
              bind:value={filters.query}
              placeholder={label('Buscar título, repo ou #PR')}
              aria-label={label('Buscar na fila')}
            />
          </label>
          <button
            id="filters"
            class="quiet"
            aria-expanded={filtersOpen}
            onclick={() => (filtersOpen = !filtersOpen)}
          >
            {@render icon('filter')}{label('Filtros')}
          </button>
        </div>
        <div class="filter-panel" hidden={!filtersOpen}>
          <label>
            {label('Repositório')}
            <select id="repo" bind:value={filters.repo}>
              <option value="">{label('Todos')}</option>
              {#each repositories as name}<option>{name}</option>{/each}
            </select>
          </label>
          <label>
            {label('Origem')}
            <select id="origin" bind:value={filters.origin}>
              <option value="">{label('Todas')}</option>
              {#each origins as name}<option>{name}</option>{/each}
            </select>
          </label>
          <label>
            {label('Ordenação')}
            <select id="sort" bind:value={filters.sort}>
              <option value="priority">{label('Prioridade')}</option>
              <option value="oldest">{label('Mais antigos')}</option>
              <option value="size">{label('Menor mudança')}</option>
            </select>
          </label>
        </div>
        <div id="feed">
          <QueueGroups {view} rows={visible} selectedKey={current?.key} onselect={select} />
          {#if !visible.length && (allRows.length || (sync === 'idle' && !mutation))}<p
              role="status"
            >
              {label('Nenhuma mudança encontrada.')}
            </p>
            {#if native && !allRows.length && mode === modes.disconnected}<button
                class="primary"
                onclick={() => show('connections')}
              >
                {label('Configurar conexões')}
              </button>{/if}{/if}
        </div>
      </section>
      <aside id="inspector" class="inspector" aria-label={label('Contexto da mudança')}>
        {#if current}<fieldset class="review-actions" disabled={!!mutation}>
            <Inspector row={current} {mark} packet={() => show('packet')} />
          </fieldset>{:else}<p class="empty-inspect">
            {label('Selecione uma mudança na fila.')}
          </p>{/if}
      </aside>
    </div>
  </main>
</div>
<input
  id="snapshot"
  hidden
  type="file"
  accept=".json,application/json"
  bind:this={snapshotInput}
  onchange={importSnapshot}
/>
<dialog
  id="dialog"
  bind:this={dialog}
  aria-labelledby="dialog-title"
  onclose={() => (sheet = 'source')}
>
  <div class="sheet">
    <div class="sheet-head">
      <h2 id="dialog-title">{label(sheetTitles[sheet])}</h2>
      <button class="quiet" aria-label={label('Fechar')} onclick={() => dialog.close()}>
        {@render icon('close')}
      </button>
    </div>
    {#if sheet === 'details' && current}
      <fieldset class="review-actions" disabled={!!mutation}>
        <Inspector row={current} {mark} packet={() => show('packet')} />
      </fieldset>
    {:else if sheet === 'packet' && current}
      <Packet row={current} {prompts} connected={isConnected} />
    {:else if sheet === 'source'}
      <p>
        {display(mode)} · {allRows.length}
        {label(allRows.length === 1 ? 'mudança' : 'mudanças')}
      </p>
      {#if native && isConnected}
        <label>
          <input
            type="checkbox"
            bind:checked={autoRefresh}
            onchange={(e) => save('auto-refresh', e.currentTarget.checked ? 'on' : 'off')}
          />
          {label('Atualizar a cada 2 minutos')}
        </label>
      {/if}
      <button
        class="primary"
        data-action="import"
        disabled={!!mutation || saving}
        onclick={() => snapshotInput.click()}
      >
        {label('Abrir snapshot')}
      </button>
      <button
        class="secondary"
        disabled={exporting || !!mutation || mode === modes.loading || mode === modes.disconnected}
        onclick={exportSnapshot}
      >
        {label(exporting ? 'Exportando…' : 'Exportar snapshot')}
      </button>
      {#if isDemo || !native}
        <button class="quiet" disabled={!!mutation} onclick={() => changeDemo('restore')}>
          {label('Restaurar demonstração')}
        </button>
      {/if}
      <p>{label('Use um snapshot v1 em JSON de até 5 MiB.')}</p>
      {#if error}<p role="alert">{display(error)}</p>{/if}
    {:else if sheet === 'trophies'}
      {#each trophies as trophy}
        <div class="trophy" class:won={trophy.unlocked}>
          <span class="trophy-mark">{@render icon('trophy')}</span>
          <div>
            <b>{display(trophy.name)} · {trophy.value}/{trophy.goal}</b>
            <span>{display(trophy.description)}</span>
          </div>
        </div>
      {/each}
    {:else if sheet === 'prompts'}
      <label>
        {label('Revisão')}
        <textarea maxlength="1200" bind:value={promptDraft.review}></textarea>
      </label>
      <label>
        {label('Explicação')}
        <textarea maxlength="1200" bind:value={promptDraft.explain}></textarea>
      </label>
      <button class="primary" disabled={saving || mutation === 'import'} onclick={savePrompts}>
        {label(saving ? 'Salvando…' : 'Salvar')}
      </button>
      {#if error}<p role="alert">{display(error)}</p>{/if}
    {:else if sheet === 'connections'}
      <Connections simulate={isDemo || mode === modes.snapshot} />
    {/if}
  </div>
</dialog>

<style>
  .sheet {
    overflow-wrap: anywhere;
  }
  [role='alert'],
  [role='status'] {
    padding: 1rem;
  }
  .sync-status:empty {
    padding: 0;
  }
  .sync-status:not(:empty) {
    background: var(--panel);
    color: var(--muted);
    padding: 0.5rem 1rem;
    font-size: 0.875rem;
  }
  .review-actions {
    min-width: 0;
    border: 0;
    padding: 0;
    margin: 0;
  }
  @media (max-width: 860px) {
    #refresh,
    #cancel-refresh {
      font-size: 0.75rem;
      padding-inline: 4px;
    }
    .rail-bottom .rail-text {
      display: none;
    }
    .rail-bottom .icon {
      display: inline-flex;
    }
    .rail-bottom .rail-link {
      padding: 4px;
    }
    .inspector {
      display: none;
    }
  }
  .worktop {
    grid-template-columns: minmax(0, 1fr) auto auto auto;
  }
  @media (max-width: 600px) {
    .worktop {
      grid-template-columns: auto auto auto;
      justify-content: space-between;
    }
    .statusline {
      display: none;
    }
  }
</style>
