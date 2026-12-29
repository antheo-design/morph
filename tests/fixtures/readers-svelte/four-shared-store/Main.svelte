<script>
import { writable, get } from 'svelte/store';
const s = writable({ a: 1 });
function bump() { $s.a += 1; }
let seen = 0;
</script>
<button on:click={bump}>{$s.a}</button><button on:click={() => (seen = get(s).a)}>g {seen}</button>
