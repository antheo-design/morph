<script lang="ts">
  import Count from './Count.svelte';
  let signup = $state(false);
  let step = $state(0);
</script>

{#if signup}
  <form><label>Email <input name="email" /></label></form>
{:else}
  <form><label>User <input name="user" /></label></form>
{/if}
{#if step === 0}<Count label="A" />{:else if step === 1}<Count label="B" />{:else}<p>end</p>{/if}
<button onclick={() => (signup = !signup)}>switch</button>
<button onclick={() => (step = (step + 1) % 3)}>next</button>
