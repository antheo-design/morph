<script>
let user = { name: 'a' };
function rename(u) { u.name += '!'; }
</script>
<p>{user.name}</p><button on:click={() => { rename(user); user = user; }}>x</button>
