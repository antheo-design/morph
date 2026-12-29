import { useEffect } from 'react';
import { useSelector, useDispatch, Provider, type TypedUseSelectorHook } from 'react-redux';
import { configureStore, createSlice } from '@reduxjs/toolkit';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from 'zustand';
import { atom, useAtom, useSetAtom, useAtomValue, Provider as AtomProvider } from 'jotai';
import { atomWithReset } from 'jotai/utils';
import { useTodos, vanilla } from './store';

const picks = createSlice({ name: 'picks', initialState: { ids: [1, 2] as number[] }, reducers: { drop: (s) => { s.ids.pop(); }, put: (s, a: { payload: number }) => { s.ids.push(a.payload); } } });
const store = configureStore({ reducer: { picks: picks.reducer } });
type State = ReturnType<typeof store.getState>;
type AppDispatch = typeof store.dispatch;
const useAppSelector: TypedUseSelectorHook<State> = useSelector;
const useAppDispatch = useDispatch.withTypes<AppDispatch>();
const count = atomWithReset<number>(0);
const doubled = atom((get) => get(count) * 2);

function Row({ id }: { id: number }) {
  const has = useAppSelector((s) => s.picks.ids.includes(id));
  return <li>{id} {has ? 'in' : 'out'}</li>;
}
function Picks() {
  const ids = useAppSelector((s) => s.picks.ids);
  const dispatch = useAppDispatch();
  return <div><ul>{ids.map((id) => <Row key={id} id={id} />)}</ul><Row id={2} /><button onClick={() => dispatch(picks.actions.drop())}>drop</button><button onClick={() => dispatch(picks.actions.put(9))}>put</button></div>;
}
export function ReduxApp() {
  return <Provider store={store}><Picks /></Provider>;
}
export function TodoApp({ only = 'all' }: { only?: 'all' | 'done' }) {
  const shown = useTodos(useShallow((s) => s.items.filter((i) => only === "all" || i.done)));
  const { add, toggle } = useTodos(useShallow((s) => ({ add: s.add, toggle: s.toggle })));
  const total = useTodos((s) => s.items.length);
  const bears = useStore(vanilla, (s) => s.bears);
  useEffect(() => useTodos.subscribe((s) => { document.title = `${s.items.length}`; }), []);
  return (
    <div>
      <p>{total} {bears}</p>
      <ul>{shown.map((i) => <li key={i.id}><button onClick={() => toggle(i.id)}>{i.text}{i.done ? ' done' : ''}</button></li>)}</ul>
      <button onClick={() => add('milk')}>add</button>
      <button onClick={() => useTodos.setState({ items: [] })}>clear</button>
      <button onClick={() => { vanilla.setState((s) => ({ bears: s.bears + useTodos.getState().items.length })); }}>bear</button>
    </div>
  );
}
function Deep() { const [n, set] = useAtom(count); const twice = useAtomValue(doubled); return <button onClick={() => set((x) => x + 1)}>{n} {twice}</button>; }
export function AtomApp() {
  const reset = useSetAtom(count);
  const n = useAtomValue(count);
  return <div><Deep /><AtomProvider><p><Deep /></p></AtomProvider><i>{n}</i><button onClick={() => reset(0)}>reset</button></div>;
}
