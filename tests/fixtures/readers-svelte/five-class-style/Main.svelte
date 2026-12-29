<script lang="ts">
  let { tone = 'red', wide = false, class: extra = '' }: { tone?: string; wide?: boolean; class?: string } = $props();
  let on = $state(false);
  let width = $state(40);
</script>

<div class={['card', on && 'on', { wide, narrow: !wide }, extra]} style:color={tone} style:width="{width}px" style="border-top: 1px solid {tone}; margin: 0">
  <button class="b" class:on class:off={!on} onclick={() => (on = !on)}>{on ? 'On' : 'Off'}</button>
  <button style="width: {width}px" onclick={() => (width += 10)}>Wider</button>
</div>
