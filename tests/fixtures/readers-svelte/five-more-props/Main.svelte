<script lang="ts">
  import Chip from './Chip.svelte';
  let on = $state(false);
  const extra = { title: 'From an object', 'data-kind': 'x' };
  let size = $state<'s' | 'l'>('s');
</script>

<Chip {size} {on} label="One" onpress={() => (on = !on)} class="mine" {...extra} />
<Chip label="Two" style="color: red" disabled />
<Chip label="Three" bind:on data-x={size} />
<button onclick={() => (size = size === 's' ? 'l' : 's')}>{size}</button>
<p>{on}</p>
