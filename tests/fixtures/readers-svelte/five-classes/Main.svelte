<script lang="ts">
  import { Counter, Tasks } from './counter.svelte';
  import Show from './Show.svelte';

  class Toggle {
    on = $state(false);
    flip = () => (this.on = !this.on);
  }

  const counter = new Counter(3, 2);
  const tasks = new Tasks(['read', 'write']);
  const toggle = new Toggle();
  let text = $state('');

  function add(event: SubmitEvent) {
    event.preventDefault();
    if (!text) return;
    tasks.add(text);
    text = '';
  }
</script>

<button onclick={counter.add}>{counter.count} / {counter.clicks}</button>
<button onclick={() => counter.reset()}>reset</button>
<button onclick={() => (counter.count = 7)}>seven</button>
<Show {counter} />

<form onsubmit={add}>
  <input bind:value={text} aria-label="Task" />
  <select bind:value={tasks.filter} aria-label="Filter">
    <option value="all">All</option>
    <option value="open">Open</option>
  </select>
</form>
<ul>
  {#each tasks.shown as task (task.id)}
    <li class:done={task.done}>
      <button onclick={() => tasks.toggle(task.id)}>{task.text}</button>
      <button aria-label="Remove {task.text}" onclick={() => tasks.remove(task.id)}>x</button>
    </li>
  {/each}
</ul>
<p>{tasks.left} left</p>
<button aria-pressed={toggle.on} onclick={toggle.flip}>{toggle.on ? 'on' : 'off'}</button>
