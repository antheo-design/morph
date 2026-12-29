<script lang="ts">
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  let { start = 0, onLog }: { start?: number; onLog?: (line: string) => void } = $props();
  let count = $state(start);
  let other = $state(0);
  let ticks = $state(0);
  let box: HTMLDivElement;
  let size = $state('');
  $effect.pre(() => {
    onLog?.(`pre ${count}`);
  });
  let seen = $state(0);
  $effect(() => {
    seen = count * 10 + untrack(() => other);
  });
  $effect(() => {
    const now = count;
    onLog?.(`count ${now}`);
    return () => onLog?.(`leave ${now}`);
  });
  onMount(() => {
    onLog?.(`mount ${box.textContent}`);
    const timer = setInterval(() => ticks++, 1000);
    return () => clearInterval(timer);
  });
  onDestroy(() => onLog?.('destroy'));
  async function grow() {
    count++;
    await tick();
    size = box.textContent ?? '';
  }
</script>

<div bind:this={box}>{count}</div>
<button onclick={grow}>Grow</button>
<button onclick={() => other++}>Other {other}</button>
<p>{seen}, {size} after {ticks > 0 ? 'some' : 'no'} time</p>
