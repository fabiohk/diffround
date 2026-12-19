<script lang="ts">
  import type { Row } from './dashboard';
  import { label } from './i18n.svelte';
  import { uiGroups } from './views';

  interface Props {
    view: keyof typeof uiGroups;
    rows: Row[];
    selectedKey?: string;
    onselect: (row: Row) => void;
  }

  let { view, rows, selectedKey, onselect }: Props = $props();
  let groups = $derived(
    uiGroups[view].map(([tag, label]) => ({
      label,
      items: rows.filter((row) => row.group === tag),
    })),
  );

  function repositoryInitials(repo: string) {
    return repo.split('/').at(-1)?.slice(0, 2).toUpperCase();
  }
</script>

{#each groups as group}
  {#if group.items.length}
    <section class="group" aria-label={label(group.label)}>
      <h2>
        {label(group.label)}
        <span>{group.items.length}</span>
      </h2>
      <div class="group-list">
        {#each group.items as row (row.key)}
          <div class="entry">
            <button
              data-key={row.key}
              aria-current={selectedKey === row.key}
              onclick={() => onselect(row)}
            >
              <span class="repo-mark" aria-hidden="true">{repositoryInitials(row.repo)}</span>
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

<style>
  .entry-title {
    overflow-wrap: anywhere;
  }
</style>
