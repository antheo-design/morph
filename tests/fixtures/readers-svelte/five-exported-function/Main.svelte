<script>
import C from './C.svelte';
let c;
</script>
<C bind:this={c} /><button on:click={() => c.open('hi')}>o</button>
