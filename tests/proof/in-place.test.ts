import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(20);

/**
 * React does not hear of a change inside an object it holds; Vue shows it at once. So the same code on both sides is only
 * the same when the object it changes is one that the code made itself, with nothing of the component in it.
 */
const component = (click: string, more = ''): string => `
  import { sortBy } from 'lodash-es'
  import { nearest } from './nearest'
  import { useCart } from './cart'
  import { useForm } from 'some-forms'
  module const palette: { name: string; tones: string[] }[] = [{ name: 'red', tones: ['a'] }]
  module function first(list) { return list[0] }
  module function makeRow(n) { return { n, done: false } }
  module function lastOf() { return palette[0] }
  component C({ n, items, load, onDone }: { n: number; items: { done: boolean; tags: string[] }[]; load: () => Promise<{ done: boolean }[]>; onDone?: (v: unknown) => void })
  cell rows: { done: boolean }[] = [{ done: false }]
  cell count = 0
  derived sorted = [...items].sort((a, b) => a.tags.length - b.tags.length)
  box kept: { list: { done: boolean }[] } = { list: [] }
  element root
  ${more}
  view <button ref={root} data-n={rows.length} on:click={(e) => { ${click} }}>{rows.map((r, i) => <b key={i}>{r.done ? 'done' : 'not'}</b>)}{sorted.length}{items.map((x, i) => <i key={i}>{x.tags.join()}</i>)}</button>`;
const HOOKS = `hook cart = useCart()
  hook { lines } = useCart()
  hook form = useForm()`;
const both = (click: string, more = /\b(cart|lines|form)\b/.test(click) ? HOOKS : ''): ProofReport => prove([unit('react', component(click, more))], [unit('vue', component(click, more))])[0]!;

const HELD = [
  'rows.push({ done: true })',
  'rows[0].done = true',
  'rows[0].done = !rows[0].done; $write(rows, rows)',
  'items[0].tags.push("x")',
  'items.sort()',
  'sorted.reverse()',
  'delete rows[0].done',
  '[rows[0].done] = [true]',
  'for (const r of rows) r.done = true',
  'rows.forEach((r) => { r.done = true })',
  // a list of its own, but the rows in it are the component's
  'const some = rows.filter((r) => !r.done); some[0].done = true',
  'const copy = [...rows]; copy[0].done = true',
  'const all = { rows }; all.rows.push({ done: true })',
  'const { 0: row } = rows; row.done = true',
  'const [row] = items; row.tags.push("x")',
  'const row = rows.find((r) => r.done); if (row) row.done = false',
  'const list = Array.from(rows); for (const r of list) r.done = true',
  'const list = rows.map((r) => r); list[0].done = true',
  'const byTags = new Map(); byTags.set("a", items[0]); byTags.get("a").done = true',
  'const seen = []; seen.push(rows[0]); seen[0].done = true',
  'const seen = {}; seen.row = rows[0]; seen.row.done = true',
  'let last = null; for (const r of rows) { if (last) last.done = true; last = r }',
  'const mark = (r) => { r.done = true }; mark(rows[0])',
  'const mark = (r) => { r.done = true }; rows.forEach(mark)',
  'const pick = () => rows[0]; pick().done = true',
  'const api = { row: () => rows[0] }; api.row().done = true',
  'const row = first(rows); row.done = true',
  'const row = nearest(rows, n); row.done = true',
  'const list = sortBy(rows, "done"); list[0].done = true',
  'kept.current.list = rows; kept.current.list[0].done = true',
  'load().then((list) => { list[0].done = true })',
  'new Promise((give) => { give(rows) }).then((list) => { list[0].done = true })',
  'lines.push(n)',
  'cart.rows[0].done = true',
  'cart.total = 1',
  'palette[0].name = "blue"',
  'lastOf().name = "blue"',
];
for (const click of HELD) {
  test(`in place: something the component holds, ${click}`, () => {
    const r = both(click);
    const row = r.obligations.find((o) => o.id === 'C/view/0/click');
    assert.equal(row?.verdict, 'open', told(r));
    assert.match(row?.reason ?? '', /changed in place|cannot follow/, told(r));
  });
}

