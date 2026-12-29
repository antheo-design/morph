<script lang="ts">
  import { setContext, type Snippet } from 'svelte';
  let { value, children }: { value: string; children?: Snippet } = $props();
  let current = $state(value);
  setContext('tabs', {
    get current() { return current; },
    pick(next: string) { current = next; },
  });
</script>

<div role="tablist">{@render children?.()}</div>
<p>Open: {current}</p>
