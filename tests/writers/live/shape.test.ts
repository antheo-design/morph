import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import type { FormNode, FormUnit } from '../../../src/form/types.js';
import { writeReact, type WrittenReact } from '../../../src/writers/react/index.js';
import { live } from './runs.js';

type Element = Extract<FormNode, { kind: 'element' }>;

/** A live component with this body, as it is written for React. */
async function wrote(body: string, view: string, change?: (unit: FormUnit) => void, props = '{ onPick }: { onPick?: (...a: unknown[]) => void }'): Promise<WrittenReact> {
  return writeReact(live(component(body, view, props), change));
}
const component = (body: string, view: string, props: string): string => `import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
export function Sample(${props}) {
  ${body}
  return ${view};
}`;

/** The code without its imports, indents and line ends, so a test says what is written and not how it is broken into lines. */
const flat = (written: WrittenReact): string => (written.code ?? '').replace(/^import .*$/gm, '').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/,? \)/g, ')');

function has(written: WrittenReact, ...parts: string[]): void {
  assert.deepEqual(written.refused, []);
  for (const part of parts) assert.ok(flat(written).includes(part.replace(/\s+/g, ' ')), `not written: ${part}\n${written.code}`);
}
function hasNot(written: WrittenReact, ...parts: string[]): void {
  for (const part of parts) assert.ok(!flat(written).includes(part), `should not be written: ${part}\n${written.code}`);
}
const notes = (written: WrittenReact): string[] => written.notes.map((n) => `${n.code} ${n.at.line}`);
const root = (unit: FormUnit): Element => unit.components[0]!.view as Element;

const COUNT = 'const [count, setCount] = useState(0);';

// The simplest form that is exact

test('a write that nothing of its own go comes before stays a plain one', async () => {
  const w = await wrote(COUNT, `<button onClick={() => setCount(count + 1)}>{count}</button>`);
  has(w, 'onClick={() => setCount(count + 1)}');
  hasNot(w, 'prev', 'useRef');
});

test('a second write from the value before it is an updater', async () => {
  const w = await wrote(`${COUNT} const up = () => { setCount(count + 1); setCount(count * 2); };`, `<button onClick={up}>{count}</button>`);
  has(w, 'setCount(count + 1); setCount((prev) => prev * 2);');
});

test('a read after the write takes the new value from a constant', async () => {
  const w = await wrote(`${COUNT} const up = () => { setCount(count + 1); onPick?.(count); };`, `<button onClick={up}>{count}</button>`);
  has(w, 'const nextCount = count + 1; setCount(nextCount); onPick?.(nextCount);');
});

test('a new value that is a literal or a parameter needs no constant', async () => {
  const w = await wrote(
    `const [open, setOpen] = useState(false); const [name, setName] = useState('');
     const show = () => { setOpen(true); onPick?.(open); };
     const type = (text: string) => { setName(text); onPick?.(name); };`,
    `<p><button onClick={show}>{String(open)}</button><input value={name} onChange={(e) => type(e.target.value)} /></p>`,
  );
  has(w, 'setOpen(true); onPick?.(true);', 'setName(text); onPick?.(text);');
  hasNot(w, 'next');
});

test('a write on one way only is carried by a variable', async () => {
  const w = await wrote(`${COUNT} const up = (more: boolean) => { if (more) setCount(count + 1); onPick?.(count); };`, `<button onClick={(e) => up(e.shiftKey)}>{count}</button>`);
  has(w, 'let nextCount = count;', 'nextCount = count + 1; setCount(nextCount);', 'onPick?.(nextCount);');
});

test('a cell read once time has passed gets a ref that is written with it', async () => {
  const w = await wrote(`${COUNT} const later = () => { setTimeout(() => onPick?.('at last', count), 10); };`, `<button onClick={() => { setCount(count + 1); later(); }}>{count}</button>`);
  has(w, 'const countRef = useRef(count);', 'const changeCount = (next: typeof count) => { countRef.current = next; setCount(next); };', "'at last', countRef.current");
  has(w, 'changeCount(count + 1);');
  hasNot(w, 'onClick={() => { setCount(');
});

test('a prop read once time has passed gets a ref that every render brings up to date', async () => {
  const w = await wrote('', `<button onClick={() => { setTimeout(() => onPick?.(1), 10); }}>go</button>`);
  has(w, 'const onPickRef = useRef(onPick);', 'useLayoutEffect(() => { onPickRef.current = onPick; });', 'onPickRef.current?.(1)');
});

