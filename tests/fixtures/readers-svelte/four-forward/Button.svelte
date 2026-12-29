<script>
  export let kind = 'plain';
  let className = '';
  export { className as class };
</script>

<button class="btn {kind} {className}" on:click on:keydown {...$$restProps}><slot>Button</slot></button>
