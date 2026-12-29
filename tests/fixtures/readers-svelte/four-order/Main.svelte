<script>
  export let a = 1;
  export let b = 2;
  let note = '';
  $: area = width * b;
  $: width = a + shift;
  let shift = 1;
  $: note = `${area}/${width}`;
  $: ({ x, y } = { x: a, y: b + shift });
</script>

<p>{area} {width} {note} {x} {y}</p>
<button on:click={() => (shift += 1)}>shift</button>
<button on:click={() => (a += 1)}>a</button>
<button on:click={() => { b *= 2; a = 0; }}>both</button>
