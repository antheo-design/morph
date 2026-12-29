<script>
let a = 1;
$: b = a * 2;
const first = b;
</script>
<p>{first} {b}</p><button on:click={() => a++}>x</button>