test('a derived value after a write is worked out again: written out when short, by a function when long', async () => {
  const short = await wrote(`${COUNT} const twice = count * 2; const up = () => { setCount(count + 1); onPick?.(twice); };`, `<button onClick={up}>{twice}</button>`);
  has(short, 'onPick?.(nextCount * 2);');
  const long = await wrote(
    `const [rows, setRows] = useState([3, 1, 2]);
     const shown = useMemo(() => rows.filter((r) => r > 1).map((r) => r * 10).sort((a, b) => a - b), [rows]);
     const add = () => { setRows([...rows, 9]); onPick?.(shown); };`,
    `<button onClick={add}>{shown.join()}</button>`,
  );
  has(long, 'const shownOf = (nextRows: typeof rows) =>', 'const shown = useMemo(() => shownOf(rows), [rows]);', 'onPick?.(shownOf(nextRows));');
});

// Lists

test('an effect lists a member it reads where only the inside of the object changes, and the object where it is replaced', async () => {
  const user = (write: string): Promise<WrittenReact> =>
    wrote(
      `const [user, setUser] = useState({ name: 'a', age: 1 }); const [seen, setSeen] = useState(0);
       useLayoutEffect(() => { document.title = user.name; });`,
      `<button onClick={() => { ${write}; setSeen(seen + 1); }}>{user.name} {seen}</button>`,
    );
  // `user.age++` reaches React as a copy of the latest object: Vue's effect did not read the age
  const inside = await user('setUser((now) => ({ ...now, age: now.age + 1 }))');
  has(inside, 'document.title = user.name; }, [user.name]);');
  // `user = { ...user, age }` is another object, and Vue runs the effect for that
  const replaced = await user('setUser({ ...user, age: user.age + 1 })');
  has(replaced, 'document.title = user.name; }, [user]);');
  assert.deepEqual([...notes(inside), ...notes(replaced)], []);
});

test('an effect on an object that is replaced and changed inside follows one of the two, and that is said', async () => {
  const w = await wrote(
    `const [user, setUser] = useState({ name: 'a', age: 1 }); useLayoutEffect(() => { document.title = user.name; });`,
    `<p><button onClick={() => setUser((now) => ({ ...now, age: now.age + 1 }))}>{user.name}</button><button onClick={() => setUser({ name: 'b', age: 1 })}>new</button></p>`,
  );
  assert.deepEqual(notes(w), ['react-effect-member 3']);
});

test('a value follows every prop it reads, whatever it is called, and a function it calls', async () => {
  const w = await wrote(
    `const shown = useMemo(() => items.filter((i) => keep(i)).map((i) => (onSale ? i / 2 : i)), [items, keep, onSale]);
     useLayoutEffect(() => { document.title = onSale ? 'Sale' : 'Shop'; });`,
    `<p>{shown.join()}</p>`,
    (u) => u.components[0]!.steps.forEach((s) => s.kind === 'derived' && delete s.deps),
    '{ items, onSale, keep }: { items: number[]; onSale?: boolean; keep: (n: number) => boolean }',
  );
  has(w, '[items, keep, onSale]', "document.title = onSale ? 'Sale' : 'Shop'; }, [onSale]);");
});

test('a call nothing is known of may have written every cell it can reach', async () => {
  const props = '{ guard, onPick }: { guard: (run: () => void) => void; onPick?: (n: number) => void }';
  const up = (code: string): Promise<WrittenReact> => wrote(`${COUNT} const up = () => { ${code} };`, `<button onClick={up}>{count}</button>`, undefined, props);
  has(await up('guard(() => { setCount(count + 1); }); onPick?.(count);'), 'onPick?.(countRef.current);');
  has(await up('const add = { one: () => { setCount(count + 1); } }; add.one.call(null); onPick?.(count);'), 'onPick?.(countRef.current);');
  // a call that is known to run nothing of the component changes nothing
  hasNot(await up('console.log(1); [1].includes(count); onPick?.(count); setCount(1);'), 'countRef');
});

test('a signal of Angular is followed as a whole', async () => {
  const w = await wrote(
    `const [user, setUser] = useState({ name: 'a', age: 1 }); useLayoutEffect(() => { document.title = user.name; });`,
    `<button onClick={() => setUser({ ...user, age: user.age + 1 })}>{user.name}</button>`,
    (u) => void (u.source = 'angular'),
  );
  has(w, 'document.title = user.name; }, [user]);');
});

