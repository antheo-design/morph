<script>
let s = $state({ a: 1, list: [1, 2] });
const { a, list: [first, ...more] } = $derived(s);
</script>
<button onclick={() => { s.a++; s.list.push(3); }}>{a} {first} {more.length}</button>
