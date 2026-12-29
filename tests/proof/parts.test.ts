import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import type { FormSource } from '../../src/form/types.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(20);

/**
 * State, values worked out from it, hooks, contexts and what a component gives its parent. `$write(count, …)` in the
 * last button keeps `count`, `on` and `text` moving, so nothing is the same only because it never changes.
 */
const HEAD = `
  import { useStore } from './store'
  import { cn } from './cn'
  component C({ n, items, label, make, onDone, ...rest }: { n: number; items: { id: string; price: number }[]; label?: string; make: (n: number) => number; onDone?: (v: unknown) => void } & HTMLAttributes<HTMLDivElement>)
  cell count = 0
  cell on = false
  cell text = ''`;
const LAST = '<button on:click={() => { $write(count, $latest(count) + 1); $write(on, !$latest(on)); $write(text, `${n}`) }}>last</button>';
const whole = (parts: string, view = '<b>{value}</b>'): string => `${HEAD}\n${parts.split('\n').map((l) => `  ${l}`).join('\n')}\n  view <div {...rest}>${view}${LAST}</div>`;

const reports = (react: string, output: string, source: FormSource = 'vue'): ProofReport[] => prove([unit('react', react)], [unit(source, output)]);
const verdict = (all: ProofReport[]): string => (all.some((r) => r.verdict === 'differs') ? 'differs' : all.every((r) => r.verdict === 'proved') ? 'proved' : 'open');

/** Where a pair stands: proved, or not with what the report has to say about it. */
type Row = [what: string, react: string, output: string, not?: RegExp];

const VALUES: Row[] = [
  // values worked out by code
  ['a loop in a memo, with other names', 'memo value = (() => { let sum = 0; for (const x of items) sum += x.price; return sum })()', 'memo value = (() => { let total = 0; for (const it of items) { total += it.price } return total })()'],
  ['a loop that adds something else', 'memo value = (() => { let sum = 0; for (const x of items) sum += x.price; return sum })()', 'memo value = (() => { let sum = 0; for (const x of items) sum += x.price + 1; return sum })()', /value|<b>/],
  ['a loop that starts from something else', 'memo value = (() => { let sum = 0; for (const x of items) sum += x.price; return sum })()', 'memo value = (() => { let sum = 1; for (const x of items) sum += x.price; return sum })()', /value|<b>/],
  ['a loop that goes over something else', 'memo value = (() => { let sum = 0; for (const x of items) sum += x.price; return sum })()', 'memo value = (() => { let sum = 0; for (const x of items.slice(1)) sum += x.price; return sum })()', /value|<b>/],
  ['a list sorted on a copy', 'memo value = [...items].sort((a, b) => a.price - b.price).map((x) => x.id).join()', 'memo value = [...items].sort((x, y) => x.price - y.price).map((i) => i.id).join()'],
  ['a list sorted the other way', 'memo value = [...items].sort((a, b) => a.price - b.price).map((x) => x.id).join()', 'memo value = [...items].sort((a, b) => b.price - a.price).map((x) => x.id).join()', /value|<b>/],
  ['the copy left out: the list of the parent is sorted', 'memo value = [...items].sort((a, b) => a.price - b.price).length', 'memo value = items.sort((a, b) => a.price - b.price).length', /value|<b>|checker/],
  ['filter by one test or two', 'memo value = items.filter((x) => x.price > 1 && x.id).length', 'memo value = items.filter((x) => x.price > 1).filter((x) => x.id).length', /value|<b>/],
  ['a condition in a loop turned round', 'memo value = (() => { let c = 0; for (const x of items) { if (x.price > n) c++ } return c })()', 'memo value = (() => { let c = 0; for (const x of items) { if (!(x.price > n)) continue; c++ } return c })()'],
  ['a condition in a loop that lets one more in', 'memo value = (() => { let c = 0; for (const x of items) { if (x.price > n) c++ } return c })()', 'memo value = (() => { let c = 0; for (const x of items) { if (x.price >= n) c++ } return c })()', /value|<b>/],
  ['a helper written in place', 'function twice = (v) => v * 2\nderived value = twice(count) + 1', 'derived value = count * 2 + 1'],
  ['a helper with another number', 'function twice = (v) => v * 2\nderived value = twice(count) + 1', 'derived value = count * 3 + 1', /`count \* 2 \+ 1`|value|<b>/],
  ['one value made of another', 'derived half = count / 2\nderived value = half > 3 ? half : n', 'derived value = count / 2 > 3 ? count / 2 : n'],
  ['taken apart or read as a member', 'taken { length } = items\nderived value = length', 'derived value = items.length'],
  ['a memo that keeps an old value', 'memo value = count + n', 'memo value [count] = count + n', /./],
  ['a call of a function of the parent while rendering', 'derived value = make(count)', 'memo value = make(count)'],
  ['the same function asked something else', 'derived value = make(count)', 'memo value = make(n)', /value|<b>/],
  ['the clock is read at another moment', 'derived value = Date.now()', 'memo value = Date.now()', /./],
  ['the clock is read while rendering, for a handler', 'derived value = n\nderived at = Date.now()\neffect after [n] { const f = () => onDone?.(at); window.addEventListener("x", f); return () => window.removeEventListener("x", f) }', 'derived value = n\nmemo at = Date.now()\neffect after [n] { const f = () => onDone?.(at); window.addEventListener("x", f); return () => window.removeEventListener("x", f) }', /clock/],
  ['a ref is read while rendering, for a handler', 'box seen = 0\nderived value = n\nderived at = seen.current\neffect after [n] { seen.current += 1; onDone?.(at) }', 'box seen = 0\nderived value = n\nmemo at = seen.current\neffect after [n] { seen.current += 1; onDone?.(at) }', /a ref/],
  ['chance, inside a function run for each item', 'derived value = items.filter((x) => { if (x.price > Math.random()) return true; return false }).length', 'memo value = items.filter((x) => { if (x.price > Math.random()) return true; return false }).length', /./],
  ['where the code runs is not something that changes', 'derived value = typeof window === "undefined" ? 1 : n', 'memo value = typeof window === "undefined" ? 1 : n'],
  ['a text put together in two ways', "derived value = 'x' + count + (on ? ' on' : '')", 'derived value = `x${count}${on ? " on" : ""}`'],
  ['a missing space', "derived value = 'x' + (on ? ' on' : '')", 'derived value = `x${on ? "on" : ""}`', /value|<b>/],
];

