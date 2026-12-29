import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import type { FormSource } from '../../src/form/types.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(23);

/** A component with some steps of its own; the button changes every piece of state, so none of it stands still. */
const whole = (parts: string): string => `
  component C({ n, on, options, onTick }: { n: number; on: boolean; options: { delay: number }; onTick?: (v: number) => void })
  cell count = 0
  cell open = false
  cell size = 0
  element root
  box timer = null
  box calls = 0
${parts
  .trim()
  .split('\n')
  .map((l) => `  ${l.trim()}`)
  .join('\n')}
  view <div ref={root} data-size={size} data-open={open}><button on:click={() => { $write(count, $latest(count) + 1); $write(open, !$latest(open)) }}>{count}</button></div>`;

const report = (react: string, output = react, source: FormSource = 'vue'): ProofReport => prove([unit('react', whole(react))], [unit(source, whole(output))])[0]!;

type Row = [what: string, react: string, output?: string, source?: FormSource];

const SAME: Row[] = [
  ['nothing left out of the list, so every run finds the same values', 'effect after [n, count] { document.title = `${n} ${count}` }'],
  ['a timer that is stopped before what it reads changes', 'effect after [count, onTick] { const t = setTimeout(() => onTick?.(count), 100); return () => clearTimeout(t) }'],
  ['an updater reads nothing old, so it may run for as long as it likes', 'effect after mount { const t = setInterval(() => $write(count, $latest(count) + 1), 1000); return () => clearInterval(t) }', 'effect after mount { const t = setInterval(() => $write(count, count + 1), 1000); return () => clearInterval(t) }'],
  ['two effects, matched by what they do and not by where they stand', 'effect after [n] { $write(size, n) }\neffect after [on] { if (on) $write(open, true) }', 'effect after [on] { if (on) $write(open, true) }\neffect after [n] { $write(size, n) }'],
  ['the function of the effect is named first', 'effect after [on] { if (!on) return; const f = () => $write(open, false); window.addEventListener("blur", f); return () => window.removeEventListener("blur", f) }', 'effect after [on] { function close() { $write(open, false) } if (on) { window.addEventListener("blur", close); return () => window.removeEventListener("blur", close) } }'],
  ['a run that stops by itself when nothing is to be done', 'effect after [on, n] { if (on) document.title = `${n}` }', 'effect after [on, n] { if (!on) return; document.title = `${n}` }'],
  ['a member of a prop as the dependency', 'effect after [options.delay] { const t = setTimeout(() => $write(open, true), options.delay); return () => clearTimeout(t) }', 'effect after [options.delay] { const d = options.delay; const t = setTimeout(() => $write(open, true), d); return () => clearTimeout(t) }'],
  ['the locals of an effect are shared by the functions inside', 'effect after mount { let t; const go = () => { t = setTimeout(go, 50) }; go(); return () => clearTimeout(t) }', 'effect after mount { let id; const next = () => { id = window.setTimeout(next, 50) }; next(); return () => window.clearTimeout(id) }'],
  ['work done on each side of a wait, with the old run marked as stale', 'effect after [n] { let old = false; const go = async () => { const r = await fetch(`/a/${n}`); if (!old) $write(size, r.status) }; go(); return () => { old = true } }'],
  ['one that watches by reading and calls the browser, which reads no state', 'effect after [n] { window.scrollTo(0, n) }', 'effect after tracked { window.scrollTo(0, n) }', 'svelte'],
  ['an effect that watches by reading', 'effect after [n, count] { document.title = `${n}/${count}` }', 'effect after tracked { document.title = `${n}/${count}` }', 'svelte'],
];

