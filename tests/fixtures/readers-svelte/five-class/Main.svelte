<script lang="ts">
  let count = $state(0);
  let history = $state.raw<number[]>([]);
  const add = (by = 1) => {
    count += by;
    history = [...history, count];
  };
  const last = $derived(history.at(-1) ?? 0);
  const total = $derived.by(() => {
    let sum = 0;
    for (const n of history) sum += n;
    return sum;
  });
</script>

<button onclick={() => add()}>one</button>
<button onclick={() => add(5)}>five</button>
<output>{count} {last} {total} {history.length}</output>
