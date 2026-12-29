import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as t from '@babel/types';
import { copy, substitute } from '../../src/form/rename.js';
import type { FormComponent, FormNode, FormStep, FormUnit } from '../../src/form/types.js';
import { walkCode, walkNode, walkUnit } from '../../src/form/walk.js';
import { asLatest } from '../../src/form/names.js';
import { readReactFile } from '../../src/readers/react/index.js';
import { writeReact } from '../../src/writers/react/index.js';
import { ONCE } from './once-samples.js';
import { NO_PAGE } from './page.js';
import { CALLED, firstDifference, load, PACKAGE, play, type Difference, type Run } from './side-by-side.js';

/**
 * Whether what was read is what was written. Every component of the benchmark is run twice, as its file says it and as its
 * form says it, pressed, typed into and left in the same way, and the page and the calls it makes are compared each time.
 */
interface Entry {
  id: string;
  file: string;
  export: string;
  props?: Record<string, unknown>;
  children?: string;
}
const BENCHMARK = join(PACKAGE, 'benchmark');
const { components } = JSON.parse(readFileSync(join(BENCHMARK, 'manifest.json'), 'utf8')) as { components: Entry[] };

async function compare(code: string, file: string, name: string, props: Record<string, unknown>, change?: (unit: FormUnit) => void, actions = 24, later: Record<string, unknown>[] = []): Promise<{ difference: Difference | null; pages: number }> {
  const { unit } = readReactFile({ file, code, files: new Map() });
  assert.deepEqual(unit.unread, []);
  const component = unit.components.find((c) => (c.exportedAs ?? c.name) === name)!;
  change?.(unit);
  const calls = Object.fromEntries(component.props.filter((p) => /^on[A-Z]/.test(p.name)).map((p) => [p.name, CALLED]));
  const alias = { '@': BENCHMARK };
  const written = await play((await load(code, file, null, alias))[name], { ...calls, ...props }, actions, undefined, later);
  const read = await play((await load(code, file, unit, alias))[name], { ...calls, ...props }, actions, undefined, later);
  assert.ok(!written.log[0]!.page.includes('\nerror '), `the component itself does not render: ${written.log[0]!.page}`);
  return { difference: firstDifference(written, read), pages: new Set(written.log.map((l) => l.page)).size };
}

for (const c of components) {
  test(`${c.id} does the same from its form as from its file`, { skip: NO_PAGE }, async () => {
    const file = join(BENCHMARK, c.file);
    const { difference } = await compare(readFileSync(file, 'utf8'), file, c.export, { ...c.props, ...(c.children === undefined ? {} : { children: c.children }) });
    assert.equal(difference, null);
  });
}

