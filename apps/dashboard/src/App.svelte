<script lang="ts">
  import { demo } from '../../../demo.mjs';
  import { demoSnapshot, normalizeSnapshot, MAX_SNAPSHOT_BYTES } from '../../../sources.mjs';
  import { workspaceRows, inboxGroup, inboxSection } from '../../../workspace.mjs';
  import { uiGroups, uiViews } from './views';

  type View = keyof typeof uiViews;
  interface ReviewRow {
    key: string; repo: string; number: number; title: string; reason: string;
    author: string; authorLabel?: string; identity: { provider: string };
  }
  const views = Object.keys(uiViews) as View[];
  let data = $state.raw(demoSnapshot(demo));
  let view = $state<View>('now');
  let query = $state('');
  let selected = $state('');
  let mode = $state('Demo com dados fictícios');
  let error = $state('');
  let input: HTMLInputElement;
  let rows: ReviewRow[] = $derived(workspaceRows(data, { query }));
  let visible = $derived(rows.filter(row => inboxSection(row) === view));
  let groups = $derived(uiGroups[view].map(([tag, label]) => ({
    label, items: visible.filter(row => inboxGroup(row, view) === tag)
  })));

  async function load() {
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    try {
      if (file.size > MAX_SNAPSHOT_BYTES) throw new Error();
      data = normalizeSnapshot(JSON.parse(await file.text()));
      view = 'now';
      selected = query = error = '';
      mode = 'Snapshot local';
    } catch {
      error = 'Não foi possível abrir. Use um snapshot v1 de até 5 MiB.';
    }
  }
</script>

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
          <span class="label">{uiViews[key].name}</span>
          <span class="counter">{rows.filter(row => inboxSection(row) === key).length}</span>
        </button>
      {/each}
    </nav>
  </aside>
  <main id="main">
    <header class="worktop">
      <strong>{mode}</strong>
      <input id="snapshot" hidden type="file" accept=".json,application/json" bind:this={input} onchange={load}>
      <button class="quiet" onclick={() => input.click()}>Abrir snapshot</button>
    </header>
    {#if error}<p role="alert">{error}</p>{/if}
    <section class="queue" aria-labelledby="queue-heading">
      <header class="queue-head">
        <h1 id="queue-heading">{uiViews[view].title}</h1>
        <p id="queue-description">{uiViews[view].description}</p>
      </header>
      <label class="search">
        <input id="search" type="search" bind:value={query} placeholder="Buscar título, repo ou #PR" aria-label="Buscar na fila">
      </label>
      <div id="feed">
        {#each groups as group}
          {#if group.items.length}
            <section class="group" aria-label={group.label}>
              <h2>{group.label} <span>{group.items.length}</span></h2>
              <div class="group-list">
                {#each group.items as row (row.key)}
                  <div class="entry">
                    <button data-key={row.key} aria-expanded={selected === row.key}
                      onclick={() => selected = selected === row.key ? '' : row.key}>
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
                    {#if selected === row.key}<p>{row.reason}</p>{/if}
                  </div>
                {/each}
              </div>
            </section>
          {/if}
        {/each}
        {#if !visible.length}<p role="status">Nenhuma mudança encontrada.</p>{/if}
      </div>
    </section>
  </main>
</div>

<style>
  .queue { max-width: 960px; margin: auto; }
  .entry p, [role="status"] { padding: 1rem; }
  .entry-title { overflow-wrap: anywhere; }
</style>
