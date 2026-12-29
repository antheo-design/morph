<script lang="ts">
  import { getContext } from 'svelte';
  const uid = $props.id();
  const KIND = 'text';
  const form = getContext<{ size: string } | undefined>('form');
  let { id = uid, label, size = form?.size ?? 'md', type = KIND }: { id?: string; label: string; size?: string; type?: string } = $props();
</script>

<label for={id}>{label}</label><input {id} {type} class="field-{size}" />