// what the benchmark has little of: refs that reach out of a component, rows that count, defaults under whole props, reducers
const SMALL: Record<string, string> = {
  'a handle its parent calls': `import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
    interface Api { add(): void; twice(): void }
    const Inner = forwardRef<Api, { from: number }>(function Inner({ from }, outer) {
      const [n, setN] = useState(from);
      useImperativeHandle(outer, () => { const add = () => setN((x) => x + 1); return { add, twice() { add(); add(); } }; }, []);
      return <p>{n}</p>;
    });
    export function App() { const api = useRef<Api>(null); return <div><Inner ref={api} from={3} /><button onClick={() => api.current!.add()}>one</button><button onClick={() => api.current?.twice()}>two</button></div>; }`,
  'a handle given to a prop, as an object and as a function': `import { useImperativeHandle, useRef, useState } from 'react';
    interface Api { add(): void }
    function Inner({ api }: { api: React.Ref<Api> }) { const [n, setN] = useState(0); useImperativeHandle(api, () => ({ add: () => setN(n + 1) }), [n]); return <p>{n}</p>; }
    export function App() {
      const a = useRef<Api>(null); const b = useRef<Api | null>(null); const [on, setOn] = useState(true); const [had, setHad] = useState('');
      return <div>{on && <Inner api={a} />}{on && <Inner api={(x) => { b.current = x; }} />}<button onClick={() => { a.current?.add(); b.current?.add(); }}>add</button><button onClick={() => { setOn(!on); }}>show</button><button onClick={() => setHad(String([a.current !== null, b.current !== null]))}>{had}look</button></div>;
    }`,
  'an element its parent and the component both use': `import { forwardRef, useRef, useState } from 'react';
    const Field = forwardRef<HTMLInputElement, { label: string }>(function Field({ label }, ref) {
      const own = useRef<HTMLInputElement | null>(null);
      return <label>{label}<input ref={(node) => { own.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node; }} /><button onClick={() => own.current?.focus()}>inside</button></label>;
    });
    export function App() { const f = useRef<HTMLInputElement>(null); const [seen, setSeen] = useState(''); return <div><Field ref={f} label="Name" /><button onClick={() => { f.current!.focus(); setSeen(f.current!.tagName + f.current!.value); }}>{seen}outside</button></div>; }`,
  'rows of several lists numbered in one go': `import { useState } from 'react';
    const ALL = [{ name: 'a', rows: ['x', 'y', 'xx'] }, { name: '', rows: [] }, { name: 'c', rows: ['yx', 'z'] }];
    export function App() {
      const [text, setText] = useState('');
      const [first, setFirst] = useState(2);
      const groups = ALL.map((g) => ({ ...g, rows: g.rows.filter((r) => r.includes(text)) }));
      let n = first - 1;
      return <div><button onClick={() => setText(text ? '' : 'x')}>filter</button><button onClick={() => setFirst(first + 3)}>more</button>
        <ul>{groups.map((g) => <li key={g.name}>{g.name && <b data-n={++n}>{g.name}</b>}{g.rows.map((r) => { n += 1; const i = n; const long = r.length > 1; if (long) return <u key={r} data-n={i} title={String(n++)}>{r}</u>; return <i key={r} data-n={i}>{r}</i>; })}</li>)}</ul>
        <p data-n={n}>{groups.length}</p></div>;
    }`,
  'words that count only when they are no spaces': `import { useState } from 'react';
    export function App() {
      const [text, setText] = useState('one two  three');
      let k = 0;
      return <div><button onClick={() => setText(text + ' more')}>add</button><p>{text.split(/(\\s+)/).map((w, i) => { if (!w || /^\\s+$/.test(w)) return w; return <span key={i} style={{ order: k++ }}>{w}</span>; })}</p></div>;
    }`,
  'defaults under all the props, with one left undefined': `import { useState } from 'react';
    const DEFAULTS = { size: 2, label: 'none' };
    function Box(props: { size?: number; label?: string }) { const p = { ...DEFAULTS, ...props }; return <p title={p.label} hidden={props.size === 0}>{String(p.size)}{Object.keys(p).sort().join()}</p>; }
    export function App() { const [n, setN] = useState(0); return <div><Box /><Box size={n} /><Box {...(n > 1 ? { label: 'given' } : {})} /><button onClick={() => setN(n + 1)}>up</button></div>; }`,
  'a reducer, a provider above it all, and a function declared below the return': `import { createContext, useContext, useReducer } from 'react';
    const Size = createContext(1);
    const Shown = () => <b>{useContext(Size)}</b>;
    export function App() { const [n, move] = useReducer((s: number, by: number) => s + by, 3, (x) => x * 2); return <Size.Provider value={n}><Shown /><button onClick={up}>up</button><button onClick={() => { move(-2); move(-2); }}>down</button></Size.Provider>; function up() { move(5); } }`,
};
for (const [what, code] of Object.entries(SMALL)) {
  test(`${what}: the same from its form as from its file`, { skip: NO_PAGE }, async () => {
    const { difference, pages } = await compare(code, 'small.tsx', 'App', {});
    assert.equal(difference, null);
    assert.ok(pages > 2, `the actions have to change the page, and it was seen in only ${pages} states`);
  });
}

/**
 * A form with every constant of a group, and every step that holds markup or a test, back in the places that read it. That is
 * how code that must be worked out once was read before, and a run that does not see it as wrong would prove nothing.
 */
function putBack(unit: FormUnit): void {
  for (const c of [...unit.components, ...unit.hooks]) {
    for (const s of c.steps) if (s.kind === 'cell' && s.lazy) Object.assign(s, { lazy: false, init: t.isConditionalExpression(s.init) ? s.init.alternate : s.init });
    if (!('view' in c)) continue;
    for (const s of [...c.steps]) {
      if (s.kind !== 'derived') continue;
      c.steps = c.steps.filter((x) => x !== s);
      for (const x of c.steps) if ('given' in x && x.given) x.given = substitute(x.given, s.name, s.value);
      substitute(c.view, s.name, s.value);
    }
    walkNode(c.view, {
      node(n) {
        if ((n.kind !== 'group' && n.kind !== 'each') || !n.locals) return;
        for (const d of n.locals.splice(0)) for (const child of n.children) substitute(child, (d.declarations[0]!.id as t.Identifier).name, d.declarations[0]!.init!);
        if (n.kind === 'group') delete n.locals;
      },
    });
  }
}

