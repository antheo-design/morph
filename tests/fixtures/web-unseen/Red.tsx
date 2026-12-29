import { useReducer } from 'react';
type A = { type: 'add' } | { type: 'reset'; to: number };
const start = (n: number) => ({ count: n * 2 });
function reducer(s: { count: number }, a: A) { return a.type === 'add' ? { count: s.count + 1 } : start(a.to); }
export function Reduced({ from = 2 }: { from?: number }) {
  const [s, send] = useReducer(reducer, from, start);
  const [on, flip] = useReducer((v: boolean) => !v, false);
  const [n, bump] = useReducer((v: number, by: number) => v + by, 0);
  return <p><b>{s.count}</b><button onClick={() => send({ type: 'add' })}>Add</button><button onClick={() => send({ type: 'reset', to: 5 })}>Reset</button><button onClick={flip}>{on ? 'on' : 'off'}</button><button onClick={() => bump(3)}>{n}</button></p>;
}
export function Merged() {
  const [form, set] = useReducer((old: { name: string; age: number }, next: Partial<{ name: string; age: number }>) => ({ ...old, ...next }), { name: '', age: 1 });
  return <div><input aria-label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })} /><button onClick={() => set({ age: form.age + 1 })}>{form.name} {form.age}</button></div>;
}
