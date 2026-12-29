<script>
let on = $state(false);
</script>
<button aria-pressed={on} data-on={on} hidden={on} title={on ? 'a' : undefined} draggable={on} spellcheck={!on} onclick={() => (on = !on)} disabled={null} tabindex="0">x</button><input value={on ? 'a' : 'b'} readonly maxlength="4" autocomplete="off" /><img alt="" src="a.png" loading="lazy" /><label for="z">l</label><td colspan="2">t</td>
