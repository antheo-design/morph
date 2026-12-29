<script>
  import Tabs from './Tabs.svelte';
  import Panel from './Panel.svelte';
  let active = 'a';
</script>

<Tabs bind:active names={['a', 'b']}>
  <Panel name="a">First</Panel>
  <Panel name="b">Second</Panel>
</Tabs>
<button on:click={() => (active = 'b')}>Go b</button>
<p>{active}</p>
