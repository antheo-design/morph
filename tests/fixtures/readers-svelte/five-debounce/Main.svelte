<script lang="ts">
  let { delay = 200, onSearch }: { delay?: number; onSearch?: (q: string) => void } = $props();
  let query = $state('');
  let settled = $state('');
  $effect(() => {
    const q = query;
    const timer = setTimeout(() => {
      settled = q;
      onSearch?.(q);
    }, delay);
    return () => clearTimeout(timer);
  });
</script>

<input bind:value={query} type="search" />
<p>{settled ? `Results for “${settled}”` : 'Type to search'}</p>
