<script>
import C from './C.svelte';
let v = 1;
let log = [];
</script>
<C bind:value={v} on:change={(e) => (log = [...log, e.detail])} /><p>{v} {log.join()}</p><button on:click={() => (v = 7)}>set</button>
