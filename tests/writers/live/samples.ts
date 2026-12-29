import type { FormUnit } from '../../../src/form/types.js';

/**
 * Handlers, effects and timers that read after they wrote, each in the way that is hard for React. Vue runs the sample as it
 * is; React runs what was written for it. Every sample is also written the way that looks right and is not, and the comparison
 * must see that: otherwise the sample would prove nothing.
 */
interface Part {
  body: string;
  view: string;
  fault?: (code: string) => string;
  /** the props it takes beside `log`, as they are typed */
  props?: string;
  given?: Record<string, unknown>;
  /** what its parent gives it after the first round of actions, one after the other */
  later?: Record<string, unknown>[];
  /** how many of it stand on the page */
  copies?: number;
  /** what cannot be said in a React component: the form after it was read */
  change?: (unit: FormUnit) => void;
}

/** A value of setup code: worked out once for each component. */
const once = (unit: FormUnit): void => unit.components[0]!.steps.forEach((s) => s.kind === 'derived' && (s.deps = 'mount'));

/** A computed value: it follows what it reads, and nobody lists that for it. */
const computed = (unit: FormUnit): void => unit.components[0]!.steps.forEach((s) => s.kind === 'derived' && ((s.memo = true), delete s.deps));

const PARTS: Record<string, Part> = {
  'a read after a write in the same handler': {
    body: `const [count, setCount] = useState(0);
      const up = () => { setCount(count + 1); log?.(count); };`,
    view: `<button onClick={up}>{count}</button>`,
  },
  'two writes, each from the value before': {
    body: `const [count, setCount] = useState(0);
      const up = () => { setCount(count + 1); setCount(count + 1); if (count > 3) setCount(count - 3); };`,
    view: `<button onClick={up}>{count}</button>`,
  },
  'a write that may not happen, in a loop': {
    body: `const [items, setItems] = useState<number[]>([]);
      const add = (n: number) => { for (let i = 0; i < n; i++) if (i % 2 === 0) setItems([...items, items.length]); log?.(items.length, items.join()); };`,
    view: `<><button onClick={() => add(3)}>{items.join()}</button><button onClick={() => add(0)}>none</button></>`,
  },
  'a callback that runs at once': {
    body: `const [sum, setSum] = useState(0);
      const add = () => { [1, 2, 3].forEach((n) => { setSum(sum + n); }); log?.(sum); };`,
    view: `<button onClick={add}>{sum}</button>`,
  },
  'a function that reads what its caller wrote': {
    body: `const [count, setCount] = useState(0);
      const [said, setSaid] = useState('');
      const tell = () => { setSaid('now ' + count); };
      const up = () => { setCount(count + 1); tell(); };`,
    view: `<><button onClick={up}>{count}</button><button onClick={tell}>{said}</button></>`,
  },
  'a function that writes what its caller reads': {
    body: `const [count, setCount] = useState(0);
      const up = () => { setCount(count + 1); };
      const twice = () => { up(); up(); log?.(count); };`,
    view: `<button onClick={twice}>{count}</button>`,
  },
  'a derived value after a write, short and long': {
    body: `const [count, setCount] = useState(1);
      const [rows, setRows] = useState([1, 2, 3, 4, 5, 6]);
      const twice = count * 2;
      const shown = useMemo(() => rows.filter((r) => r % 2 === 0 && r > count).map((r) => r * 10), [rows, count]);
      const go = () => { setCount(count + 1); setRows([...rows, rows.length + 1]); log?.(twice, shown.join()); };`,
    view: `<button onClick={go}>{twice} {shown.join()}</button>`,
  },
  'reads after an await': {
    body: `const [count, setCount] = useState(0);
      const [busy, setBusy] = useState(false);
      const save = async () => {
        setBusy(true);
        const before = count;
        await new Promise((done) => setTimeout(done, 200));
        setBusy(false);
        setCount(count + 1);
        log?.(before, count, busy);
      };`,
    view: `<><button onClick={save}>{count} {busy ? 'busy' : 'idle'}</button><button onClick={() => setCount(count + 10)}>ten</button></>`,
  },
  'a timer that outlives its render': {
    body: `const [count, setCount] = useState(0);
      const timer = useRef<ReturnType<typeof setInterval> | null>(null);
      useEffect(() => { timer.current = setInterval(() => { setCount(count + 1); if (count % 3 === 0) log?.(count); }, 150); return () => clearInterval(timer.current!); }, []);`,
    view: `<button onClick={() => { clearInterval(timer.current!); }}>{count}</button>`,
  },
  'a listener put on and taken off by the same function': {
    body: `const [count, setCount] = useState(0);
      const [on, setOn] = useState(false);
      const hear = () => { setCount(count + 1); log?.('heard', count); };
      const flip = () => { if (on) window.removeEventListener('keydown', hear); else window.addEventListener('keydown', hear); setOn(!on); };`,
    view: `<><button onClick={flip}>{on ? 'on' : 'off'} {count}</button><button onClick={() => setCount(0)}>zero</button></>`,
  },
  'an effect that changes what the next one reads': {
    body: `const [size, setSize] = useState(0);
      const [half, setHalf] = useState(-1);
      useLayoutEffect(() => { setSize(8); }, []);
      useLayoutEffect(() => { setHalf(size / 2); log?.('half of', size); }, []);`,
    view: `<button onClick={() => setSize(size + 2)}>{size} {half}</button>`,
  },
  'an effect that follows one thing only while another holds': {
    body: `const [open, setOpen] = useState(false);
      const [name, setName] = useState('a');
      const [n, setN] = useState(0);
      useLayoutEffect(() => { log?.('n', n); if (open) log?.('name', name); });
      useLayoutEffect(() => { if (!open) return; log?.('shown', name); });`,
    view: `<><button onClick={() => setOpen(!open)}>{open ? 'open' : 'shut'}</button><button onClick={() => setName(name + 'b')}>{name}</button><button onClick={() => setN(n + 1)}>{n}</button></>`,
  },
  'an effect that undoes what it did with the values it had': {
    body: `const [open, setOpen] = useState(false);
      const [name, setName] = useState('a');
      const [n, setN] = useState(0);
      useLayoutEffect(() => { if (!open) return; const mine = name; log?.('shown', mine); return () => { log?.('hidden', mine); log?.(name, n); }; });`,
    view: `<><button onClick={() => setOpen(!open)}>{open ? 'open' : 'shut'}</button><button onClick={() => setName(name + 'b')}>{name}</button><button onClick={() => setN(n + 1)}>{n}</button></>`,
  },
  'an update that is not pure, late': {
    body: `const [rows, setRows] = useState<{ id: number; t: string }[]>([]);
      const next = useRef(1);
      const add = () => { setTimeout(() => { setRows([...rows, { id: next.current++, t: 'r' + rows.length }]); }, 50); };`,
    view: `<><button onClick={() => { add(); add(); }}>add</button>{rows.map((r) => <i key={r.id}>{r.id}{r.t}</i>)}</>`,
  },
  'moves that come faster than renders': {
    body: `const [at, setAt] = useState(0);
      const [all, setAll] = useState('');
      const move = () => { setAt(at + 1); setAll(all + at); };`,
    view: `<div role="slider" tabIndex={0} onPointerMove={move} onPointerOver={move} onMouseOver={move}>{at} {all}</div>`,
  },
  'code that waits for the page': {
    body: `const [open, setOpen] = useState(false);
      const box = useRef<HTMLDivElement>(null);
      const show = () => { setOpen(!open); $afterView(() => { log?.(open, box.current ? box.current.textContent : 'nothing'); }); };`,
    view: `<><button onClick={show}>show</button>{open && <div ref={box}>here</div>}</>`,
    fault: (code) => code.replace('afterView(() =>', '((run: () => void) => run())(() =>'),
  },
  'try, catch and finally': {
    body: `const [count, setCount] = useState(0);
      const go = (bad: boolean) => { try { setCount(count + 1); if (bad) throw new Error('x'); log?.('fine', count); } catch { log?.('caught', count); } finally { log?.('end', count); } };`,
    view: `<><button onClick={() => go(false)}>{count}</button><button onClick={() => go(true)}>bad</button></>`,
  },
  'a switch and an early return': {
    body: `const [step, setStep] = useState(0);
      const go = () => { switch (step) { case 0: setStep(1); break; case 1: setStep(2); return; default: setStep(0); } log?.(step); };`,
    view: `<button onClick={go}>{step}</button>`,
  },
  // what is called is in another file, so the writer sees only that it was given something
  'a write in a function that other code calls at once': {
    props: 'times: (n: number, run: () => void) => void',
    given: { times: (n: number, run: () => void) => { for (let i = 0; i < n; i++) run(); } },
    body: `const [count, setCount] = useState(0);
      const up = () => { times(3, () => { setCount(count + 1); }); log?.(count); };`,
    view: `<button onClick={up}>{count}</button>`,
  },
  'a write in a function picked from a table': {
    body: `const [at, setAt] = useState(3);
      const moves: Record<string, () => void> = { ArrowUp: () => { setAt(at + 1); }, ArrowDown: () => { setAt(at - 1); } };
      const move = (key: string) => { const go = moves[key]; if (!go) return; go(); log?.(key, at); };`,
    view: `<><button onKeyDown={(e) => move(e.key)}>{at}</button><button onClick={() => move('ArrowUp')}>up</button></>`,
  },
  'a write in a function handed out before': {
    props: 'keep: (run: () => void) => void; again: () => void',
    given: (() => {
      let kept = (): void => {};
      return { keep: (run: () => void) => void (kept = run), again: () => kept() };
    })(),
    body: `const [count, setCount] = useState(0);
      const up = () => { setCount(count + 1); };
      useLayoutEffect(() => { keep(up); }, []);
      const go = () => { again(); again(); log?.(count); };`,
    view: `<button onClick={go}>{count}</button>`,
  },
  'a yes or no whose name starts like a handler': {
    props: 'onSale?: boolean; price: number',
    given: { onSale: false, price: 10 },
    later: [{ onSale: true }, { price: 30 }],
    change: computed,
    body: `const shown = useMemo(() => [price, 1].map((p) => (onSale ? p / 2 : p)), [price, onSale]);
      useLayoutEffect(() => { document.title = onSale ? 'Sale' : 'Shop'; log?.(document.title); });`,
    view: `<button>{shown.join()}</button>`,
    fault: (code) => code.replaceAll(', onSale]', ']').replaceAll('[onSale]', '[]'),
  },
  'a function its parent changes, in a value and in an effect': {
    props: 'keep: (n: number) => boolean; from: number',
    given: { keep: () => true, from: 0 },
    later: [{ keep: (n: number) => n % 2 === 0 }, { from: 1 }],
    change: computed,
    body: `const shown = useMemo(() => [1, 2, 3, 4].filter((n) => n > from && keep(n)), [from, keep]);`,
    view: `<button>{shown.join()}</button>`,
    fault: (code) => code.replace(', keep]', ']'),
  },
  'an object replaced by one with the same name in it': {
    body: `const [user, setUser] = useState({ name: 'a', age: 1 });
      useLayoutEffect(() => { log?.(user.name); });`,
    view: `<><button onClick={() => { setUser({ ...user, age: user.age + 1 }); }}>older {user.age}</button><button onClick={() => { setUser({ ...user, name: user.name + 'b' }); }}>{user.name}</button></>`,
    fault: (code) => code.replace(', user]', ', user.name]'),
  },
  'a list that every instance fills for itself': {
    props: 'remember: (list: string[], what: string) => void',
    given: { remember: (list: string[], what: string) => void list.push(what) },
    copies: 2,
    change: once,
    body: `const [text, setText] = useState('a');
      const entries: string[] = [];
      const add = () => { remember(entries, text); setText(text + entries.length); log?.(entries.length); };`,
    view: `<button onClick={add}>{text}</button>`,
    fault: (code) => code.replace(/^\s*const \[entries\] = .*$/m, '').replace('export function Sample', 'const entries: string[] = [];\nexport function Sample'),
  },
};

const component = (body: string, view: string, props: string): string => {
  const names = props.split(';').flatMap((p) => /^\s*(\w+)\??:/.exec(p)?.[1] ?? []);
  return `import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
export function Sample({ ${['log', ...names].join(', ')} }: { log?: (...a: unknown[]) => void; ${props} }) {
  ${body}
  return <section>${view}</section>;
}`;
};

export type Sample = Omit<Part, 'body' | 'view' | 'props'> & { code: string };

export const SAMPLES: Record<string, Sample> = Object.fromEntries(Object.entries(PARTS).map(([name, { body, view, props = '', ...rest }]) => [name, { ...rest, code: component(body, view, props) }]));
