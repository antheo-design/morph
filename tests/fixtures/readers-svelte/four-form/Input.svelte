<script lang="ts">
  export let label: string;
  export let value = '';
  export let error: string | undefined = undefined;
  let id = `field-${label.toLowerCase()}`;
</script>

<label for={id}>{label}</label>
<input {id} class:invalid={!!error} bind:value on:input on:blur {...$$restProps} />
{#if error}<small>{error}</small>{/if}
