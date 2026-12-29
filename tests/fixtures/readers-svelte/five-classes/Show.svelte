<script lang="ts">
  import type { Counter } from './counter.svelte';
  let { counter }: { counter: Counter } = $props();
</script>

<output>{counter.summary}, twice is {counter.double}</output>
<button onclick={() => counter.jump(10)}>ten</button>
