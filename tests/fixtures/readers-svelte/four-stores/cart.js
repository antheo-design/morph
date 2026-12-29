import { writable } from 'svelte/store';

function create() {
  const { subscribe, update } = writable([{ name: 'Milk', price: 1 }]);
  return {
    subscribe,
    add: (line) => update((all) => [...all, line]),
    remove: (at) => update((all) => all.filter((_, i) => i !== at)),
  };
}

export const cart = create();