const NOT_SAME: [...Row, says: RegExp][] = [
  ['a timer that outlives the value it reads: React keeps the first count, the output reads the newest', 'effect after mount { const t = setInterval(() => onTick?.(count), 1000); return () => clearInterval(t) }', undefined, 'vue', /./],
  ['the list of the output leaves one out', 'effect after [n, count] { document.title = `${n} ${count}` }', 'effect after [n] { document.title = `${n} ${count}` }', 'vue', /count/],
  ['the list of the output has one too many', 'effect after [n] { $write(calls, 1); onTick?.(n) }'.replace('$write(calls, 1)', 'calls.current += 1'), 'effect after [n, count] { calls.current += 1; onTick?.(n) }', 'vue', /count/],
  ['an object made again on every render makes React run every time', 'derived all = { n }\neffect after [all] { onTick?.(all.n) }', 'memo all = { n }\neffect after [all] { onTick?.(all.n) }', 'vue', /./],
  ['a function made again on every render does too', 'function f = () => onTick?.(n)\neffect after [f] { const t = setInterval(f, 1000); return () => clearInterval(t) }', undefined, 'vue', /./],
  ['no cleanup', 'effect after [on] { const t = setTimeout(() => $write(open, on), 100); return () => clearTimeout(t) }', 'effect after [on] { setTimeout(() => $write(open, on), 100) }', 'vue', /./],
  ['the cleanup stops another timer', 'effect after [on] { timer.current = 7; const t = setTimeout(() => $write(open, on), 100); return () => clearTimeout(t) }', 'effect after [on] { timer.current = 7; const t = setTimeout(() => $write(open, on), 100); return () => clearTimeout(timer.current) }', 'vue', /./],
  ['the cleanup reads what is there by then: a ref may hold another element', 'effect after [n] { const el = root.current; el?.classList.add("in"); return () => el?.classList.remove("in") }', 'effect after [n] { root.current?.classList.add("in"); return () => root.current?.classList.remove("in") }', 'vue', /./],
  ['once is not every time', 'effect after every { calls.current += 1 }', 'effect after mount { calls.current += 1 }', 'vue', /./],
  ['measured after the page showed', 'effect before [n] { $write(size, root.current.offsetWidth) }', 'effect after [n] { $write(size, root.current.offsetWidth) }', 'vue', /./],
  ['an answer that comes late is stored whatever happened since', 'effect after [n] { let old = false; const go = async () => { const r = await fetch(`/a/${n}`); if (!old) $write(size, r.status) }; go(); return () => { old = true } }', 'effect after [n] { const go = async () => { const r = await fetch(`/a/${n}`); $write(size, r.status) }; go() }', 'vue', /./],
  ['two effects that both call the parent, in the other order', 'effect after [n] { onTick?.(n) }\neffect after [on] { onTick?.(on ? 1 : 0) }', 'effect after [on] { onTick?.(on ? 1 : 0) }\neffect after [n] { onTick?.(n) }', 'vue', /./],
  ['a value read after a wait is not watched', 'effect after [n, count] { fetch("/a").then(() => $write(size, count)); document.title = `${n}` }', 'effect after tracked { document.title = `${n}`; fetch("/a").then(() => $write(size, count)) }', 'svelte', /./],
  ['a function of the parent that is called while reads are followed: the parent state it reads runs the effect again', 'effect after [n, onTick] { onTick?.(n) }', 'effect after tracked { onTick?.(n) }', 'svelte', /calls `onTick` while it follows/],
  ['the same in Vue, where only one way calls it', 'effect after [on, n, onTick] { if (on) onTick?.(n) }', 'effect after tracked { if (on) onTick?.(n) }', 'vue', /calls `onTick` while it follows/],
  ['an effect the output has on top', 'effect after [n] { document.title = `${n}` }', 'effect after [n] { document.title = `${n}` }\neffect after [on] { document.body.hidden = on }', 'vue', /./],
];

for (const [what, react, output, source] of SAME) {
  test(`effects, same: ${what}`, () => {
    const r = report(react, output, source);
    assert.equal(r.verdict, 'proved', told(r));
  });
}
for (const [what, react, output, source, says] of NOT_SAME) {
  test(`effects, not proved: ${what}`, () => {
    const r = report(react, output, source);
    assert.notEqual(r.verdict, 'proved', told(r));
    const rows = r.obligations.filter((o) => o.verdict !== 'proved');
    assert.ok(rows.every((o) => o.about === 'effects'), told(r));
    assert.ok(rows.some((o) => says.test(o.reason ?? '')), told(r));
  });
}

