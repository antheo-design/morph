<script lang="ts">
  interface Todo { id: number; text: string; done: boolean }
  let { title = 'Tasks', onCount }: { title?: string; onCount?: (left: number) => void } = $props();
  let todos = $state<Todo[]>([{ id: 1, text: 'Water the plants', done: false }, { id: 2, text: 'Call home', done: true }]);
  let draft = $state('');
  let filter = $state<'all' | 'open'>('all');
  let next = 3;
  const left = $derived(todos.filter((t) => !t.done).length);
  const shown = $derived.by(() => {
    if (filter === 'all') return todos;
    return todos.filter((t) => !t.done);
  });
  $effect(() => {
    onCount?.(left);
  });
  function add(event: SubmitEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    todos.push({ id: next++, text: draft.trim(), done: false });
    draft = '';
  }
  function remove(id: number) {
    const at = todos.findIndex((t) => t.id === id);
    if (at >= 0) todos.splice(at, 1);
  }
</script>

<section class="todo">
  <h2>{title} <small>({left} left)</small></h2>
  <form onsubmit={add}>
    <input bind:value={draft} placeholder="Add a task" aria-label="New task" />
    <button disabled={!draft.trim()}>Add</button>
  </form>
  <button onclick={() => (filter = filter === 'all' ? 'open' : 'all')}>{filter}</button>
  <ul>
    {#each shown as todo, i (todo.id)}
      <li class={{ done: todo.done, first: i === 0 }}>
        <label><input type="checkbox" bind:checked={todo.done} /> {todo.text}</label>
        <button aria-label="Remove {todo.text}" onclick={() => remove(todo.id)}>x</button>
      </li>
    {:else}
      <li>Nothing here</li>
    {/each}
  </ul>
</section>

<style>
  .done { text-decoration: line-through; }
</style>
