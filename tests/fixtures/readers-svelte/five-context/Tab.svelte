<script lang="ts">
  import { getContext, type Snippet } from 'svelte';
  let { value, children }: { value: string; children?: Snippet } = $props();
  const tabs = getContext<{ current: string; pick(next: string): void }>('tabs');
</script>

<button role="tab" aria-selected={tabs.current === value} onclick={() => tabs.pick(value)}>{@render children?.()}</button>
