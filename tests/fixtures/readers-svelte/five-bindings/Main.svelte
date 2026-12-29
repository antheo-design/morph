<script lang="ts">
  import Field from './Field.svelte';
  let name = $state('Ada');
  let agreed = $state(false);
  let size = $state('m');
  let extras = $state<string[]>(['ice']);
  let level = $state(3);
  let notes = $state('');
  let fruit = $state('pear');
  let many = $state<string[]>([]);
  let open = $state(false);
  let upper = $state('ab');
</script>

<Field label="Name" bind:value={name} />
<p>{name}</p>
<label><input type="checkbox" bind:checked={agreed} /> I agree</label>
{#each ['s', 'm', 'l'] as s}
  <label><input type="radio" name="size" value={s} bind:group={size} /> {s}</label>
{/each}
{#each ['ice', 'lemon'] as e}
  <label><input type="checkbox" value={e} bind:group={extras} /> {e}</label>
{/each}
<input type="number" bind:value={level} min="0" max="10" />
<textarea bind:value={notes}></textarea>
<select bind:value={fruit}>
  <option value="apple">Apple</option>
  <option value="pear">Pear</option>
</select>
<input bind:value={() => upper.toUpperCase(), (v) => (upper = v.toLowerCase())} />
<details bind:open><summary>More</summary>Text</details>
<p>{agreed} {size} {extras.join('+')} {level} {notes.length} {fruit} {many.length} {open} {upper}</p>
