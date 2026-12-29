<script lang="ts">
  let { html = '<b>bold</b>' }: { html?: string } = $props();
  let step = $state(0);
  let pairs = $state<[string, { n: number }][]>([['a', { n: 1 }], ['b', { n: 2 }]]);
</script>

{#if step === 0}
  <p>zero</p>
{:else if step === 1}
  <p>one</p>
{:else}
  <p>many {step}</p>
{/if}
{#key step}<input aria-label="fresh" />{/key}
{#each pairs as [name, { n, ...others }], i (name)}
  {@const double = n * 2}
  <p>{i}: {name} {double} {Object.keys(others).length}</p>
{/each}
{#each { length: 3 } as _, i}<i>{i}</i>{/each}
<div>{@html html}</div>
<button onclick={() => step++}>Step</button>
<button onclick={() => pairs.reverse()}>Turn</button>
<button onclick={() => (pairs[0]![1].n += 1)}>Add</button>
