<script>
  import Card from './Card.svelte';
  let picked = '';
</script>

<Card title="First" let:close let:open on:toggle={(e) => (picked = String(e.detail))}>
  <p>Body {open}</p>
  <button on:click={close}>Close</button>
  <span slot="footer" let:year>Since {year}</span>
</Card>
<Card title="Second" />
<p>{picked}</p>