const STATE: Row[] = [
  ['the state has another name', 'cell open = n > 1\nderived value = open ? 1 : 2', 'cell isOpen = n > 1\nderived value = isOpen ? 1 : 2'],
  ['a state that starts with something else', 'cell size = n\nderived value = size\nfunction f = () => $write(size, 5)\neffect after mount { window.addEventListener("x", f); return () => window.removeEventListener("x", f) }', 'cell size = n + 1\nderived value = size\nfunction f = () => $write(size, 5)\neffect after mount { window.addEventListener("x", f); return () => window.removeEventListener("x", f) }', /size/],
  ['a state worked out once, when the component is made', 'lazy size = n * 2\nderived value = size', 'cell size = n * 2\nderived value = size'],
  ['a reducer, and the same steps as writes', "reducer list, dispatch = (s, a) => a.type === 'add' ? s + a.by : 0, 0\nderived value = list\neffect after mount { const f = () => dispatch({ type: 'add', by: 2 }); window.addEventListener('x', f); return () => window.removeEventListener('x', f) }", "cell list = 0\nderived value = list\neffect after mount { const f = () => $write(list, $latest(list) + 2); window.addEventListener('x', f); return () => window.removeEventListener('x', f) }"],
  ['a reducer that adds another number', "reducer list, dispatch = (s, a) => a.type === 'add' ? s + a.by : 0, 0\nderived value = list\neffect after mount { const f = () => dispatch({ type: 'add', by: 2 }); window.addEventListener('x', f); return () => window.removeEventListener('x', f) }", "cell list = 0\nderived value = list\neffect after mount { const f = () => $write(list, $latest(list) + 3); window.addEventListener('x', f); return () => window.removeEventListener('x', f) }", /list|dispatch/],
  ['a ref that starts with something else', 'box seen = 0\nderived value = n\neffect after [n] { seen.current += 1; if (seen.current > 3) onDone?.(seen.current) }', 'box seen = 1\nderived value = n\neffect after [n] { seen.current += 1; if (seen.current > 3) onDone?.(seen.current) }', /seen/],
];

