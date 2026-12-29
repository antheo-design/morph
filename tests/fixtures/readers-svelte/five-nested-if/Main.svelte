<script lang="ts">
  type State = { kind: 'idle' } | { kind: 'busy'; percent: number } | { kind: 'done'; items: string[] };
  let status = $state<State>({ kind: 'idle' });
  function next() {
    if (status.kind === 'idle') status = { kind: 'busy', percent: 40 };
    else if (status.kind === 'busy') status = status.percent < 80 ? { kind: 'busy', percent: status.percent + 40 } : { kind: 'done', items: ['a', 'b'] };
    else status = { kind: 'idle' };
  }
</script>

{#if status.kind === 'busy'}
  <progress value={status.percent} max="100"></progress>
  <span>{status.percent}%</span>
{:else if status.kind === 'done'}
  {@const count = status.items.length}
  <p>{count} item{count === 1 ? '' : 's'}: {#each status.items as item, i}{#if i > 0}, {/if}<b>{item}</b>{/each}.</p>
{:else}
  Idle
{/if}
<button onclick={next}>Next</button>
