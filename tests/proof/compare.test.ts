import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FormSource } from '../../src/form/types.js';
import type { Ends } from '../../src/proof/compare.js';
import { pair } from './pair.js';

const PARTS = `
  component Counter({ step, onChange }: { step: number; onChange?: (n: number) => void })
  cell count = 0
  cell open = false
  cell ids: string[] = []
  box timer = null
  element root`;

type Row = [what: string, react: string, output: string, source?: FormSource, ends?: Ends];

/** Pairs that do the same, for the reason given. */
const SAME: Row[] = [
  ['a value worked out first is the value of the render', '() => { $write(count, count + 1); onChange?.(count + 1) }', '() => { const next = count + 1; $write(count, next); onChange?.(next) }'],
  ['updaters chain, as reads of the moment do', '() => { $write(count, $latest(count) + 1); $write(count, $latest(count) + 1) }', '() => { $write(count, count + 1); $write(count, count + 1) }'],
  ['a guard turned around', '() => { if (open) return; $write(open, true) }', '() => { if (!open) { $write(open, true) } }'],
  ['timers by window or not, with a block or not', '() => { clearTimeout(timer.current); timer.current = setTimeout(() => $write(open, false), 200) }', '() => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { $write(open, false) }, 200) }'],
  ['the error of a catch is not used', 'async () => { $write(open, true); try { await save(count) } catch {} $write(open, false) }', 'async () => { $write(open, true); try { await save(count) } catch (e) {} $write(open, false) }'],
  ['conditions asked in another order', '() => { if (count > 3 && open) $write(open, false); else $write(count, count + 1) }', '() => { if (open) { if (3 < count) { $write(open, false); return } } $write(count, count + 1) }'],
  ['an updater with a body, and the same as one expression', '(id) => { $write(ids, ((prev) => { if (prev.includes(id)) return prev.filter((x) => x !== id); return open ? [...prev, id] : [id] })($latest(ids))) }', '(id) => { $write(ids, $latest(ids).includes(id) ? $latest(ids).filter((y) => y !== id) : open ? [...$latest(ids), id] : [id]) }'],
  ['a copy of a set changed in place', '(id) => { $write(ids, ((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })($latest(ids))) }', '(id) => { const n = new Set($latest(ids)); n.has(id) ? n.delete(id) : n.add(id); $write(ids, n) }'],
  ['push on a copy, and a spread', '(id) => { const n = [...ids]; n.push(id); $write(ids, n) }', '(id) => { $write(ids, [...ids, id]) }'],
  ['a loop and forEach', '(id) => { for (const x of id) onChange(x) }', '(id) => { id.forEach((y) => { onChange(y) }) }'],
  ['a loop that writes state and leaves', '(id) => { for (const x of id) { if (x > count) { $write(count, x); break } onChange?.(x) } }', '(id) => { for (const x of id) { if (x > count) { $write(count, x); break } onChange?.(x) } }'],
  ['the same loop with other local names', '(id) => { let sum = 0; for (let i = 0; i < id.length; i++) { sum += id[i]; } $write(count, sum) }', '(id) => { let total = 0; for (let k = 0; k < id.length; k++) { total = total + id[k]; } $write(count, total) }'],
  ['a switch that falls through, and ifs', '(id) => { switch (id) { case "a": $write(count, 1); break; case "b": $write(count, 2); default: $write(open, true) } }', '(id) => { if (id === "a") $write(count, 1); else { if (id === "b") $write(count, 2); $write(open, true) } }'],
  ['a call both branches make', '(id) => { id.preventDefault(); if (open) onChange?.(count) }', '(id) => { if (!open) { id.preventDefault(); return; } id.preventDefault(); onChange?.(count) }'],
  ['state that nothing writes stays what it started with', '() => count > 1', '() => count >= 1', 'vue', 'compared'],
  ['a timer that starts an async function as its last act', '() => { setTimeout(async () => { track(7); await save(1); $write(open, true) }, 5) }', '() => { const go = async (v) => { track(v); await save(1); $write(open, true) }; setTimeout(() => { if (!0) void go(7) }, 5) }'],
  ['a chain of promises', '(id) => { fetch(id).then((r) => r.json()).then((d) => $write(count, d.n)) }', '(id) => { fetch(id).then((q) => { return q.json() }).then((data) => { $write(count, data.n) }) }'],
];

