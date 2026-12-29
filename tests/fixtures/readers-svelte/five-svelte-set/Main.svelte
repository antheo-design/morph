<script>
import { SvelteSet, SvelteMap } from 'svelte/reactivity';
const picked = new SvelteSet();
const names = new SvelteMap([['a', 1]]);
</script>
{#each ['a', 'b'] as x}<button onclick={() => (picked.has(x) ? picked.delete(x) : picked.add(x))}>{x} {picked.has(x)}</button>{/each}<p>{picked.size} {[...picked].join()} {names.get('a')}</p><button onclick={() => names.set('a', names.get('a') + 1)}>m</button>
