<script>
  import { createEventDispatcher } from 'svelte';
  export let name;
  export let price;
  const dispatch = createEventDispatcher();
</script>

<div>{name} {price.toFixed(2)} <button on:click={() => dispatch('remove')}>x</button></div>