/** Pairs that do not, with what the sentence must say. */
const DIFFERENT: [...Row, says: RegExp][] = [
  ['reads its own write', '() => { $write(count, count + 1); onChange?.(count + 1) }', '() => { $write(count, count + 1); onChange?.(count + 1) }', 'vue', 'ignored', /the Vue file reads `count` after changing it; React would still see the old value/],
  ['two plain writes add one in React, two elsewhere', '() => { $write(count, count + 1); $write(count, count + 1) }', '() => { $write(count, count + 1); $write(count, count + 1) }', 'svelte', 'ignored', /the Svelte file reads `count` after changing it/],
  ['?. left out', '() => { root.current?.focus() }', '() => { root.current.focus() }', 'vue', 'ignored', /missing/],
  ['+ is not turned: text joins the other way round', '(id) => { $write(count, count + id) }', '(id) => { $write(count, id + count) }', 'vue', 'ignored', /`count`/],
  ['another member of the answer', '(id) => { fetch(id).then((d) => $write(count, d.n)) }', '(id) => { fetch(id).then((d) => $write(count, d.m)) }', 'vue', 'ignored', /`count`/],
  ['the condition of one branch is lost', '() => { if (open) $write(open, false); else onChange?.(1) }', '() => { $write(open, false); onChange?.(1) }', 'vue', 'ignored', /./],
  ['the callback is called for another value', '() => { onChange?.(step) }', '() => { onChange?.(step + 1) }', 'vue', 'ignored', /React calls `onChange\(step\)` where the Vue file calls `onChange\(step \+ 1\)`/],
  ['a delay changed', '() => { timer.current = setTimeout(() => $write(open, false), 200) }', '() => { timer.current = setTimeout(() => $write(open, false), 300) }', 'vue', 'ignored', /200/],
  ['another value beside a function', '(id) => { track(1, onChange) }', '(id) => { track(2, (...all) => onChange?.(...all)) }', 'vue', 'ignored', /track/],
  ['a loop that writes state and goes on, then reads it', '(id) => { for (const x of id) { if (x > count) { $write(count, x); continue } onChange?.(x) } }', '(id) => { for (const x of id) { if (x > count) { $write(count, x); continue } onChange?.(x) } }', 'vue', 'ignored', /`count`/],
  ['a loop that writes state and reads it each round', '(id) => { for (const x of id) $write(count, count + x) }', '(id) => { for (const x of id) $write(count, count + x) }', 'vue', 'ignored', /`count`/],
  ['what a function gives back', '() => step > 1', '() => step >= 1', 'vue', 'compared', /gives back/],
];

/** Pairs nobody can call the same, though no example of the two alone shows it. */
const OPEN: Row[] = [
  ['a member of an unknown object, read before a call and after it', '(id) => { id.run(); if (id.key === 1) onChange?.(count) }', '(id) => { const key = id.key; id.run(); if (key === 1) onChange?.(count) }'],
  ['a timer that starts an async function and goes on', '() => { setTimeout(async () => { track(7); await save(1); track(8); track(1) }, 5) }', '() => { const go = async (v) => { track(v); await save(1); track(8) }; setTimeout(() => { go(7); track(1) }, 5) }'],
  ['a timer that starts an async function and writes after it', '() => { setTimeout(async () => { await save(1); $write(count, 1); $write(count, 2) }, 5) }', '() => { const go = async () => { await save(1); $write(count, 1) }; setTimeout(() => { go(); $write(count, 2) }, 5) }'],
  ['a timer that starts it with another value', '() => { setTimeout(async () => { track(7); await save(1) }, 5) }', '() => { const go = async (v) => { track(v); await save(1) }; setTimeout(() => go(8), 5) }'],
  ['what a promise is given waits for the async function, or does not', '(id) => { id.then(async () => { await save(1) }).then(onChange) }', '(id) => { const go = async () => { await save(1) }; id.then(() => { go() }).then(onChange) }'],
  ['a timer reads the prop of a later moment', '() => { setTimeout(() => onChange?.(count), 200) }', '() => { setTimeout(() => onChange?.(count), 200) }'],
  ['a function around the one a parent gave', '(id) => { track(id, onChange) }', '(id) => { track(id, (...all) => onChange?.(...all)) }'],
  ['the write moved over the call that could look at it', '(id) => { root.current?.showModal(); $write(open, true); onChange?.(count) }', '(id) => { root.current?.showModal(); onChange?.(count); $write(open, true); eval(id) }'],
];

for (const [what, react, output, source, ends] of SAME) {
  test(`compare, same: ${what}`, () => {
    const r = pair(PARTS, react, output, source, ends);
    assert.equal(r.verdict, 'same', r.reason);
  });
}
for (const [what, react, output, source, ends, says] of DIFFERENT) {
  test(`compare, different: ${what}`, () => {
    const r = pair(PARTS, react, output, source, ends);
    assert.equal(r.verdict, 'differs', r.reason);
    assert.match(r.reason, says);
  });
}
for (const [what, react, output, source, ends] of OPEN) {
  test(`compare, never proved: ${what}`, () => assert.notEqual(pair(PARTS, react, output, source, ends).verdict, 'same'));
}

test('compare: a prop read after a wait is the prop of that moment in Vue, the old one in React', () => {
  const r = pair(PARTS, 'async (id) => { await id(); $write(count, step) }', 'async (id) => { await id(); $write(count, step) }');
  assert.equal(r.verdict, 'differs');
  assert.match(r.reason, /the Vue file reads `step` after waiting, when it may have changed; React keeps the value from before the wait/);
});

test('compare: in Svelte a prop follows the parent at once, in Vue after the turn', () => {
  const code = '(id) => { onChange?.(1); if (step > 2) $write(count, id) }';
  assert.equal(pair(PARTS, code, code, 'vue').verdict, 'same');
  const svelte = pair(PARTS, code, code, 'svelte');
  assert.equal(svelte.verdict, 'differs');
  assert.match(svelte.reason, /`step`/);
});

test('compare: a listener is only removed by the very function that was added', () => {
  const named = '(id) => { const f = () => { $write(open, true) }; window.addEventListener("keydown", f); window.removeEventListener("keydown", f) }';
  const twice = '(id) => { window.addEventListener("keydown", () => { $write(open, true) }); window.removeEventListener("keydown", () => { $write(open, true) }) }';
  assert.equal(pair(PARTS, named, named).verdict, 'same');
  assert.notEqual(pair(PARTS, named, twice).verdict, 'same');
});

test('compare: code with too many ways through ends open, with the reason', () => {
  const asks = Array.from({ length: 12 }, (_, i) => `if (id.a${i}) onChange?.(${i});`).join(' ');
  const r = pair(PARTS, `(id) => { ${asks} }`, `(id) => { ${asks} }`);
  assert.equal(r.verdict, 'open');
  assert.match(r.reason, /more than 400 ways through/);
});
