<script>
let n = 0;
</script>
<button on:click|once={() => n++}>{n}</button><button on:click|self={() => (n += 10)}>s<i>i</i></button><a href="#x" on:click|preventDefault|stopPropagation|capture={() => (n += 100)}>l</a>
