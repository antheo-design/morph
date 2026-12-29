<script lang="ts">
  let id = $state(1);
  const load = (n: number) => new Promise<string>((done, fail) => setTimeout(() => (n % 3 === 0 ? fail(new Error('no ' + n)) : done('item ' + n)), 50));
  const promise = $derived(load(id));
</script>

{#await promise}
  <p>Loading</p>
{:then value}
  <p>Got {value}</p>
{:catch error}
  <p>Failed: {error.message}</p>
{/await}
<button onclick={() => id++}>Next</button>
