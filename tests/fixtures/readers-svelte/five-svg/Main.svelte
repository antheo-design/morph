<script>
let r = $state(5);
</script>
<svg viewBox="0 0 10 10" stroke-width="2" class="i"><circle cx="5" cy="5" {r} stroke-linecap="round" fill-opacity=".5" /><text text-anchor="middle">{r}</text></svg><button onclick={() => r++}>r</button>
