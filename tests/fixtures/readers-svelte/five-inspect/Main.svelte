<script>
let n = $state(0);
$inspect(n);
$inspect(n).with(console.trace);
</script>
<button onclick={() => n++}>{n}</button>
