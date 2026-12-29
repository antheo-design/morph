/**
 * Code that gives another answer each time, or reads what is changed meanwhile, standing where a form has no place for "once,
 * here". The form has to say it apart. Each exports `App`; `later` is what its parent gives it after the first round.
 */
export const ONCE: Record<string, { code: string; later?: Record<string, unknown>[] }> = {
  'places that a memo throws once': {
    code: `import { useMemo, useState } from 'react';
      let seed = 7; const throwDie = () => (seed = (seed * 31 + 11) % 101);
      export function App() { const [n, setN] = useState(0); const stars = useMemo(() => [1, 2, 3].map((i) => <i key={i} style={{ left: throwDie() }} />), []); return <div>{stars}<button onClick={() => setN(n + 1)}>{n}</button></div>; }`,
  },
  'a memo around what a ref holds': {
    code: `import { useMemo, useRef, useState } from 'react';
      export function App() { const [n, setN] = useState(0); const box = useRef(0); const first = useMemo(() => <b>{box.current}</b>, []); return <div>{first}<button onClick={() => { box.current++; setN(n + 1); }}>{n}</button></div>; }`,
  },
  'a memo around a component that counts its renders': {
    code: `import { useMemo, useRef, useState } from 'react';
      function Drawn() { const times = useRef(0); times.current++; return <b>{times.current}</b>; }
      export function App() { const [n, setN] = useState(0); const one = useMemo(() => <Drawn />, []); return <div>{one}<button onClick={() => setN(n + 1)}>{n}</button></div>; }`,
  },
  'a memo whose markup an effect waits for': {
    code: `import { useEffect, useMemo, useRef, useState } from 'react';
      function Told({ mark }: { mark: React.ReactNode }) { const times = useRef(0); const box = useRef<HTMLElement>(null); useEffect(() => { times.current++; box.current!.title = 'given ' + times.current; }, [mark]); return <b ref={box}>{mark}</b>; }
      export function App() { const [n, setN] = useState(0); const mark = useMemo(() => <i>x</i>, []); return <div><Told mark={mark} /><button onClick={() => setN(n + 1)}>{n}</button></div>; }`,
  },
  'an argument that is another each time, shown twice': {
    code: `import { useState } from 'react';
      let made = 0; const nextId = () => 'id' + made++;
      export function App() { const [n, setN] = useState(0); const field = (id: string, label = nextId()) => <p><label htmlFor={id}>{label}</label><input id={id} title={label} /></p>; return <div>{field(nextId(), n > 1 ? 'given' : undefined)}{field(nextId())}<button onClick={() => setN(n + 1)}>{n}</button></div>; }`,
  },
  'an argument that a handler reads later': {
    code: `import { useRef, useState } from 'react';
      export function App({ onSeen }: { onSeen?: (n: number) => void }) { const [n, setN] = useState(0); const clicks = useRef(0); const more = (seen: number) => <button onClick={() => { clicks.current++; onSeen?.(seen); setN(n + 1); }}>{n}</button>; return <div>{more(clicks.current)}</div>; }`,
  },
  'the whole list, as each row sees it': {
    code: `import { useState } from 'react';
      let seed = 7; const deal = (cards: number[]) => cards.map((c) => c * (seed = (seed * 31 + 11) % 101));
      export function App() { const [n, setN] = useState(0); return <ul>{deal([1, 2, 3]).map((c, i, all) => <li key={i}>{c} then {all[i + 1]}</li>)}<button onClick={() => setN(n + 1)}>{n}</button></ul>; }`,
  },
  'the list in a ref, as a handler of a row reads it later': {
    code: `import { useRef, useState } from 'react';
      export function App({ onSeen }: { onSeen?: (n: number) => void }) { const [n, setN] = useState(0); const box = useRef([1]); return <div>{box.current.map((c, i, all) => <button key={i} onClick={() => { box.current = [...box.current, c + 1]; onSeen?.(all.length); setN(n + 1); }}>{c}</button>)}</div>; }`,
  },
  'a value that is asked for and shown': {
    code: `import { useState } from 'react';
      let turn = 0; const other = () => (turn++ % 3 ? 'turn ' + turn : ''); const more = () => (turn++ % 2 ? null : 'more ' + turn);
      export function App() { const [n, setN] = useState(0); return <div>{other() || <b>none</b>}{more() ?? <i>none</i>}{turn++ % 4 && <u>left</u>}<button onClick={() => setN(n + 1)}>{n}</button></div>; }`,
  },
  'the value before, held ahead of the write': {
    code: `import { useRef } from 'react';
      export function App({ value = 0 }: { value?: number }) { const last = useRef(-1); const was = <em>{last.current}</em>; last.current = value; return <button>{was} {value}</button>; }`,
    later: [{ value: 1 }, { value: 5 }],
  },
  'a return that asks what the next line changes': {
    code: `import { useRef } from 'react';
      export function App({ value = 0 }: { value?: number }) { const last = useRef(-1); if (last.current === value) return <b>as before</b>; last.current = value; return <button>{value}</button>; }`,
    later: [{ value: 0 }, { value: 5 }, { value: 5 }],
  },
  'a switch on what the next line changes': {
    code: `import { useRef } from 'react';
      export function App({ value = 0 }: { value?: number }) { const turn = useRef(0); switch (turn.current % 3) { case 1: return <b>one</b>; case 2: return <i>two</i>; } turn.current++; return <button>{value}</button>; }`,
    later: [{ value: 1 }, { value: 2 }],
  },
  'held markup in two places, in a row and out of a branch': {
    code: `import { useState } from 'react';
      let made = 0; const next = () => made++;
      export function App() { const [n, setN] = useState(0); const tip = <b>{next()}</b>; let icon = <i>{next()}</i>; if (n % 2) icon = <u>{next()}</u>; return <div>{tip}{tip}{icon}{icon}{[1, 2].map((k) => { const row = <s>{next()}</s>; return <p key={k}>{row}{row}</p>; })}<button onClick={() => setN(n + 1)}>{n}</button></div>; }`,
  },
  'a first value that is a function to be called': {
    code: `import { useState } from 'react';
      function useStored<T>(first: T | (() => T)) { const [value, setValue] = useState(first); return [value, setValue] as const; }
      function Shown({ first }: { first: number | (() => number) }) { const [n, setN] = useState(first); return <button onClick={() => setN(n + 1)}>{String(n)}</button>; }
      export function App() { const [kept] = useStored(() => 7); const [plain] = useStored(8); return <div>{String(kept)}{String(plain)}<Shown first={() => 5} /><Shown first={6} /></div>; }`,
  },
};
