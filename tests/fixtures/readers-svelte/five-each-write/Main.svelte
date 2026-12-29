<script lang="ts">
  let rows = $state([{ name: 'a', tags: ['x'], open: false }, { name: 'b', tags: [], open: true }]);
  let numbers = $state([1, 2, 3]);
  let grid = $state([[0, 1], [1, 0]]);
  const open = $derived(rows.filter((r) => r.open).map((r) => r.name).join(','));
</script>

{#each rows as row, i}
  <div>
    <input bind:value={row.name} />
    <button onclick={() => (row.open = !row.open)}>{row.open ? 'close' : 'open'}</button>
    <button onclick={() => row.tags.push(`t${row.tags.length}`)}>{row.tags.join('/') || '-'}</button>
    <button onclick={() => rows.splice(i, 1)}>x</button>
  </div>
{/each}
{#each numbers as number, i}
  <input type="number" bind:value={numbers[i]} /><b>{number}</b>
{/each}
{#each grid as line, y}
  <p>{#each line as cell, x}<button onclick={() => (grid[y]![x] = cell ? 0 : 1)}>{cell}</button>{/each}</p>
{/each}
<p>{open}|{numbers.reduce((a, b) => a + (b ?? 0), 0)}</p>
