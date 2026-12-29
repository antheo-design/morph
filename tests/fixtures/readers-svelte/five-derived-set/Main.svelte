<script lang="ts">
  let { likes = 3, onLike }: { likes?: number; onLike?: (n: number) => void } = $props();
  let base = $state(likes);
  let shown = $derived(base * 1);
  function like() {
    shown += 1;
    onLike?.(shown);
  }
</script>

<button onclick={like}>{shown} likes</button>
<button onclick={() => (base = base + 10)}>Base {base}</button>
