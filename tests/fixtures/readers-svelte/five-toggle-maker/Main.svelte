<script>
function createToggle(first) { let on = $state(first); return { get on() { return on; }, set on(v) { on = v; }, flip() { on = !on; } }; }
const t = createToggle(true);
</script>
<button onclick={t.flip}>{t.on}</button><button onclick={() => (t.on = false)}>off</button>
