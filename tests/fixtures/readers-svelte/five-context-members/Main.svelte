<script>
import Child from './Child.svelte';
import { setContext } from 'svelte';
let n = $state(0);
setContext('n', { get n() { return n; }, up: () => n++ });
</script>
<Child /><p>{n}</p>
