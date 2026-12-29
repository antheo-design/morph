<script lang="ts">
type Item = { id: string; title: string; body: string };
let { items = [{ id: 'a', title: 'A', body: 'aa' }, { id: 'b', title: 'B', body: 'bb' }], multiple = false }: { items?: Item[]; multiple?: boolean } = $props();
let open = $state<Record<string, boolean>>({});
function toggle(id: string) {
  const was = open[id];
  if (!multiple) for (const key of Object.keys(open)) open[key] = false;
  open[id] = !was;
}
</script>
{#each items as { id, title, body } (id)}
<section><button aria-expanded={!!open[id]} onclick={() => toggle(id)}>{title}</button>{#if open[id]}<p>{body}</p>{/if}</section>
{/each}