test('what is read only under a condition is listed only under it, and a guard is no condition', async () => {
  const w = await wrote(
    `const [open, setOpen] = useState(false); const [name, setName] = useState('a'); const [n, setN] = useState(0);
     useLayoutEffect(() => { onPick?.(n); if (open) onPick?.(name); });
     useEffect(() => { if (!open) return; onPick?.(name); });`,
    `<button onClick={() => { setOpen(!open); setName(name + 'b'); setN(n + 1); }}>{name}</button>`,
  );
  has(w, '[n, open, open ? name : undefined]', '[open, name]');
  assert.deepEqual(notes(w), []);
});

test('an effect that calls a function follows what the function reads, and no handler', async () => {
  const w = await wrote(
    `${COUNT} const tell = () => { onPick?.(count); }; useEffect(() => { tell(); });`,
    `<button onClick={() => setCount(count + 1)}>{count}</button>`,
  );
  has(w, 'useEffect(() => { tell(); }, [count]);');
});

test('what is read after an await is not followed', async () => {
  const w = await wrote(
    `${COUNT} const [other, setOther] = useState(0);
     useEffect(() => { const go = async () => { await onPick?.(count); onPick?.(other); }; void go(); });
     useEffect(() => { start(); async function start() { onPick?.(count, other); } });`,
    `<button onClick={() => { setCount(count + 1); setOther(other + 1); }}>{count}</button>`,
  );
  has(w, 'void go(); }, [count]);', 'otherRef.current', '}, [count, other]);');
});

test('an effect that changes what it follows is not run by its own change, and that is said', async () => {
  const w = await wrote(`${COUNT} const [step, setStep] = useState(1); useEffect(() => { setCount(count + step); });`, `<button onClick={() => { setStep(step + 1); setCount(0); }}>{count}</button>`);
  has(w, '}, [step]);');
  assert.deepEqual(notes(w), ['react-effect-own-write 3']);
});

test('a derived value has the list of what it reads, or none when it is cheap', async () => {
  const change = (unit: FormUnit): void => unit.components[0]!.steps.forEach((s) => s.kind === 'derived' && ((s.memo = true), delete s.deps));
  const w = await wrote(
    `const [rows, setRows] = useState([1]); const many = rows.map((r) => r * 2); const none = rows.length === 0;`,
    `<button onClick={() => setRows([...rows, 1])}>{many.join()}{none && 'none'}</button>`,
    change,
  );
  has(w, 'useMemo(() => rows.map((r) => r * 2), [rows])', 'const none = rows.length === 0;');
});

// Events, fields, what falls through

const event = (name: string, code: string, first: ('stop' | 'prevent' | 'self' | 'once')[] = [], capture = false, passive = false): Element['events'][number] => {
  const made = live(component(`${COUNT} const [name, setName] = useState('');`, `<b onClick={${code}} />`, '{ onPick }: { onPick?: (...a: unknown[]) => void }'));
  return { ...root(made).events[0]!, name, first, capture, passive };
};

test('modifiers are written into the handler in their order', async () => {
  const w = await wrote(COUNT, `<form><button onClick={() => setCount(count + 1)}>{count}</button></form>`, (u) => void root(u).events.push(event('submit', '() => onPick?.(1)', ['prevent', 'stop'])));
  has(w, 'onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); onPick?.(1); }}');
  const self = await wrote('', `<div>x</div>`, (u) => void root(u).events.push(event('click', '(e) => onPick?.(e.type)', ['self'])));
  has(self, 'onClick={(e) => { if (e.target !== e.currentTarget) return; onPick?.(e.type); }}');
});

test('a handler that runs once is remembered in a ref', async () => {
  const w = await wrote('', `<div>x</div>`, (u) => void root(u).events.push(event('click', '() => onPick?.(1)', ['once'])));
  has(w, 'const done = useRef(false);', 'if (done.current) return; done.current = true; onPick?.(1);');
});

test('two handlers of one event become one, and a return leaves only its own', async () => {
  const w = await wrote('', `<div>x</div>`, (u) => void root(u).events.push(event('keydown', '(e) => { if (e.key !== "Enter") return; onPick?.("enter"); }'), event('keydown', '(e) => { onPick?.(e.key); }')));
  has(w, `onKeyDown={(event) => { if (event.key === 'Enter') { onPick?.('enter'); } onPick?.(event.key); }}`);
});

