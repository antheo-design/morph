<script lang="ts">
  import A from './A.svelte';
  import B from './B.svelte';
  let { level = 2 }: { level?: 1 | 2 | 3 } = $props();
  let useA = $state(true);
  let tag = $state('section');
  const Shown = $derived(useA ? A : B);
  const id = $props.id();
</script>

<svelte:element this={`h${level}`} id="{id}-title" class="title">Title</svelte:element>
<svelte:element this={tag} aria-labelledby="{id}-title">
  <Shown name="x" />
</svelte:element>
<button onclick={() => (useA = !useA)}>Swap</button>
<button onclick={() => (tag = 'div')}>Tag</button>
