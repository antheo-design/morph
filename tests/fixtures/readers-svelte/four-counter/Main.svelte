<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  export let start = 0;
  export let label = 'Count';
  export let disabled: boolean | undefined = undefined;
  const dispatch = createEventDispatcher<{ change: number; reset: void }>();
  let count = start;
  let mounted = false;
  $: double = count * 2;
  $: isBig = double > 6;
  $: if (count > 5) {
    count = 5;
  }
  $: dispatch('change', count);
  onMount(() => {
    mounted = true;
  });
  function reset() {
    count = start;
    dispatch('reset');
  }
</script>

<div class="counter" class:big={isBig} {...$$restProps}>
  <span>{label}: {count} ({double}) {mounted ? 'ready' : ''}</span>
  <button {disabled} on:click={() => (count += 1)}>+</button>
  <button {disabled} on:click|preventDefault|stopPropagation={reset}>reset</button>
</div>
