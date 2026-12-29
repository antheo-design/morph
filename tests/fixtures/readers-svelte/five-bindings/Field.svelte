<script lang="ts">
  let { label, value = $bindable(''), ...rest }: { label: string; value?: string; [key: string]: unknown } = $props();
</script>

<label class="field" {...rest}>{label} <input bind:value /></label>
<button type="button" onclick={() => (value = '')}>Clear</button>
