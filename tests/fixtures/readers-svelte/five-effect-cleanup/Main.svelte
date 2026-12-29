<script lang="ts">
  import Seat from './Seat.svelte';
  let { onjoin, onleave }: { onjoin?: (room: string) => void; onleave?: (room: string, mood: string, seats: number) => void } = $props();
  let room = $state('general');
  let mood = $state('calm');
  let open = $state(true);
  const seats = $derived(room.length);
  $effect(() => {
    if (!open) return;
    onjoin?.(room);
    return () => onleave?.(room, mood, seats);
  });
</script>

<button onclick={() => (room += 's')}>{room}</button>
<button onclick={() => (mood += '!')}>{mood}</button>
<button onclick={() => (open = !open)}>{open}</button>
<button onclick={() => { mood += '?'; room += 'x'; }}>both</button>
<Seat {room} left={(name) => onleave?.(name, 'seat', 0)} />