const MADE_HERE = [
  'const row = { done: false }; row.done = true; onDone?.(row)',
  'const copy = [...rows]; copy.reverse(); $write(rows, copy)',
  'const list = Array.from({ length: n }, () => ({ at: Math.random(), on: false })); for (const p of list) p.on = true; onDone?.(list)',
  'const list = Array.from({ length: n }, (_, i) => ({ i })); list.forEach((p) => { p.i += 1 }); onDone?.(list)',
  'const tally = { n: 0 }; for (const r of rows) tally.n++; onDone?.(tally.n)',
  'const seen = new Set(); for (const r of rows) seen.add(r.done); onDone?.(seen.size)',
  'const row = makeRow(n); row.done = true; onDone?.(row)',
  'kept.current = { list: [] }; kept.current.list = [{ done: true }]; onDone?.(1)',
  'root.current.scrollTop = 0; root.current.style.left = `${n}px`',
  'const el = document.createElement("a"); el.href = "x"; el.click()',
  'e.currentTarget.dataset.on = "1"',
  // a package's hook has its own means to follow what it gave
  'form.values.name = "x"',
  'form.set("name", n)',
];
for (const click of MADE_HERE) {
  test(`in place: something the code made itself, ${click}`, () => {
    const r = both(click);
    assert.equal(r.verdict, 'proved', told(r));
  });
}

test('in place: a function of what a hook gave is taken to be one, and the report says so', () => {
  const r = both('cart.add(n)');
  assert.equal(r.verdict, 'proved', told(r));
  assert.ok(r.outside.some((x) => /`cart\.add` is a function of what a hook or context gave/.test(x)), told(r));
  // of a package it says nothing: what is inside of one is trusted as a whole
  assert.ok(!both('form.set("name", n)').outside.some((x) => /form\.set/.test(x)));
});

test('in place: the hook\'s own file says whether a method is a function it gives', () => {
  const file = `
    import { useCart } from './cart'
    component C({ n }: { n: number })
    hook cart = useCart()
    view <button on:click={() => cart.push(n)}>{cart.length}</button>`;
  const hook = (returns: string): string => `
    hook-def useCart()
    cell lines: number[] = []
    returns ${returns}`;
  const run = (returns: string): ProofReport => prove([unit('react', file, 'C.tsx'), unit('react', hook(returns), 'cart.ts')], [unit('vue', file, 'C.vue'), unit('vue', hook(returns), 'cart.ts')]).find((r) => r.component === 'C')!;
  const given = run('{ length: lines.length, push: (n) => $write(lines, (l) => [...l, n]) }');
  assert.equal(given.verdict, 'proved', told(given));
  assert.ok(!given.outside.some((x) => /cart\.push/.test(x)), told(given));
  assert.ok(!given.outside.some((x) => /puts nothing of its own/.test(x)), told(given));
  const list = run('lines');
  assert.equal(list.verdict, 'open', told(list));
  assert.match(told(list), /`cart` is changed in place/);
});

test('in place: a function from outside is taken to leave an object it is given as it is, and the report says so when that matters', () => {
  const says = (click: string): boolean => both(click).outside.some((x) => /`onDone` does not change a list or object it is given/.test(x));
  // changed by this code after `onDone` had it: `onDone` could have put a row of the component into it
  assert.ok(says('const list = [{ on: false }]; onDone?.(list); list[0].on = true'));
  // looked at after `onDone` had it
  assert.ok(says('const t = { n: 0 }; onDone?.(t); onDone?.(t.n)'));
  assert.ok(says('const t = { n: 0 }; const f = () => onDone?.(t.n); onDone?.(t); f()'));
  // nobody looks again
  assert.ok(!says('onDone?.([1])'));
  assert.ok(!says('const t = { n: 0 }; t.n = n; onDone?.(t)'));
});

/**
 * Two names for one object, or a function that changes what it was given: what is read from the object afterwards is not
 * what it was made with. Each of these reads it, beside a file that has the old value written out.
 */
