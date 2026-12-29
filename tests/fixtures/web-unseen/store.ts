import { create, type StateCreator } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { subscribeWithSelector } from 'zustand/middleware';

export interface Todo { id: number; text: string; done: boolean }
interface Todos { items: Todo[]; add: (text: string) => void; toggle: (id: number) => void }
const make: StateCreator<Todos> = (set, get) => ({
  items: [],
  add: (text) => set((s) => ({ items: [...s.items, { id: get().items.length + 1, text: `${text} ${get().items.length}`, done: false }] })),
  toggle: (id) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, done: !i.done } : i)) })),
});
export const useTodos = create<Todos>()(subscribeWithSelector(make));
export const vanilla = createStore<{ bears: number }>()(() => ({ bears: 1 }));
