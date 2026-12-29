<script>
import Modal from './Modal.svelte';
let open = false;
</script>
<button on:click={() => (open = true)}>open</button>
<Modal bind:open on:close={() => console.log('x')}><h2 slot="header">Head</h2><p>Body</p></Modal>