test('effects: what differs is said for whoever has to fix it, with both places', () => {
  const r = report('effect after [n, count] { document.title = `${n} ${count}` }', 'effect after [n] { document.title = `${n} ${count}` }');
  const o = r.obligations.find((x) => x.id === 'C/effects/0/runs')!;
  assert.equal(o.verdict, 'differs');
  assert.match(o.reason!, /React runs this effect again when `count` changes; the Vue file does not/);
  assert.equal(o.react?.file, 'Component.tsx');
  assert.equal(o.output?.file, 'Component.vue');
});

test('effects: before the page shows the change and after it are one moment only to code that does not look', () => {
  const late = (code: string, first = ''): ProofReport => report(`${first}effect after [n] { ${code} }`, `${first}effect render [n] { ${code} }`);
  const called = late('onTick?.(n)');
  assert.equal(called.verdict, 'proved', told(called));
  assert.ok(called.outside.some((s) => /`onTick` does not look at the page while it runs/.test(s)), called.outside.join('\n'));
  assert.ok(!report('effect after [n] { onTick?.(n) }').outside.some((s) => /look at the page/.test(s)));
  for (const looks of ['root.current?.focus()', 'document.title = `${n}`', 'const el = root; el.current?.focus()']) assert.notEqual(late(looks).verdict, 'proved', looks);
  // a ref that was handed to a hook may hold an element
  const hook = (when: string): string => `\n  hook-def useFocus(target, on: boolean)\n  effect ${when} [on] { if (on) target.current?.focus() }`;
  const [r] = prove([unit('react', hook('after'))], [unit('vue', hook('render'))]);
  assert.equal(r!.verdict, 'open', told(r!));
  assert.match(told(r!), /it looks at the page/);
});

// ---- what a cleanup is known to stop ----
// Vue reads `count` when the callback runs. That is the value of React's render only while the effect was not cleaned up.

const again = (then: string, stop: string, first = 'go()', before = 'let t'): string => `effect after [count] { ${before}; const go = () => { document.title = \`\${count}\`; ${then} }; ${first}; return () => { ${stop} } }`;

const STOPPED: [what: string, code: string][] = [
  ['a timer that starts itself again', again('t = setTimeout(go, 50)', 'clearTimeout(t)')],
  ['a frame loop, started by a frame', again('t = requestAnimationFrame(go)', 'cancelAnimationFrame(t)', 't = requestAnimationFrame(go)')],
  ['the id is asked for first', again('t = setTimeout(go, 50)', 'if (t !== null) clearTimeout(t)', 'go()', 'let t = null')],
  ['the next one is only started sometimes', again('if (count > 2) t = setTimeout(go, 50)', 'if (t) { window.clearTimeout(t) }', 'if (n > 2) t = setTimeout(go, 9)')],
  ['the id is kept in a ref of the component', again('timer.current = setTimeout(go, 50)', 'clearTimeout(timer.current); timer.current = null', 'go()', 'const x = 1').replace('const x = 1; ', '')],
  ['two that take turns', 'effect after [count] { let t; const a = () => { document.title = `${count}`; t = setTimeout(b, 5) }; const b = () => { document.title = `${-count}`; t = setTimeout(a, 9) }; t = setTimeout(a, 9); return () => clearTimeout(t) }'],
  ['a flag, where each run starts the next', again('setTimeout(go, 50)', 'stopped = true', 'go()', 'let stopped = false').replace('=> { document', '=> { if (stopped) return; document')],
  ['a flag that says it is still alive', 'effect after [count] { let alive = true; const go = async () => { const r = await fetch("/a"); if (alive) $write(size, r.status + count) }; go(); return () => { alive = false } }'],
  ['a flag asked after every wait', 'effect after [count] { let off = false; (async () => { const r = await fetch("/a"); if (off) return; const x = await r.json(); if (off) return; $write(size, x + count) })(); return () => { off = true } }'],
  ['a flag and a timer in one cleanup', 'effect after [count] { let off = false; const t = setTimeout(() => { fetch("/a").then((r) => { if (!off) $write(size, r.status + count) }) }, 9); return () => { off = true; clearTimeout(t) } }'],
];

