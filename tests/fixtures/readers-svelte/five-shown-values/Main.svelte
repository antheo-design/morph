<script>
let n = $state(0);
let s = $state('');
let u = $state(undefined);
</script>
{#if n}<p>n {n}</p>{/if}{#if s && n}<i>{s}</i>{/if}{u}{null}{false}{0}{n && 'x'}{[1, 2]}<button onclick={() => { n++; s += 'a'; }}>b</button>
