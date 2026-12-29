<script>
let el = $state();
let on = $state(false);
let w = $state('');
$effect(() => { if (el) w = el.tagName; else w = 'none'; });
</script>
{#if on}<b bind:this={el}>b</b>{/if}<button onclick={() => (on = !on)}>{w}</button>
