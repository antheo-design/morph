<script lang="ts">
  import type { HTMLButtonAttributes } from 'svelte/elements';
  interface Props extends HTMLButtonAttributes { size?: 's' | 'l'; on?: boolean; label: string; onpress?: () => void }
  let { size = 's', on = $bindable(false), label, onpress, class: name, ...others }: Props = $props();
  const css = $derived(['chip', size === 'l' && 'big', on && 'on', name].filter(Boolean).join(' '));
</script>

<button type="button" class={css} aria-pressed={on} onclick={() => { on = !on; onpress?.(); }} {...others}>{label}</button>