const NOT_STOPPED: [what: string, code: string][] = [
  ['two are started at first and only one id is kept', again('t = setTimeout(go, 50)', 'clearTimeout(t)', 'go(); go()')],
  ['every run starts two', again('t = setTimeout(go, 50); t = setTimeout(go, 90)', 'clearTimeout(t)')],
  ['every run starts one for each item', again('[1, 2].forEach(() => { t = setTimeout(go, 50) })', 'clearTimeout(t)')],
  ['somebody else starts it too', again('t = setTimeout(go, 50)', 'clearTimeout(t)', 'go(); window.addEventListener("focus", go)')],
  ['the id is forgotten while one waits', again('t = setTimeout(go, 50); t = 0', 'clearTimeout(t)')],
  ['the id is forgotten before it is used', again('t = setTimeout(go, 50)', 't = 0; clearTimeout(t)')],
  ['cleared only sometimes', again('t = setTimeout(go, 50)', 'if (on) clearTimeout(t)')],
  ['cleared unless the id is some number', again('t = setTimeout(go, 50)', 'if (t !== 7) clearTimeout(t)')],
  ['cleared after something that may fail', again('t = setTimeout(go, 50)', 'root.current.focus(); clearTimeout(t)')],
  ['cleared with the function for frames', again('t = setTimeout(go, 50)', 'cancelAnimationFrame(t)')],
  ['cleared with a function of its own', again('t = setTimeout(go, 50)', 'clearTimeout(t)', 'go()', 'let t; const clearTimeout = (x) => {}')],
  ['a repeating timer that starts another one', again('t = setInterval(go, 50)', 'clearInterval(t)')],
  ['a run that leaves without a cleanup, after it declared the id', again('t = setTimeout(go, 50)', 'clearTimeout(t)', 'let t = setTimeout(go, 50); if (on) return', 'const x = 1')],
  ['the id is written over in a pattern', again('t = setTimeout(go, 50); [t] = [n]', 'clearTimeout(t)')],
  ['a run that leaves without a cleanup', again('t = setTimeout(go, 50)', 'clearTimeout(t)', 'go(); if (on) return')],
  ['an async callback starts the next one after the cleanup', again('', 'clearTimeout(t)').replace('() => { document', 'async () => { await fetch("/a"); document').replace('; }; go()', '; t = setTimeout(go, 50) }; go()')],
  ['the ref is written by a handler as well', `${again('timer.current = setTimeout(go, 50)', 'clearTimeout(timer.current)', 'go()', 'const x = 1')}\nfunction other = () => { timer.current = 0 }\neffect after [n] { window.addEventListener("blur", other); return () => window.removeEventListener("blur", other) }`],
  ['a flag the callback writes too', again('setTimeout(go, 50); stopped = n > 1', 'stopped = true', 'go()', 'let stopped = false').replace('=> { document', '=> { if (stopped) return; document')],
  ['a flag that is only written sometimes', again('setTimeout(go, 50)', 'if (on) stopped = true', 'go()', 'let stopped = false').replace('=> { document', '=> { if (stopped) return; document')],
  ['a flag the cleanup leaves as it is', again('setTimeout(go, 50)', 'stopped = false', 'go()', 'let stopped = false').replace('=> { document', '=> { if (stopped) return; document')],
  ['a flag asked the wrong way round', again('setTimeout(go, 50)', 'stopped = true', 'setTimeout(go, 50)', 'let stopped = false').replace('=> { document', '=> { if (!stopped) return; document')],
  ['a flag asked before the wait and not after it', 'effect after [count] { let off = false; (async () => { if (off) return; const r = await fetch("/a"); $write(size, r.status + count) })(); return () => { off = true } }'],
  ['a flag asked before the last wait only', 'effect after [count] { let off = false; (async () => { const r = await fetch("/a"); if (off) return; const x = await r.json(); $write(size, x + count) })(); return () => { off = true } }'],
];

for (const [what, code] of STOPPED) {
  test(`effects, the cleanup stops it: ${what}`, () => {
    const r = report(code);
    assert.equal(r.verdict, 'proved', told(r));
  });
}
for (const [what, code] of NOT_STOPPED) {
  test(`effects, the cleanup may not stop it: ${what}`, () => {
    const r = report(code);
    assert.notEqual(r.verdict, 'proved', told(r));
    assert.ok(r.obligations.filter((o) => o.verdict !== 'proved').every((o) => o.about === 'effects'), told(r));
  });
}

