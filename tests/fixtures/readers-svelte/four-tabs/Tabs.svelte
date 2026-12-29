<script>
  import { setContext } from 'svelte';
  import { writable } from 'svelte/store';
  export let names = [];
  export let active = names[0];
  const current = writable(active);
  setContext('tabs', { current });
  $: current.set(active);
</script>

<div role="tablist">
  {#each names as name}<button role="tab" aria-selected={active === name} on:click={() => (active = name)}>{name}</button>{/each}
</div>
<slot />
