<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import Input from './Input.svelte';
  const dispatch = createEventDispatcher();
  let values = { email: '', plan: 'free', terms: false };
  let errors: Record<string, string> = {};
  let sent = false;
  $: valid = values.email.includes('@') && values.terms;
  function submit() {
    errors = {};
    if (!values.email.includes('@')) errors.email = 'Not an address';
    if (!values.terms) errors.terms = 'Needed';
    if (Object.keys(errors).length === 0) {
      sent = true;
      dispatch('submit', { ...values });
    }
  }
</script>

<form on:submit|preventDefault={submit}>
  <Input label="Email" bind:value={values.email} error={errors.email} />
  <select bind:value={values.plan}>
    {#each ['free', 'pro'] as plan}<option value={plan}>{plan}</option>{/each}
  </select>
  <label><input type="checkbox" bind:checked={values.terms} /> Terms</label>
  {#if errors.terms}<em>{errors.terms}</em>{/if}
  <button type="submit" disabled={sent}>{sent ? 'Sent' : 'Send'}</button>
</form>
<p>{valid} {values.plan}</p>
