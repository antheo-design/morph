<script lang="ts">
  let { room, left }: { room: string; left: (room: string) => void } = $props();
  $effect(() => {
    const name = room.toUpperCase();
    const stop = () => left(`${name} ${room}`);
    return stop;
  });
  const begin = (name: string) => () => left(`begun ${name}`);
  $effect(() => begin(room));
</script>

<p>{room}</p>
