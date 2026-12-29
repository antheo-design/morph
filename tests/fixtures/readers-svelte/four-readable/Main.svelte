<script>
import { readable, derived } from 'svelte/store';
const t = readable(1, (set) => { const i = setInterval(() => set(2), 1000); return () => clearInterval(i); });
const d = derived(t, ($t, set) => { set($t * 3); }, 0);
</script>
<p>{$t} {$d}</p>
