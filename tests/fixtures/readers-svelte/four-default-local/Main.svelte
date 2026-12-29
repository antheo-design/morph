<script>
  import Tag from './Tag.svelte';
  let n = 0;
</script>

<Tag /><Tag label="own" list={[n]} />
<button on:click={() => (n += 1)}>{n}</button>
