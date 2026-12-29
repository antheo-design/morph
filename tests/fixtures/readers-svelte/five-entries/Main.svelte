<script>
let o = $state({ a: 1, b: 2 });
</script>
{#each Object.entries(o) as [k, v] (k)}<button onclick={() => o[k]++}>{k}{v}</button>{/each}
