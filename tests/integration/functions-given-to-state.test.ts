import { describe, it } from 'node:test';
import { sameAsReact } from './same-as-react.js';

/** React calls a function handed to `useState` for the first value, and one handed to a setter with the value there is. */
const H = `import * as React from 'react';
import { useState, useEffect } from 'react';
const start = () => ({ a: 1, list: [0] });
const make = (n: number) => () => ({ n });
const twice = (n: number) => n * 2;
function useCount(first: number) { const [n, setN] = useState(first); return [n, setN] as const; }
function useBox<T>(first: T) { const [v, setV] = useState(first); return { v, setV }; }
function useStored<T>(key: string, initial: T | (() => T)): [T, (v: T | ((was: T) => T)) => void] { const [v, setV] = useState<T>(initial); useEffect(() => { document.title = key + JSON.stringify(v); }, [key, v]); return [v, setV]; }
function useToggle(first: boolean): [boolean, (next?: boolean) => void] { const [on, setOn] = useState(first); return [on, (next) => setOn((was) => next ?? !was)]; }
function useWrapped<T>(first: T) { const [v, setV] = useState(first); const set = (next: T | ((p: T) => T)) => setV(next); return [v, set] as const; }
function Row({ onPick }: { onPick: React.Dispatch<React.SetStateAction<number>> }) { return <button onClick={() => onPick((p) => p + 10)}>row</button>; }
function Loads({ load }: { load?: () => string }) { const [v, setV] = useState(load); return <p onClick={() => setV('new')}>{v ?? 'none'}</p>; }
`;
const c = (name: string, body: string): void => { it(name, () => sameAsReact(`${H}\nexport default function T() {\n${body}\n}\n`, undefined, 14)); };

describe('functions given to state', () => {
  c('a first value from a function by its name', `const [s, setS] = useState(start); const [b, setB] = useState(make(7)); return <div><button onClick={() => { setS((p) => ({ ...p, a: p.a + 1 })); setB({ n: 1 }); }}>go</button>{s.a} {s.list.length} {b.n}</div>;`);
  c('a first value from a prop that may be missing', `return <div><Loads load={() => 'made'} /><Loads /></div>;`);
  c('the setter of a hook, given a function', `const [n, setN] = useCount(1); const { v, setV } = useBox(['a']); return <div><button onClick={() => setN((p) => p + 1)}>{n}</button><button onClick={() => setV((p) => [...p, 'b'])}>{v.join()}</button><button onClick={() => setN(4)}>4</button></div>;`);
  c('a value or a function', `const [a, setA] = useStored('a', () => 4); const [w, setW] = useWrapped(2); return <div><button onClick={() => setA(a + 1)}>{a}</button><button onClick={() => setA((p) => p * 2)}>x</button><button onClick={() => setW((p) => p + 1)}>{w}</button><button onClick={() => setW(9)}>9</button></div>;`);
  c('a function by its name, and one that may be called without', `const [n, setN] = useState(1); const [on, toggle] = useToggle(false); return <div><button onClick={() => setN(twice)}>{n}</button><button onClick={() => toggle()}>{on ? 'on' : 'off'}</button><button onClick={() => toggle(true)}>on</button></div>;`);
  c('a setter handed to a child', `const [n, setN] = useState(1); return <div>{n}<Row onPick={setN} /></div>;`);
});
