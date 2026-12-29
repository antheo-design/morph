<script>
import { createEventDispatcher, onMount } from 'svelte';
export let open = false;
const dispatch = createEventDispatcher();
function close() { open = false; dispatch('close'); }
function onKey(e) { if (open && e.key === 'Escape') close(); }
</script>
<svelte:window on:keydown={onKey} />
{#if open}
<div class="backdrop" on:click|self={close} role="presentation"><div role="dialog"><slot name="header" /><hr /><slot /><button on:click={close}>Close</button></div></div>
{/if}
