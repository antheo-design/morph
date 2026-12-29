<script>
  import { cart } from './cart.js';
  import Line from './Line.svelte';
  $: total = $cart.reduce((n, l) => n + l.price, 0);
</script>

{#each $cart as line, i}
  <Line {...line} on:remove={() => cart.remove(i)} />
{/each}
<p>Total {total}</p>
<button on:click={() => cart.add({ name: 'Tea', price: 2 })}>Tea</button>
