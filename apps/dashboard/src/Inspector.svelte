<script lang="ts">
  import { label, display, describe } from './i18n.svelte';
  import type { Row, Action } from './dashboard';
  let { row, mark, packet }: { row: Row; mark: (action: Action) => void; packet: () => void } =
    $props();
  let coverage = $derived(row.releaseChecklist);
</script>

<div class="inspector-top">
  <span class="eyebrow">{row.repo} #{row.number}</span>
  <h2>{row.title}</h2>
  <p>{row.authorLabel || row.author} · {row.identity.provider} · {row.stack}</p>
</div>
<div class="inspect-body">
  <div class="inspect-block">
    <h3>{label('Por que está aqui?')}</h3>
    <p>{describe(row.step?.text ?? row.reason)}</p>
    <dl class="facts">
      <div>
        <dt>CI</dt>
        <dd class:bad={row.ci === 'failed'} class:ok={row.ci === 'passed'}>
          {display(
            ({ passed: 'Passou', failed: 'Falhou', pending: 'Pendente' } as Record<string, string>)[
              row.ci
            ] ?? 'Desconhecido',
          )}
        </dd>
      </div>
      <div>
        <dt>{label('Arquivos')}</dt>
        <dd>{row.size?.files ?? '—'}</dd>
      </div>
      <div>
        <dt>{label('Idade')}</dt>
        <dd>{row.age == null ? '—' : row.age + ' d'}</dd>
      </div>
    </dl>
    {#if row.size}<p class="caption">
        +{row.size.additions} / −{row.size.deletions}
        {label('linhas')}
      </p>{/if}
    {#if coverage}
      <h3>Release · {coverage.covered.length}/{coverage.total} {label('cobertas')}</h3>
      {#each coverage.warnings as warning}<p>{describe(warning)}</p>{/each}
    {/if}
  </div>
  <div class="inspect-block">
    <div class="inspect-actions">
      {#if row.hidden}
        <button class="primary" onclick={() => mark('restore')}>{label('Restaurar')}</button>
      {:else if row.taken}
        <button class="secondary" data-action="return" onclick={() => mark('return')}>
          {label('Devolver à fila')}
        </button>
      {:else if row.pending}
        <button class="primary" data-action="take" onclick={() => mark('take')}>
          {label('Iniciar revisão')}
        </button>
      {/if}
      <button class="secondary" data-action="packet" onclick={packet}>
        {label('Contexto pro agente')}
      </button>
    </div>
    <div class="inspect-actions">
      {#if row.webUrl}<a href={row.webUrl} target="_blank" rel="noopener noreferrer">
          {label('Abrir na origem')}
        </a>{/if}
      {#if !row.hidden}<button class="quiet" onclick={() => mark('hide')}>
          {label('Ocultar da mesa')}
        </button>{/if}
    </div>
    <p class="caption">{label('As ações da fila são locais. Nenhum comentário é publicado.')}</p>
  </div>
</div>
