<script>
  import { beforeUpdate, afterUpdate } from 'svelte';
  export let onLog = undefined;
  let n = 0;
  beforeUpdate(() => onLog?.(`before ${n}`));
  afterUpdate(() => onLog?.(`after ${n}`));
</script>

<button on:click={() => (n += 1)}>{n}</button>
