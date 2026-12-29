<script>
import { getContext } from 'svelte';
const { up } = getContext('n');
const c = getContext('n');
</script>
<button onclick={up}>{c.n}</button>
