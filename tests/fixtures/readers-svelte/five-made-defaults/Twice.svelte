<script lang="ts">
  let { n, twice = n * 2, list = [n], say = () => n }: { n: number; twice?: number; list?: number[]; say?: () => number } = $props();
  let runs = $state(0);
  let seen = 0;
  let said = $state(-1);
  $effect(() => {
    list;
    say;
    seen += 1;
    runs = seen;
  });
</script>

<p>{n} {twice} {list[0]} {runs}</p>
<button onclick={() => (said = say())}>{said}</button>
