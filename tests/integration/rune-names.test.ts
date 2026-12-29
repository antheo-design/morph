import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { besideReact } from './beside.js';

/** `const state = …` beside `$state(…)` is a store to Svelte, so a value of that name gets another one, in every place it is read. */
const SHAPES: Record<string, string> = {
  'a provider that hands its state down': `import { createContext, useContext, useReducer, type ReactNode } from 'react';
interface S { n: number }
const Ctx = createContext<{ state: S; add: () => void }>({ state: { n: 0 }, add: () => {} });
function Provider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer((s: S, by: number) => ({ n: s.n + by }), { n: 0 });
  return <Ctx.Provider value={{ state, add: () => dispatch(1) }}>{children}</Ctx.Provider>;
}
function Show() { const { state, add } = useContext(Ctx); return <button onClick={add}>{state.n}</button>; }
export default function T() { return <Provider><Show /></Provider>; }
`,
  'a provider under a condition, a setter and values with such names, and a hook': `import { createContext, useContext, useEffect, useReducer, useState, type ReactNode } from 'react';
interface S { n: number }
interface Given { state: S; effect: (s: S) => void; derived: number; host: string }
const Ctx = createContext<Given>({ state: { n: -1 }, effect: () => {}, derived: 0, host: 'none' });
function useCart() {
  const [state, dispatch] = useReducer((s: S, by: number) => ({ n: s.n + by }), { n: 0 });
  const derived = state.n * 2;
  return { state, derived, add: () => dispatch(1) };
}
function Provider({ quiet, children }: { quiet: boolean; children: ReactNode }) {
  const [state, effect] = useState<S>({ n: 5 });
  const [host] = useState('h');
  const derived = state.n + 1;
  const { state: other, add } = useCart();
  useEffect(() => { document.title = host + derived + other.n; }, [derived, host, other.n]);
  return <div>{quiet ? <b>{state.n}</b> : <Ctx.Provider value={{ state, effect, derived, host }}><button onClick={add}>add {other.n}</button>{children}</Ctx.Provider>}</div>;
}
function Show() {
  const state = useContext(Ctx);
  const [more, setMore] = useState(0);
  return <button onClick={() => { state.effect({ n: state.state.n + 1 }); setMore(more + 1); }}>{state.state.n} {state.derived} {state.host} {more}</button>;
}
export default function T() {
  const [state, setState] = useState(false);
  return <div><Provider quiet={state}><Show /></Provider><button onClick={() => setState(!state)}>quiet</button></div>;
}
`,
};

describe('a value named like a rune', () => {
  for (const [name, code] of Object.entries(SHAPES)) {
    it(name, { skip: NO_PAGE }, async () => {
      // (Angular keeps what a provider is given while it does not show it, and says so)
      const made = await besideReact({ 'T.tsx': code }, 'T.tsx', { actions: 14, says: name.includes('under a condition') ? ['angular-children-kept'] : [] });
      const svelte = Object.values(made.svelte!).join('\n');
      assert.match(svelte, /let stateValue = \$state\.raw/);
      // what is provided keeps its keys, and reads the new names
      assert.match(svelte, /Ctx\.set\(\(\) =>[^;]*state: stateValue,/);
    });
  }
});
