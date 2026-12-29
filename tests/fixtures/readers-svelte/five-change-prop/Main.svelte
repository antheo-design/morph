<script lang="ts">
  import Pager from './Pager.svelte';
  import Switch from './Switch.svelte';

  let on = $state(false);
  let page = $state(1);
  let told = $state('nothing');
</script>

<Switch bind:checked={on} onCheckedChange={(next) => (told = `switch ${next}`)} />
<Switch onCheckedChange={(next) => (told = `other ${next}`)} />
<Pager bind:page setPage={3} onPageChange={(next) => (told = `page ${next}`)} />
<p>{on} {page} {told}</p>
<button onclick={() => (on = !on)}>From outside</button>
