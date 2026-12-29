<script>
import { onMount } from 'svelte';
let { until = 5 } = $props();
let now = $state(0);
const left = $derived(Math.max(0, until - now));
onMount(() => { const t = setInterval(() => { now += 1; if (now >= until) clearInterval(t); }, 500); return () => clearInterval(t); });
</script>
<p>{left === 0 ? 'done' : `${left} left`}</p>
