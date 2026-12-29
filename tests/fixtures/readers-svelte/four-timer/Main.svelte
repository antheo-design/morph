<script>
  import { onDestroy } from 'svelte';
  export let seconds = 3;
  let left = seconds;
  let running = false;
  let timer;
  $: if (left <= 0) stop();
  $: label = running ? `${left}s` : 'ready';
  function start() {
    left = seconds;
    running = true;
    clearInterval(timer);
    timer = setInterval(() => { left -= 1; }, 1000);
  }
  function stop() {
    running = false;
    clearInterval(timer);
  }
  onDestroy(() => clearInterval(timer));
</script>

<button on:click={start} class:running>{label}</button>
{#key left}<span>{left}</span>{/key}