test('focus does not come from what is inside, and an event React has no prop for is heard on the element', async () => {
  const w = await wrote('', `<div><input /></div>`, (u) => void root(u).events.push(event('focus', '() => onPick?.(1)'), event('sheet-open', '(e) => onPick?.(e.type)')));
  has(w, 'onFocus={(event) => { if (event.target !== event.currentTarget) return; onPick?.(1); }}', "ref={listen('sheet-open', (e) => onPick?.(e.type))}", 'function listen(');
});

test('a wheel handler that holds the page is put on the element, since React hears it too late', async () => {
  const w = await wrote('', `<div>x</div>`, (u) => void root(u).events.push(event('wheel', '(e) => { e.preventDefault(); onPick?.(1); }')));
  has(w, "listen('wheel', (e) => { e.preventDefault(); onPick?.(1); }, { passive: false })");
  hasNot(w, 'onWheel');
});

test('a field whose handler stores what was typed is held at its state, any other one keeps its text', async () => {
  const input = (handler: string) => (u: FormUnit): void => {
    const [field] = root(u).children as Element[];
    field!.events.push(event('input', handler));
  };
  const both = await wrote(`const [name, setName] = useState('');`, `<p><input value={name} /></p>`, input('(e) => $write(name, e.target.value)'));
  has(both, '<input value={name} onChange={(e) => setName(e.target.value)} />');
  const upper = await wrote(`const [name, setName] = useState('');`, `<p><input value={name} /></p>`, input('(e) => { if (e.target.value) $write(name, e.target.value); }'));
  has(upper, 'ref={showing(name)}', 'defaultValue={name}');
  assert.deepEqual(notes(both), []);
});

test('what a caller gives beyond the props lands on the root, joined with what is there', async () => {
  const w = await wrote('', `<div className="card" onClick={() => onPick?.(1)}>x</div>`, (u) => void (u.components[0]!.fallthrough = true));
  has(w, "className={['card', className].filter(Boolean).join(' ')}", 'onPick?.(1); onClick?.(event);', '{...rest}', 'ComponentPropsWithoutRef<');
});

test('a function with the name of a prop the caller gives keeps its name, and the prop gets another', async () => {
  const w = await wrote('const onSubmit = () => { onPick?.(1); };', `<form onSubmit={onSubmit}>x</form>`, (u) => void (u.components[0]!.fallthrough = true));
  has(w, 'onSubmit: onSubmitProp', 'const onSubmit = () => {', 'onSubmit(); onSubmitProp?.(event);');
});

test('an import with the name of a prop the caller gives gets another name', async () => {
  const code = `import { onClick } from './api'; export function Sample() { return <a onClick={() => onClick(1)}>x</a>; }`;
  const w = await writeReact(live(code, (u) => void (u.components[0]!.fallthrough = true)));
  assert.deepEqual(w.refused, []);
  assert.match(w.code!, /import \{ onClick as onClick2 \} from '\.\/api'/);
  assert.match(flat(w), /onClick2\(1\); onClick\?\.\(event\);/);
  const exported = `const onClick = (n: number) => n; export { onClick }; export function Sample() { return <a onClick={() => onClick(1)}>x</a>; }`;
  const no = await writeReact(live(exported, (u) => void (u.components[0]!.fallthrough = true)));
  assert.equal(no.code, null);
  assert.deepEqual(no.refused.map((r) => r.code), ['react-name-taken']);
});

test('an object of attributes gets the names React has, wherever it is written', async () => {
  const w = await wrote(
    `const [on, setOn] = useState(false); const more = { class: ['tab', { on }], onKeydown: () => setOn(!on), tabindex: 0 };`,
    `<p><b {...more}>a</b><i {...{ class: 'x' }}>b</i></p>`,
  );
  has(w, "className: classes('tab', { on })", 'onKeyDown: () => setOn(!on)', 'tabIndex: 0', "{...{ className: 'x' }}");
});

test('objects of attributes in a list are written anew, and what comes from elsewhere is looked at when it is given', async () => {
  const w = await wrote(
    `const [on, setOn] = useState(false); const all = [1, 2].map((n) => ({ onMouseenter: () => setOn(n > 1), 'data-on': on }));`,
    `<p><b {...all[0]}>a</b><i {...given}>b</i></p>`,
    undefined,
    '{ given }: { given: Record<string, unknown> }',
  );
  has(w, 'onMouseEnter: () => setOn(n > 1)', '<b {...all[0]}>', '<i {...reactProps(given)}>', 'function reactProps(');
  // the same object read by its names for something else keeps them
  const read = await wrote(`const [on, setOn] = useState(false); const more = { onKeydown: () => setOn(!on) };`, `<p><b {...more}>a</b><i onClick={more.onKeydown}>b</i></p>`);
  has(read, 'onKeydown: () => setOn(!on)', '<b {...reactProps(more)}>');
});