const OUTSIDE: Row[] = [
  ['the same hook with the same value', 'hook value = useStore(n)', 'hook value = useStore(n)'],
  ['the same hook with another value', 'hook value = useStore(n)', 'hook value = useStore(count)', /useStore|n/],
  ['the hook is given the first value only', 'hook value = useStore(n)', 'hook value = useStore($initial(n))', /./],
  ['the hook is called twice', 'hook value = useStore(n)', 'hook value = useStore(n)\nhook other = useStore(n)', /./],
  ['a call of a hook is missing', 'hook value = useStore(n)\nhook other = useStore(count)', 'hook value = useStore(n)', /./],
  ['a part of what a hook gives back', 'hook { a, b: value } = useStore(n)', 'hook s = useStore(n)\nderived value = s.b'],
  ['the output takes it apart instead', 'hook s = useStore(n)\nderived value = s.b', 'hook { b: value } = useStore(n)'],
  ['one of two calls of a hook, whole on one side', 'hook { b: value } = useStore(n)\nhook { b: c } = useStore(count)\neffect after [c] { onDone?.(c) }', 'hook s = useStore(n)\nhook r = useStore(count)\nderived value = s.b\neffect after [r.b] { onDone?.(r.b) }'],
  ['the two calls of a hook mixed up', 'hook { b: value } = useStore(n)\nhook { b: c } = useStore(count)\neffect after [c] { onDone?.(c) }', 'hook s = useStore(n)\nhook r = useStore(count)\nderived value = r.b\neffect after [r.b] { onDone?.(r.b) }', /./],
  ['another part of what it gives back', 'hook { a, b: value } = useStore(n)', 'hook s = useStore(n)\nderived value = s.a', /value|<b>/],
];

const GIVEN: Row[] = [
  ['what a parent may call', 'element root\nexpose { focus() { root.current?.focus() }, reset: () => $write(count, 0) }', 'element root\nexpose { focus: () => root.current?.focus(), reset() { $write(count, 0) } }'],
  ['a method that does something else', 'element root\nexpose { focus() { root.current?.focus() }, reset: () => $write(count, 0) }', 'element root\nexpose { focus() { root.current?.focus() }, reset: () => $write(count, 1) }', /reset|1/],
  ['a method that is missing', 'element root\nexpose { focus() { root.current?.focus() }, reset: () => $write(count, 0) }', 'element root\nexpose { focus() { root.current?.focus() } }', /reset/],
  ['nothing given to the parent at all', 'element root\nexpose { reset: () => $write(count, 0) }', 'element root', /parent|expose|gives/i],
];

const THEME = "\ncontext Theme = 'light'";
const CONTEXTS: Row[] = [
  ['a context both read', 'uses value = Theme', 'uses value = Theme'],
  ['a context under another name', 'uses value = Theme', 'uses mode = Theme\nderived value = mode'],
  ['a context only React reads', 'uses value = Theme', "derived value = 'light'", /Theme|value/],
  ['what is provided', 'provide Theme = on ? 1 : 2\nderived value = n', 'provide Theme = !on ? 2 : 1\nderived value = n'],
  ['something else is provided', 'provide Theme = on ? 1 : 2\nderived value = n', 'provide Theme = on ? 2 : 1\nderived value = n', /Theme/],
  ['only the first value is provided', 'provide Theme = count\nderived value = n', 'provide Theme = $initial(count)\nderived value = n', /Theme/],
  ['nothing is provided', 'provide Theme = count\nderived value = n', 'derived value = n', /Theme/],
  ['a function in a context that writes state', 'provide Theme = { flip: () => $write(on, !on) }\nderived value = n', 'provide Theme = { flip: () => $write(on, !on) }\nderived value = n'],
  ['a function in a context that writes something else', 'provide Theme = { flip: () => $write(on, !on) }\nderived value = n', 'provide Theme = { flip: () => $write(on, true) }\nderived value = n', /Theme/],
];

for (const [group, rows, view] of [
  ['values', VALUES, undefined],
  ['state', STATE, undefined],
  ['hooks', OUTSIDE, undefined],
  ['contexts', CONTEXTS, undefined],
  ['given to the parent', GIVEN, '<b ref={root}>{count}</b>'],
] as const) {
  for (const [what, react, output, not] of rows) {
    test(`${group}, ${not ? 'not proved' : 'same'}: ${what}`, () => {
      const top = group === 'contexts' ? THEME.replace('\n', '\n  ') : '';
      const all = reports(top + whole(react, view), top + whole(output, view));
      const text = all.map(told).join('\n');
      if (!not) return assert.equal(verdict(all), 'proved', text);
      assert.notEqual(verdict(all), 'proved', text);
      assert.ok(all.some((r) => r.obligations.some((o) => o.verdict !== 'proved' && not.test(`${o.reason} ${o.id}`))), text);
    });
  }
}
