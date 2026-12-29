<script lang="ts">
  interface Props {
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
  }
  let { checked = $bindable(false), onCheckedChange }: Props = $props();

  function flip() {
    checked = !checked;
    onCheckedChange?.(checked);
  }
</script>

<button role="switch" aria-checked={checked} onclick={flip}>{checked ? 'On' : 'Off'}</button>
