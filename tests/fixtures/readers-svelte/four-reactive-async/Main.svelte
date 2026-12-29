<script>
let id = 1;
let data = null;
let loading = false;
$: load(id);
async function load(n) { loading = true; await Promise.resolve(); data = 'item ' + n; loading = false; }
</script>
<p>{loading ? '...' : data}</p><button on:click={() => id++}>n</button>
