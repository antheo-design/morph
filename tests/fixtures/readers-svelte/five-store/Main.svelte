<script lang="ts">
  import { writable, derived } from 'svelte/store';
  const count = writable(1);
  const double = derived(count, (n) => n * 2);
  function reset() {
    count.set(0);
  }
</script>

<p>{$count} and {$double}</p>
<button onclick={() => $count++}>Add</button>
<button onclick={() => count.update((n) => n + 5)}>Five</button>
<button onclick={reset}>Reset</button>
<input type="number" bind:value={$count} />
