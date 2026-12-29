<script>
  export let onLog = undefined;
  let text = 'hello';
  let show = true;
  function note(node, value) {
    onLog?.(`start ${value} ${node.tagName}`);
    return {
      update(next) { onLog?.(`update ${next}`); },
      destroy() { onLog?.('destroy'); },
    };
  }
</script>

<input bind:value={text} />
<p use:note={text}>{text}</p>
<button on:click={() => (show = !show)}>{show}</button>
