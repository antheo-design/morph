import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import { playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

/**
 * An output may move the code of an effect or a handler into a function of its file, which the React file does not have.
 * What such a function does is what its caller does: these pairs are about what is easy to lose on the way in and out of
 * it, and about what a loop or a callback changes through a function it calls.
 */
playWhatIsProved(1);

const SIDES = ['vue', 'svelte'] as const;
const both = (react: string, output: string): ProofReport[] => SIDES.map((source) => prove([unit('react', react)], [unit(source, output)])[0]!);
function are(verdict: ProofReport['verdict'], react: string, output: string): void {
  for (const r of both(react, output)) assert.equal(r.verdict, verdict, told(r));
}
/** What a loop or a later round holds has no example, so a difference in there may be left open. */
function areNotProved(react: string, output: string): void {
  for (const r of both(react, output)) assert.notEqual(r.verdict, 'proved', told(r));
}

// ---- a helper runs for the component that calls it ----

/** `onPick` is somebody else's code, and can call the `reset` this component gave away before it returns. */
const picks = (helper: string, handler: string): string => `${helper}
  component A({ onPick, onLog }: { onPick: (n: number) => void; onLog: (n: number) => void })
  cell n: number = 0
  expose { reset() { $write(n, 0) } }
  view <b on:click={() => { ${handler} }}>{n}</b>`;
const TELL = '\n  module const tell = (f, x) => { f(x) }';

test('a function of the parent that a helper calls can change the state, as when the component calls it', () => {
  are('proved', picks('', 'onLog(n); onPick(1)'), picks(TELL, 'onLog(n); tell(onPick, 1)'));
  // after the call React has the value of its render and the other side the newest one
  for (const r of both(picks('', 'onPick(1); onLog(n)'), picks(TELL, 'tell(onPick, 1); onLog(n)'))) {
    assert.equal(r.verdict, 'open');
    assert.match(told(r), /reads `n` after calling `onPick\(1\)`, which may change it; React keeps the value of its render/);
  }
});

test('a loop inside a helper leaves the state of the component as unknown as one in its own code', () => {
  const EACH = '\n  module const each = (f, k) => { for (let i = 0; i < k; i++) { f(i) } }';
  const own = 'for (let i = 0; i < 3; i++) { onPick(i) }';
  are('proved', picks('', own), picks(EACH, 'each(onPick, 3)'));
  are('open', picks('', `${own}; onLog(n)`), picks(EACH, 'each(onPick, 3); onLog(n)'));
  areNotProved(picks('', own), picks(EACH, 'each(onPick, 4)'));
});

// ---- a ref given to a helper inside of an object ----

const MOUNT = (body: string): string => `\n  module const mountA = (element, input) => { const { over, onPick } = input; ${body} }`;
const mounted = (helper: string, effect: string): string => `${helper}
  component A({ onPick }: { onPick: (n: number) => void })
  element el
  box over = 0
  effect after mount { ${effect} }
  view <div ref={el} on:pointerenter={() => { over.current = 1 }}/>`;

test('a ref reached through an object is the ref', () => {
  const effect = (start: string): string => `const at = el.current; if (!at) return; ${start}`;
  const inPlace = (first: string, last: string): string => mounted('', effect(`const go = () => { onPick(${first}); onPick(${last}) }; at.addEventListener('scroll', go)`));
  const helped = (body: string): string => mounted(MOUNT(`const go = () => { ${body} }; element.addEventListener('scroll', go)`), effect('mountA(at, { over, onPick })'));
  const reads = helped('onPick(over.current); onPick(over.current)');
  are('proved', inPlace('over.current', 'over.current'), reads);
  areNotProved(inPlace('over.current', '0'), reads);
  // what is written through the object is what the ref holds from then on
  areNotProved(inPlace('over.current', 'over.current'), helped('onPick(over.current); over.current = 2; onPick(over.current)'));
  areNotProved(inPlace('1', '1'), helped('over.current = 1; onPick(over.current); onPick(1)'));
});

// ---- what a loop changes through a function ----

const sums = (loop: string, done = 'total'): string => `
  component A({ onDone, xs }: { onDone: (n: number) => void; xs: number[] })
  view <b on:click={() => { let total = 0; const add = (x) => { total = total + x }; ${loop} onDone(${done}) }}/>`;

test('a local that only a function called by the loop writes is not what it was before the loop', () => {
  const loop = 'for (const x of xs) { add(x) }';
  are('proved', sums(loop), sums(loop));
  are('differs', sums(loop), sums(loop, '0'));
  areNotProved(sums(loop), sums('for (const x of xs) { add(1) }'));
  const inner = 'for (const x of xs) { for (const y of [x, 2]) { add(y) } }';
  are('proved', sums(inner), sums(inner));
  are('differs', sums(inner), sums(inner, '0'));
});

// ---- functions compared more than once ----

test('a function whose result nobody used the first time is looked at again where somebody does', () => {
  const twice = (gives: string, first = 'setTimeout(f, 10)'): string => `
    component A({ onDone }: { onDone: (f: () => number) => void })
    view <b on:click={() => { const f = () => { return ${gives} }; ${first}; onDone(f) }}/>`.replace(/^ {2}/gm, '');
  are('proved', twice('1'), twice('1'));
  are('differs', twice('1'), twice('2'));
  assert.deepEqual(both(twice('1').replace('; onDone(f)', ''), twice('2').replace('; onDone(f)', '')).map((r) => r.verdict), ['proved', 'proved'], 'a timer throws the result away');
});

const rearms = (body: string, start = 'arm(3)'): string => `
  component A({ ms }: { ms: number })
  cell n: number = 0
  effect after [ms] { let timer = 0; const arm = (left) => { timer = setTimeout(() => { ${body} }, 400) }; ${start}; return () => { clearTimeout(timer) } }
  view <b>{n}</b>`;

test('a callback that calls the function which made it is compared once, when it sees the same again', () => {
  const add = (by: number, again = 'arm(left)'): string => `$write(n, $latest(n) + ${by}); ${again}`;
  are('proved', rearms(add(1)), rearms(add(1)));
  are('differs', rearms(add(1)), rearms(add(2)));
  are('differs', rearms(add(1)), rearms(add(1, '')));
  // the next one sees another value, so what the first one does says nothing of it
  areNotProved(rearms('$write(n, left); arm(left - 1)'), rearms('$write(n, left); arm(left - 2)'));
  areNotProved(rearms('$write(n, left); arm(left)'), rearms('$write(n, left); arm(left + 1)'));
});

// ---- objects of the page a helper is given ----

test('an element a helper is given by its type is one of the page, and anything else may be somebody else\'s', () => {
  const draws = (type: string): string => `\n  module const paint = (at: ${type}) => { at.width = 20; at.height = 10 }`;
  const page = (helper: string, effect: string): string => `${helper}
  component A({ n }: { n: number })
  element el
  effect after [n] { ${effect} }
  view <canvas ref={el}/>`;
  const own = 'el.current.width = 20; el.current.height = 10';
  are('proved', page('', own), page(draws('HTMLCanvasElement'), 'paint(el.current)'));
  are('differs', page('', own), page(draws('HTMLCanvasElement').replace('20', '21'), 'paint(el.current)'));
});

// ---- numbers of pixels ----

const wide = (value: string, type = 'number | string'): string => `
  component A({ size }: { size: ${type} })
  view <i style={{ width: ${value} }}/>`;

test('a number in a style is pixels in React and has to be written out elsewhere, zero in either way', () => {
  are('proved', wide('size'), wide("typeof size === 'number' ? size + 'px' : size"));
  are('proved', wide('size'), wide("typeof size === 'number' ? size === 0 ? String(size) : size + 'px' : size"));
  are('differs', wide('size'), wide("typeof size === 'number' ? size === 1 ? String(size) : size + 'px' : size"));
  are('differs', wide('size'), wide("typeof size === 'number' ? size + 'em' : size"));
});

test('markup that may be a text: zero is shown by React, and left out where the other side asks whether there is any', () => {
  const titled = (type: string, shown: string): string => `
  component A({ title }: { title?: ${type} })
  view <h2>${shown}</h2>`;
  const asks = (what: string): string => `{typeof title === 'function' ? <>{title()}</> : typeof title === 'boolean' ? <></> : ${what} ? <>{title}</> : <></>}`;
  are('proved', titled('ReactNode', '{title}'), titled('ReactNode | string | number | boolean', asks('title !== undefined')));
  are('differs', titled('ReactNode', '{title}'), titled('ReactNode | string | number | boolean', asks('title')));
});
