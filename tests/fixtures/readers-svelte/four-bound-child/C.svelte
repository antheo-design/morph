<script>
import { createEventDispatcher } from 'svelte';
export let value = 0;
const dispatch = createEventDispatcher();
$: dispatch('change', value);
$: doubled = value * 2;
</script>
<button on:click={() => (value += 1)}>{value} {doubled}</button>
