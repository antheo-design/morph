<script lang="ts">
  let { onSize }: { onSize?: (n: string) => void } = $props();
  let show = $state(true);
  function measure(node: HTMLElement) {
    onSize?.(`in ${node.textContent}`);
    return () => onSize?.('out');
  }
  // gives something back for one of the two elements, and nothing for the other
  const named = (node: HTMLElement) => {
    if (!node.id) return;
    onSize?.(`${node.id} in`);
    return () => onSize?.(`${node.id} out`);
  };
</script>

{#if show}
  <p {@attach measure}>Measured</p>
  <p id="one" {@attach named}>One</p>
  <p {@attach named}>Two</p>
  <p {@attach (show) => { show.title = 'Three'; }}>Three</p>
{/if}
<button onclick={() => (show = !show)}>Toggle</button>
