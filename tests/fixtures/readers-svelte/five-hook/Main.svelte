<script lang="ts">
  import { useCounter } from './counter.svelte.ts';
  let { step = 1 }: { step?: number } = $props();
  const counter = useCounter(2, () => step);
</script>

<button onclick={counter.add}>{counter.count} doubled {counter.double}</button>
<button onclick={() => counter.reset()}>Reset</button>