const ONE_OBJECT: [what: string, react: string, old: string][] = [
  ['through a second name', 'const t = { n: 0 }; const s = t; s.n = 1; onDone?.(t.n)', 'const t = { n: 0 }; const s = t; s.n = 1; onDone?.(0)'],
  ['read through a second name', 'const t = { n: 0 }; const s = t; t.n = 1; onDone?.(s.n)', 'const t = { n: 0 }; const s = t; t.n = 1; onDone?.(0)'],
  ['as a part of another', 'const t = { n: 0 }; const s = { t }; t.n = 1; onDone?.(s.t.n)', 'const t = { n: 0 }; const s = { t }; t.n = 1; onDone?.(0)'],
  ['a part of it', 'const s = { t: { n: 0 } }; const u = s.t; s.t.n = 1; onDone?.(u.n)', 'const s = { t: { n: 0 } }; const u = s.t; s.t.n = 1; onDone?.(0)'],
  ['in a list', 'const t = { n: 0 }; const l = [t]; l[0].n = 1; onDone?.(t.n)', 'const t = { n: 0 }; const l = [t]; l[0].n = 1; onDone?.(0)'],
  ['by a loop over the list', 'const l = [{ n: 0 }]; for (const x of l) x.n = 5; onDone?.(l[0].n)', 'const l = [{ n: 0 }]; for (const x of l) x.n = 5; onDone?.(0)'],
  ['by forEach', 'const l = [{ n: 0 }]; l.forEach((x) => { x.n = 5 }); onDone?.(l[0].n)', 'const l = [{ n: 0 }]; l.forEach((x) => { x.n = 5 }); onDone?.(0)'],
  ['by a function it is given to', 'const set = (x) => { x.n = 5 }; const t = { n: 0 }; set(t); onDone?.(t.n)', 'const set = (x) => { x.n = 5 }; const t = { n: 0 }; set(t); onDone?.(0)'],
  ['by Object.assign', 'const t = { n: 0 }; Object.assign(t, { n: 5 }); onDone?.(t.n)', 'const t = { n: 0 }; Object.assign(t, { n: 5 }); onDone?.(0)'],
  ['by Object.defineProperty', 'const t = { n: 0 }; Object.defineProperty(t, "n", { value: 3 }); onDone?.(t.n)', 'const t = { n: 0 }; Object.defineProperty(t, "n", { value: 3 }); onDone?.(0)'],
  ['by a callback that runs later', 'const t = { n: 0 }; setTimeout(() => { t.n++; log(t.n) }, 0); setTimeout(() => log(t.n), 1)', 'const t = { n: 0 }; setTimeout(() => { t.n++; log(t.n) }, 0); setTimeout(() => log(0), 1)'],
  ['after a callback took it', 'const t = { n: 0 }; setTimeout(() => log(t.n), 0); t.n = 1', 'const t = { n: 0 }; setTimeout(() => log(0), 0); t.n = 1'],
  ['in a ref', 'kept.current = { list: [] }; kept.current.list = [1]; onDone?.(kept.current.list.length)', 'kept.current = { list: [] }; kept.current.list = [1]; onDone?.(0)'],
  ['one of two alike', 'const a = { n: 0 }; const b = { n: 0 }; const c = [a, b]; a.n = 1; log(a)', 'const a = { n: 0 }; const b = { n: 0 }; const c = [a, b]; a.n = 1; log(b)'],
  ['one of two lists alike', 'const a = Array.from({ length: n }, () => ({ i: 0 })); const b = Array.from({ length: n }, () => ({ i: 0 })); a[0].i = 1; log(a[0].i)', 'const a = Array.from({ length: n }, () => ({ i: 0 })); const b = Array.from({ length: n }, () => ({ i: 0 })); a[0].i = 1; log(b[0].i)'],
  ['asked whether it is itself', 'const a = { n: 0 }; log(a === a)', 'const a = { n: 0 }; const b = { n: 0 }; log(a === b)'],
  ['looked for in a list', 'const a = { n: 0 }; const l = [a]; log(l.includes(a))', 'const a = { n: 0 }; const l = [a]; log(l.includes({ n: 0 }))'],
];
for (const [what, a, old] of ONE_OBJECT) {
  test(`in place: one object under more than one name, changed ${what}`, () => {
    const parts = "import { log } from './log'\n  component C(";
    const text = (c: string): string => component(c).replace('component C(', parts);
    const same = prove([unit('react', text(a))], [unit('vue', text(a))])[0]!;
    assert.equal(same.verdict, 'proved', told(same));
    const other = prove([unit('react', text(a))], [unit('vue', text(old))])[0]!;
    assert.notEqual(other.verdict, 'proved', told(other));
  });
}

