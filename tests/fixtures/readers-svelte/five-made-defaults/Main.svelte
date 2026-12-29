<script lang="ts">
  import { setContext } from 'svelte';
  import Picker from './Picker.svelte';
  import Field from './Field.svelte';
  import Twice from './Twice.svelte';
  setContext('form', { size: 'lg' });
  const LETTERS = ['b', 'c'];
  let picked = $state<string[]>(['b']);
  let other = $state(0);
</script>

<Picker />
<Picker bind:value={picked} options={LETTERS} />
<p>{picked.join()}</p>
<Field label="Name" />
<Field label="City" id="city" size="sm" />
<Twice n={other} />
<Twice n={other} twice={1} />
<button onclick={() => other++}>{other}</button>