test('a spread is joined with what stands beside it, in the order it stands', async () => {
  const w = await wrote('', `<b className="a" {...$merge(more)} style={{ color: 'red' }}>a</b>`, undefined, '{ more }: { more: Record<string, unknown> }');
  has(w, "{...mergeProps({ className: 'a' }, reactProps(more), { style: { color: 'red' } })}");
});

test('code that runs with every drawing is noted: React draws more often', async () => {
  const w = await wrote(COUNT, `<button onClick={() => setCount(count + 1)}>{count}</button>`, (u) => {
    const c = u.components[0]!;
    c.steps.push({ kind: 'effect', when: 'before-paint', deps: 'every', body: t.blockStatement([t.expressionStatement(t.callExpression(t.identifier('onPick'), []))]), at: c.at });
  });
  assert.deepEqual(notes(w), ['react-every-render 2']);
});

// Setup code

test('what setup works out once is a constant of the file, a plain value, or a state nobody sets', async () => {
  const once = (u: FormUnit): void => u.components[0]!.steps.forEach((s) => s.kind === 'derived' && (s.deps = 'mount'));
  const w = await wrote(`const sizes = [1, 2, 3]; const half = 1 / 2; const made = Date.now();`, `<p>{sizes.join()} {half} {made}</p>`, once);
  has(w, 'const half = 1 / 2;', 'const [made] = useState(() => Date.now());');
  assert.ok(flat(w).indexOf('const sizes = [1, 2, 3];') < flat(w).indexOf('export function Sample'), w.code!);
});

test('data that is filled or handed on belongs to one component, and is not shared above it', async () => {
  const once = (u: FormUnit): void => u.components[0]!.steps.forEach((s) => s.kind === 'derived' && (s.deps = 'mount'));
  const list = (use: string): Promise<WrittenReact> => wrote(`const kept: string[] = []; const add = () => { ${use} };`, `<button onClick={add}>{sizes.length}</button>`, once, '{ remember, sizes }: { remember: (list: unknown) => void; sizes: string[] }');
  for (const use of ["kept.push('a');", 'remember(kept);', 'const same = kept; same.length = 0;', 'remember({ kept });']) {
    const w = await list(use);
    has(w, 'useState');
    assert.ok(flat(w).indexOf('export function Sample') < flat(w).indexOf('kept'), `${use}\n${w.code}`);
  }
  const read = await list("if (kept.includes('a')) remember(kept.length);");
  assert.ok(flat(read).indexOf('const kept: string[] = [];') < flat(read).indexOf('export function Sample'), read.code!);
});

test('setup code that writes before a first value is worked out from it is refused', async () => {
  const w = await wrote(`${COUNT}`, `<p>{count}</p>`, (u) => {
    const c = u.components[0]!;
    const at = c.at;
    const write = t.expressionStatement(t.callExpression(t.identifier('$write'), [t.identifier('count'), t.numericLiteral(5)]));
    c.steps.push({ kind: 'run', statements: [write], at }, { kind: 'cell', name: 'copy', init: t.identifier('count'), lazy: false, type: null, at });
    c.names.set('copy', 'cell');
  });
  assert.equal(w.code, null);
  assert.deepEqual(w.refused.map((r) => r.code), ['react-setup-order']);
});

// What is left, and what cannot be said

test('two effects that touch one thing for one change: undone in another order, and said', async () => {
  const body = (second: string): string => `${COUNT} const box = useRef(0);
    useEffect(() => { box.current = count; });
    useEffect(() => { onPick?.(count); return () => { ${second} }; });`;
  const view = `<button onClick={() => setCount(count + 1)}>{count}</button>`;
  assert.deepEqual(notes(await wrote(body('box.current = 0;'), view)), ['react-cleanup-order 5']);
  assert.deepEqual(notes(await wrote(body('document.title = "";'), view)), []);
});

