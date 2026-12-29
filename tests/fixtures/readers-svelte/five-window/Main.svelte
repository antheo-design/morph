<script lang="ts">
  let { title = 'Page' }: { title?: string } = $props();
  let last = $state('');
  let width = $state(0);
  let away = $state(0);
</script>

<svelte:window onkeydown={(e) => (last = e.key)} bind:innerWidth={width} />
<svelte:document onclick={() => away++} />
<svelte:head><title>{title} {last}</title></svelte:head>

<p>Last key {last || 'none'}, {width > 0 ? 'wide' : 'narrow'}, {away} clicks</p>
<button>Click me</button>
<input />