for (const [what, { code, later }] of Object.entries(ONCE)) {
  test(`${what}: worked out once, where the source does it`, { skip: NO_PAGE }, async () => {
    const { difference, pages } = await compare(code, 'once.tsx', 'App', {}, undefined, 6, later);
    assert.equal(difference, null);
    assert.ok(pages > 2, `the page was seen in only ${pages} states`);
    const { code: written, refused } = await writeReact(readReactFile({ file: 'once.tsx', code, files: new Map() }).unit);
    assert.deepEqual(refused, []);
    const props = code.includes('onSeen') ? { onSeen: CALLED } : {};
    const run = async (text: string): Promise<Run> => play((await load(text, 'once.tsx', null)).App, props, 6, undefined, later);
    assert.equal(firstDifference(await run(code), await run(written!)), null, written!);
    assert.notEqual((await compare(code, 'once.tsx', 'App', {}, putBack, 6, later)).difference, null, 'the comparison does not see code that is worked out in the wrong place');
  });
}

// the check has to see a wrong form: each of these is one small mistake a reader could make
const COUNTER = `import { useEffect, useRef, useState } from 'react';
export function Counter({ label, step = 2, onCount }: { label: string; step?: number; onCount?: (n: number) => void }) {
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const seen = useRef(0);
  const double = count * 2;
  useEffect(() => { seen.current += 1; onCount?.(count); }, [count, onCount]);
  const add = () => { setCount((c) => c + step); setCount((c) => c + step); };
  if (count > 12) return <p>enough</p>;
  return (
    <div>
      <button aria-label={label} onClick={add}>{double}</button>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>more</button>
      {open && <ul>{[1, 2].map((n) => <li key={n}>{n * count}</li>)}</ul>}
      {count}
    </div>
  );
}`;
const only = (unit: FormUnit): FormComponent => unit.components[0]!;
const elements = (unit: FormUnit, tag: string): Extract<FormNode, { kind: 'element' }>[] => {
  const found: Extract<FormNode, { kind: 'element' }>[] = [];
  walkUnit(unit, { node: (n) => void (n.kind === 'element' && n.tag === tag && found.push(n)) });
  return found;
};
const step = <K extends FormStep['kind']>(unit: FormUnit, kind: K): Extract<FormStep, { kind: K }> => only(unit).steps.find((s): s is Extract<FormStep, { kind: K }> => s.kind === kind)!;

const FAULTS: Record<string, (unit: FormUnit) => void> = {
  'a write that reads the value of the render and not the latest': (unit) => {
    const add = step(unit, 'function');
    add.node = walkCode(add.node, { enter: (n, place) => void (asLatest(n) && place.replace(t.identifier(asLatest(n)!))) });
  },
  'a lost default': (unit) => void (only(unit).props.find((p) => p.name === 'step')!.fallback = null),
  'a wrong first value': (unit) => void (step(unit, 'cell').init = t.numericLiteral(1)),
  'a lost effect': (unit) => void (only(unit).steps = only(unit).steps.filter((s) => s.kind !== 'effect')),
  'an effect that runs once': (unit) => void (step(unit, 'effect').deps = 'mount'),
  'a lost attribute': (unit) => void (elements(unit, 'button')[0]!.attrs = []),
  'a lost event': (unit) => void (elements(unit, 'button')[1]!.events = []),
  'two children the wrong way round': (unit) => void elements(unit, 'div')[0]!.children.reverse(),
  'an early return that is not taken': (unit) => {
    const { view } = only(unit);
    if (view.kind === 'when') only(unit).view = copy(view.branches[1]!.children[0]!);
  },
};

test('the comparison finds no difference in a component read right', { skip: NO_PAGE }, async () => {
  const { difference, pages } = await compare(COUNTER, 'counter.tsx', 'Counter', { label: 'Add' });
  assert.equal(difference, null);
  assert.ok(pages > 8, `the actions have to change the page, and it was seen in only ${pages} states`);
});

for (const [fault, make] of Object.entries(FAULTS)) {
  test(`the comparison sees ${fault}`, { skip: NO_PAGE }, async () => {
    const { difference } = await compare(COUNTER, 'counter.tsx', 'Counter', { label: 'Add' }, make);
    assert.notEqual(difference, null);
  });
}
