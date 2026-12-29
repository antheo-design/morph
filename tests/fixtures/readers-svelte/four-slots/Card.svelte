<script>
  import { createEventDispatcher } from 'svelte';
  export let title = '';
  let open = true;
  const dispatch = createEventDispatcher();
  function toggle() {
    open = !open;
    dispatch('toggle', open);
  }
</script>

<article>
  <h3 on:click={toggle}>{title}</h3>
  {#if open}<slot {open} close={toggle}><em>Nothing inside</em></slot>{/if}
  {#if $$slots.footer}<footer><slot name="footer" year={1999} /></footer>{/if}
</article>
