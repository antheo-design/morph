<script>
let n = 0;
let shown = $state(0);
</script>
<button onclick={() => { n++; shown = n; }}>{shown}</button>
