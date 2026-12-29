<script>
  let items = [{ id: 1, name: 'Pen', qty: 1 }, { id: 2, name: 'Book', qty: 2 }];
  let query = '';
  let sum = 0;
  $: found = items.filter((i) => i.name.toLowerCase().includes(query.toLowerCase()));
  $: {
    sum = 0;
    for (const i of items) sum += i.qty;
  }
  function add() {
    items = [...items, { id: items.length + 1, name: `Thing ${items.length + 1}`, qty: 1 }];
  }
  function more(item) {
    item.qty += 1;
    items = items;
  }
  function push() {
    items.push({ id: items.length + 1, name: 'Pushed', qty: 3 });
    items = items;
  }
</script>

<input bind:value={query} placeholder="Find" />
<ul>
  {#each found as item (item.id)}
    <li>{item.name} x {item.qty} <button on:click={() => more(item)}>more</button></li>
  {:else}
    <li>none</li>
  {/each}
</ul>
<p>{sum}</p>
<button on:click={add}>Add</button>
<button on:click={push}>Push</button>
