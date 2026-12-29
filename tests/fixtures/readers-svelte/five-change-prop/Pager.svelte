<script lang="ts">
  // every name the setter could have is a prop already
  let { page = $bindable(1), pageNow = 0, setPage, onPageChange }: { page?: number; pageNow?: number; setPage?: number; onPageChange?: (page: number) => void } = $props();
</script>

<button onclick={() => { page += 1; onPageChange?.(page); }}>{page} {pageNow} {setPage}</button>