test('in place: a list that the state has been given is the state\'s from then on', () => {
  const later = both('const list = [{ done: false }]; $write(rows, list); setTimeout(() => { list[0].done = true }, 9)');
  assert.equal(later.verdict, 'open', told(later));
  const before = both('const list = [{ done: false }]; list[0].done = true; $write(rows, list)');
  assert.equal(before.verdict, 'proved', told(before));
  const loop = both('const list = []; for (const x of items) list.push({ done: x.done }); $write(rows, list)');
  assert.equal(loop.verdict, 'proved', told(loop));
});

const LOOPS: [what: string, react: string, output: string][] = [
  ['a member counted up', 'const t = { n: 0 }; for (const x of items) t.n++; onDone?.(t.n)', 'const t = { n: 0 }; for (const x of items) t.n--; onDone?.(t.n)'],
  ['a member written', 'const t = { n: 0 }; for (const x of items) t.n = t.n + 1; onDone?.(t.n)', 'const t = { n: 0 }; for (const x of items) t.n = t.n + 2; onDone?.(t.n)'],
  ['a member deleted', 'const t = { n: 0 }; for (const x of items) delete t.n; onDone?.(t.n)', 'const t = { n: 0 }; for (const x of items) onDone; onDone?.(t.n)'],
  ['a function that writes it', 'const t = { n: 0 }; const add = () => { t.n++ }; for (const x of items) add(); onDone?.(t.n)', 'const t = { n: 0 }; const add = () => { t.n += 2 }; for (const x of items) add(); onDone?.(t.n)'],
  ['the loop\'s own target', 'const t = { n: 0 }; for (t.n of items) n; onDone?.(t.n)', 'const t = { n: 0 }; for (const x of items) n; onDone?.(t.n)'],
  ['a list with ?.', 'const t = []; for (const x of items) t?.push(x.done); onDone?.(t)', 'const t = []; for (const x of items) t?.push(1); onDone?.(t)'],
];
for (const [what, a, b] of LOOPS) {
  test(`in place: a loop leaves its mark on a local, ${what}`, () => {
    const r = both(a);
    const same = r.obligations.find((o) => o.id === 'C/view/0/click');
    assert.equal(same?.verdict, 'proved', told(r));
    const other = prove([unit('react', component(a))], [unit('vue', component(b))])[0]!;
    assert.notEqual(other.obligations.find((o) => o.id === 'C/view/0/click')?.verdict, 'proved', told(other));
  });
}

/** A list of elements that `ref` functions fill, and a size read from one of them. */
const measured = (attach: string, click = '', measure = 'const el = buttons.current[n]; if (el) $write(left, el.offsetLeft)'): string => `
  component C({ n, items }: { n: number; items: { id: string; size: { w: number } }[] })
  cell left = 0
  box buttons = []
  effect after [n] { ${measure} }
  view <div data-left={left}>{items.map((x, i) => <button key={x.id} ref={(el) => { ${attach} }} on:click={() => { ${click} }}>{x.id}</button>)}</div>`;
const same = (text: string): ProofReport => prove([unit('react', text)], [unit('vue', text)])[0]!;

test('in place: elements that a ref function keeps in a list are the page\'s, and so is all they have', () => {
  const r = same(measured('buttons.current[i] = el'));
  assert.equal(r.verdict, 'proved', told(r));
});

test('in place: the same list with anything else in it is not only elements', () => {
  for (const [attach, click] of [
    ['buttons.current[i] = x.size', ''],
    ['buttons.current[i] = el', 'buttons.current[0] = x.size'],
    ['buttons.current[i] = el', 'buttons.current = items'],
    ['buttons.current[i] = { el, x }', ''],
  ] as const) {
    const r = same(measured(attach, click, 'const el = buttons.current[n]; if (el) { $write(left, el.size); el.size.w = 1 }'));
    assert.notEqual(r.verdict, 'proved', `${attach} ${click}\n${told(r)}`);
  }
});