/** The loop as a function of the component, kept for this effect alone. */
const draws = (body: string, start = 'timer.current = requestAnimationFrame(draw)', more = ''): string =>
  `function draw [count, n] = () => { document.title = \`\${count}\`; ${body} }\n${more}effect after [draw, n] { ${start}; return () => { if (timer.current !== null) cancelAnimationFrame(timer.current) } }`;

/** Vue has no function that is a new one: its list has the values the function follows. */
const inVue = (code: string): string => code.replace(/effect after \[draw[^\]]*\]/, 'effect after [count, n]');

const OWN_LOOPS: [what: string, code: string][] = [
  ['a loop of frames that is a function of the component', draws('timer.current = requestAnimationFrame(draw)')],
  ['one that puts something else in place of the id before it goes on', draws('timer.current = n > 3 ? null : timer.current; if (n > 3) timer.current = requestAnimationFrame(draw)', 'if (n > 9) return; timer.current = null; timer.current = requestAnimationFrame(draw)')],
  ['two functions of the component, one started by the other', `function tick [count] = () => { document.title = \`\${count}\` }\n${draws('timer.current = requestAnimationFrame(tick)').replace('[draw, n]', '[draw, tick, n]')}`],
];

const LOOSE_LOOPS: [what: string, code: string][] = [
  ['a loop of the component that something else starts as well', draws('timer.current = requestAnimationFrame(draw)', undefined, 'function other = () => draw()\neffect after every { window.addEventListener("blur", other); return () => window.removeEventListener("blur", other) }\n')],
  ['a loop of the component that forgets the id of the next one', draws('if (n > 3) timer.current = requestAnimationFrame(draw); timer.current = n > 5 ? null : timer.current')],
  ['an effect that forgets the id of the first one', draws('timer.current = requestAnimationFrame(draw)', 'draw(); timer.current = n > 5 ? null : timer.current')],
  ['a loop of the component whose id is written by another function', draws('timer.current = requestAnimationFrame(draw)', undefined, 'effect after [n] { timer.current = n }\n')],
];

for (const [what, code] of OWN_LOOPS) {
  test(`effects, the cleanup stops it: ${what}`, () => {
    const r = report(code, inVue(code));
    assert.equal(r.verdict, 'proved', told(r));
  });
}
for (const [what, code] of LOOSE_LOOPS) {
  test(`effects, the cleanup may not stop it: ${what}`, () => {
    const r = report(code, inVue(code));
    assert.notEqual(r.verdict, 'proved', told(r));
    assert.ok(r.obligations.some((o) => /effects\/\d+$/.test(o.id) && o.verdict !== 'proved'), told(r));
  });
}

test('effects: what the cleanup might stop after all is not called a difference', () => {
  const r = report('effect after [n] { const c = new AbortController(); const go = async () => { await fetch("/a", { signal: c.signal }); $write(size, n) }; go(); return () => c.abort() }');
  assert.equal(r.verdict, 'open', told(r));
  assert.match(told(r), /cannot tell whether the cleanup of this effect always stops/);
  // without a cleanup nothing can stop it, and the same code is different for sure
  const bare = report('effect after [n] { const go = async () => { await fetch("/a"); $write(size, n) }; go() }');
  assert.equal(bare.verdict, 'differs', told(bare));
});

test('effects: what a call may change at once is not what it was, stopped or not', () => {
  // a Svelte parent changes `n` while `onTick` runs, long before the effect is cleaned up
  const late = 'effect after [n, onTick] { const t = setTimeout(() => { onTick?.(n); document.title = `${n}` }, 9); return () => clearTimeout(t) }';
  assert.equal(report(late, late, 'vue').verdict, 'proved');
  assert.equal(report(late, late, 'svelte').verdict, 'differs');
  // a computed value follows a write at once
  const twice = (kind: string): string => `${kind} twice = count * 2\neffect after [twice] { const t = setTimeout(() => { $write(count, 5); document.title = \`\${twice}\` }, 9); return () => clearTimeout(t) }`;
  assert.equal(report(twice('derived'), twice('memo')).verdict, 'differs');
  const before = (kind: string): string => twice(kind).replace(/(\$write\(count, 5\)); (document.title = `\$\{twice\}`)/, '$2; $1');
  assert.equal(report(before('derived'), before('memo')).verdict, 'proved', told(report(before('derived'), before('memo'))));
});
