<script lang="ts">
  let { onsearch, onpick }: { onsearch?: (text: string) => void; onpick?: (what: string) => void } = $props();
  let query = $state('');
  let on = $state(false);
  let size = $state('s');
  let letters = $state('ab');
  const search = () => onsearch?.(query);
  const pick = () => onpick?.(`${on} ${size}`);
</script>

<input type="search" oninput={search} bind:value={query} />
<input type="checkbox" onchange={pick} bind:checked={on} />
<select onchange={pick} bind:value={size}><option value="s">S</option><option value="m">M</option></select>
<input aria-label="letters" bind:value={() => letters, (text) => (letters = text.replace(/\d/g, ''))} />
<p>{query} {on} {size} {letters}</p>
