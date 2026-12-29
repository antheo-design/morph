<script>
  import { getContext } from 'svelte';
  export let name;
  const { current } = getContext('tabs');
</script>

{#if $current === name}<section><slot /></section>{/if}
