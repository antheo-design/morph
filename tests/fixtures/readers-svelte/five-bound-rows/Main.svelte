<script>
import Row from './Row.svelte';
let rows = $state([{ n: 1 }, { n: 2 }]);
</script>
{#each rows as row, i (i)}<Row bind:n={row.n} />{/each}
{#each rows as _, i}<Row bind:n={rows[i].n} />{/each}
<p>{rows.map((r) => r.n).join()}</p>
