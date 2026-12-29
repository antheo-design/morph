<script>
  const word = () => 'made';
  export let label = word();
  export let list = [1, 2];
  $: total = list.length;
</script>

<b>{label} {total}</b>
