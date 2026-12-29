<script>
let n = $state(0);
function outer() { function inner() { n += 1; } inner(); inner(); return n; }
let last = $state(0);
</script>
<button onclick={() => (last = outer())}>{n} {last}</button>
