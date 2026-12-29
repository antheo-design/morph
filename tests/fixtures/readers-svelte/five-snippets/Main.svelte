<script lang="ts">
  import Table from './Table.svelte';
  const rows = [{ name: 'Tea', price: 3 }, { name: 'Coffee', price: 4 }];
  let picked = $state('');
</script>

{#snippet badge(text: string, strong = false)}
  <span class="badge" class:strong>{text}</span>
{/snippet}

<Table {rows} onpick={(name) => (picked = name)}>
  {#snippet row(item, index)}
    <td>{index + 1}. {item.name}</td>
    <td>{@render badge(`${item.price} euro`, item.price > 3)}</td>
  {/snippet}
  {#snippet empty()}<td>No rows</td>{/snippet}
  Prices of today
</Table>
<Table rows={[]} {badge}>Nothing</Table>
<p>{picked || 'none'}</p>
