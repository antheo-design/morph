<script>
  import { onMount, onDestroy, afterUpdate, tick } from 'svelte';
  export let onLog = undefined;
  let list = ['a'];
  let node;
  let height = 0;
  afterUpdate(() => {
    if (list.length < 2) onLog?.(`after ${node.children.length}`);
  });
  onMount(() => {
    onLog?.(`mount ${node.children.length}`);
    return () => onLog?.('cleanup');
  });
  onDestroy(() => onLog?.('destroy'));
  async function add() {
    list = [...list, 'b'];
    await tick();
    height = node.children.length;
  }
</script>

<ul bind:this={node}>{#each list as l}<li>{l}</li>{/each}</ul>
<button on:click={add}>Add {height}</button>
