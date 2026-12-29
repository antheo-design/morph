<script>
let n = 0;
</script>
<button on:click={() => n++} on:click={() => (n *= 2)}>{n}</button>
