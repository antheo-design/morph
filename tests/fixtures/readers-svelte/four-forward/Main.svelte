<script>
  import Button from './Button.svelte';
  let clicks = 0;
  let keys = '';
</script>

<Button kind="main" on:click={() => clicks++} on:keydown={(e) => (keys += e.key)} title="T">Go</Button>
<p>{clicks} {keys}</p>