test('a function given to other code may be called again before anything renders', async () => {
  const given = (body: string): Promise<WrittenReact> => wrote(`const [items, setItems] = useState<string[]>([]); const add = (x: string) => { ${body} };`, `<Drop onAdd={add}>{items.length}</Drop>`, (u) => void u.imports.push({ from: './Drop', imported: 'Drop', local: 'Drop', typeOnly: false }));
  has(await given('setItems([...items, x, String(items.length)]);'), 'setItems((prev) => [...prev, x, String(prev.length)]);');
  has(await given('if (items.length < 3) setItems([...items, x]);'), 'if (itemsRef.current.length < 3) changeItems([...itemsRef.current, x]);');
  // the page calls a handler of its own once, and React has rendered before the next
  hasNot(await wrote(`${COUNT} const up = () => { if (count < 3) setCount(count + 1); };`, `<button onClick={up}>{count}</button>`), 'countRef');
});

test('a state beside a prop of its name keeps that name everywhere, in types and in its ref too', async () => {
  const w = await wrote('const [count, setCount] = useState(countProp); const later = () => { setTimeout(() => setCount(countProp + String(count).length), 5); setTimeout(() => onPick?.(count), 9); };', `<button onClick={later}>{count}</button>`, undefined, '{ count: countProp, onPick }: { count: number; onPick?: (...a: unknown[]) => void }');
  has(w, 'const countPropRef = useRef(countProp);', 'const countRef = useRef(count);', 'const changeCount = (next: typeof count) => { countRef.current = next; setCount(next); };');
  hasNot(w, 'count2');
});

test('the answer of a function is kept where somebody may ask for it', async () => {
  const push = '() => (setCount(count + 1), count)';
  has(await wrote(COUNT, `<Drop take={${push}} />`, (u) => void u.imports.push({ from: './Drop', imported: 'Drop', local: 'Drop', typeOnly: false })), 'return countRef.current;');
  hasNot(await wrote(COUNT, `<button onClick={${push}}>{count}</button>`), 'return count', 'nextCount');
});

test('a cell handed to code that may write it is refused with its place', async () => {
  const w = await wrote(`${COUNT} const go = () => { onPick?.($cell(count)); };`, `<button onClick={go}>{count}</button>`);
  assert.equal(w.code, null);
  assert.deepEqual(w.refused.map((r) => `${r.code} ${r.at.line}`), ['react-cell-handed 3']);
});

test('a package of another framework is refused, and one that React has too is changed', async () => {
  const bound = await writeReact(live(`import { useMouse } from '@vueuse/core'; export function Sample() { const at = useMouse(); return <p>{at.x}</p>; }`));
  assert.equal(bound.code, null);
  assert.deepEqual(bound.refused.map((r) => r.code), ['react-package']);
  const icon = await writeReact(live(`import { Check } from 'lucide-vue-next'; import Card from './Card.vue'; export function Sample() { return <Card><Check /></Card>; }`));
  assert.match(icon.code!, /import \{ Check \} from 'lucide-react';/);
  assert.match(icon.code!, /import Card from '\.\/Card';/);
});

test('a style sheet goes beside the file, and a scoped one reaches the elements of this file only', async () => {
  const styled = (source: FormUnit['source'], css = '.card { color: red }') => (u: FormUnit): void => {
    u.source = source;
    u.styles = [{ css, scoped: true, at: u.components[0]!.at }];
  };
  for (const source of ['vue', 'svelte'] as const) {
    const w = await wrote('', `<div className="card">x</div>`, styled(source));
    assert.deepEqual(w.beside.map((b) => b.file), ['Sample.css']);
    assert.match(w.beside[0]!.text, /\.card\[data-v-sample-\w{4}\]/);
    assert.match(w.code!, /<div data-v-sample-\w{4}="" className="card">/);
    assert.match(w.code!, /import '\.\/Sample\.css';/);
  }
  const no = await wrote('', `<div className="card">x</div>`, styled('angular', ':host { display: block }'));
  assert.deepEqual([no.code, ...no.refused.map((r) => r.code)], [null, 'react-scoped-style']);
});

test('what the reader could not read is refused with its place and nothing is written', async () => {
  const w = await wrote(COUNT, `<p>{count}</p>`, (u) => void u.unread.push({ code: 'vue-directive', message: 'v-shake is a directive this reader does not know.', at: { ...u.components[0]!.at, line: 7 } }));
  assert.equal(w.code, null);
  assert.deepEqual(w.refused.map((r) => `${r.code} ${r.at.line}`), ['vue-directive 7']);
});
