<script lang="ts">
  let { label }: { label: string } = $props();
  let n = $state(0);
</script>

<button onclick={() => n++}>{label}{n}</button>
