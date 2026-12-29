<script>
let { n = $bindable(0) } = $props();
</script>
<button onclick={() => n++}>{n}</button>
