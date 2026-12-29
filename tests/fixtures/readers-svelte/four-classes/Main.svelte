<script>
export let kind = 'info';
export let dense = false;
const kinds = { info: 'blue', warn: 'yellow' };
$: classes = ['alert', kinds[kind], dense ? 'dense' : ''].join(' ');
$: style = dense ? 'padding: 2px; color: red' : '';
</script>
<div class={classes} {style} role="alert"><slot>None</slot></div><button on:click={() => { kind = 'warn'; dense = !dense; }}>k</button>
