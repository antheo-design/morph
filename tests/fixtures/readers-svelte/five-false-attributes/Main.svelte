<script lang="ts">
  let away = $state(false);
  let name = $state<string | null>(null);
</script>

<a href="/a" target={away && '_blank'} rel={away ? 'noreferrer' : undefined} title={name}>go</a>
<p title={false} aria-hidden={away} data-on={away} hidden={away}>text</p>
<b class="tag on {name}" class:on={away}>b</b>
<button onclick={() => (away = !away)}>away</button>
<button onclick={() => (name = name ? null : 'n')}>name</button>
