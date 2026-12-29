<script>
  let n = 1;
  let promise = get(n);
  async function get(k) {
    await new Promise((r) => setTimeout(r, 30));
    if (k > 2) throw new Error('too many');
    return { k };
  }
  function more() {
    n += 1;
    promise = get(n);
  }
</script>

{#await promise}<p>...</p>{:then { k }}<p>{k}</p>{:catch e}<p>{e.message}</p>{/await}
<button on:click={more}>more</button>
