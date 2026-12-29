import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type NativeElement } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';

/** Sizes that are a share with points added: `calc(50% - 8px)`. A box around the element makes up for them. */

type Style = Record<string, any>;

async function drawn(source: string | Record<string, string>, props: Record<string, unknown> = {}, isClean = true) {
  const files = typeof source === 'string' ? { 'src.tsx': source } : { 'src.tsx': '', ...source };
  const made = await toNative(files, 'src.tsx', { webViews: false });
  const said = made.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);
  if (isClean) {
    assert.deepEqual(said, []);
    assert.deepEqual(checkNative(made.files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  }
  const screen = await render(made.files, { entry: 'src.tsx', component: 'A', props });
  /** the element with an id, and the box right around it */
  const pair = (id: string): { box: Style; own: Style } => {
    let found: { box: Style; own: Style } | null = null;
    const visit = (elements: readonly (NativeElement | string)[], above: Style): void => {
      for (const one of elements) {
        if (typeof one === 'string') continue;
        if ((one.props as Style)['testID'] === id) found ??= { box: above, own: one.style as Style };
        visit(one.children, one.style as Style);
      }
    };
    visit(screen.tree(), {});
    assert.ok(found, id);
    return found;
  };
  return { screen, said, pair, code: made.text('src.tsx') };
}

/** How large an element comes out in a room of so many points: what is left of its box, and what it reaches over that. */
function comesTo({ box, own }: { box: Style; own: Style }, room: number, axis: 'x' | 'y' = 'x'): { size: number; taken: number } {
  const [size, from, to] = axis === 'x' ? ['width', 'Left', 'Right'] : ['height', 'Top', 'Bottom'];
  const share = (value: unknown): number => (typeof value === 'string' ? (parseFloat(value) / 100) * room : (value as number));
  const wide = Math.min(share(box[size!] ?? '100%'), box[`max${size![0]!.toUpperCase()}${size!.slice(1)}`] === undefined ? Infinity : share(box[`max${size![0]!.toUpperCase()}${size!.slice(1)}`]));
  const sum = (style: Style, name: string): number => [from, to].reduce((all, side) => all + (typeof style[`${name}${side}`] === 'number' ? style[`${name}${side}`] : 0), 0);
  return { size: Math.round(wide - sum(box, 'padding') - sum(own, 'margin')), taken: Math.round(wide + sum(box, 'margin')) };
}

test('a width that is a share less some points, in a row that wraps', needsKit, async () => {
  const { pair, screen } = await drawn(`export function A() { return <div className="flex w-80 flex-wrap gap-4">
    <div data-testid="a" className="h-10 w-[calc(50%-8px)] bg-red-500 p-2">One</div>
    <button data-testid="b" className="h-10 w-[calc(50%-8px)] mr-1">Two</button>
  </div>; }`);
  const a = pair('a');
  assert.deepEqual(comesTo(a, 320), { size: 152, taken: 152 });
  assert.deepEqual([a.box['height'], a.box['backgroundColor'], a.own['backgroundColor'], a.own['padding']], [40, undefined, '#fb2c36', 8]);
  // what it had of a margin is still there: 4 more than its size
  assert.deepEqual(comesTo(pair('b'), 320), { size: 152, taken: 156 });
  assert.ok(screen.get({ role: 'button', name: 'Two' }));
  await screen.unmount();
});

test('a height that is a share and more, and one that hangs on numbers the app has', needsKit, async () => {
  const { pair, screen } = await drawn(`export function A({ n = 2 }: { n?: number }) { return <div className="absolute inset-0">
    <div data-testid="a" style={{ height: 'calc(50% + 4px)' }}><p>One</p></div>
    <div data-testid="b" style={{ width: \`calc(\${100 / n}% - \${n * 2}px)\` }}><p>Two</p></div>
  </div>; }`);
  assert.deepEqual(comesTo(pair('a'), 100, 'y'), { size: 54, taken: 54 });
  assert.deepEqual(comesTo(pair('b'), 300), { size: 146, taken: 146 });
  await screen.update({ n: 3 });
  assert.deepEqual(comesTo(pair('b'), 300), { size: 94, taken: 94 });
  await screen.unmount();
});

test('a widest size, one in the middle, and one that says the width of a dialog', needsKit, async () => {
  const { pair, screen } = await drawn(`export function A() { return <div className="relative h-60 w-80">
    <span data-testid="a" className="absolute left-2.5 top-2.5 max-w-[calc(50%-16px)] bg-black/40 px-2">A caption</span>
    <div data-testid="b" className="absolute left-1/2 w-full max-w-[calc(100%-2rem)] -translate-x-1/2 p-2"><p>Two</p></div>
    <div className="flex flex-col"><div data-testid="c" className="mx-auto w-[calc(50%-20px)]"><p>Three</p></div></div>
  </div>; }`);
  const [a, b, c] = [pair('a'), pair('b'), pair('c')];
  assert.deepEqual([a.box['position'], a.box['left'], a.box['maxWidth'], a.box['width']], ['absolute', 10, '50%', undefined]);
  assert.equal(comesTo(a, 320).size, 144);
  // it moves by half of itself, not of the box around it
  assert.deepEqual([comesTo(b, 320).size, b.box['left'], b.box['transform'], b.own['transform']], [288, '50%', undefined, [{ translateX: '-50%' }]]);
  // as much free on both sides, so that it stays in the middle
  assert.deepEqual([comesTo(c, 320).size, c.box['paddingLeft'], c.box['paddingRight'], c.box['marginHorizontal']], [140, 10, 10, 'auto']);
  await screen.unmount();
});

test('one that is there at times only, a picture, a flex-basis, and one that Motion moves', needsKit, async () => {
  const { pair, screen } = await drawn(`import { motion } from 'motion/react';
export function A({ wide = false }: { wide?: boolean }) { return <div className="flex w-80">
    <div data-testid="a" className={wide ? 'w-full' : 'w-[calc(100%-2rem)]'}><p>One</p></div>
    <img data-testid="b" src="https://example.com/a.png" alt="" className="w-[calc(50%-8px)]" />
    <div data-testid="c" className="shrink-0 basis-[calc(33%-8px)]"><p>Three</p></div>
    <motion.div data-testid="d" className="w-[calc(50%-8px)]" initial={{ opacity: 0 }} animate={{ opacity: 0.5 }} transition={{ duration: 0.1 }}><p>Four</p></motion.div>
  </div>; }`);
  assert.deepEqual(comesTo(pair('a'), 320), { size: 288, taken: 288 });
  await screen.update({ wide: true });
  assert.deepEqual(comesTo(pair('a'), 320), { size: 320, taken: 320 });
  assert.deepEqual([comesTo(pair('b'), 320).size, pair('b').own['width']], [152, '100%']);
  assert.deepEqual([pair('c').box['flexBasis'], pair('c').box['paddingRight'], pair('c').box['marginRight'], pair('c').box['flexShrink'] ?? 0], ['33%', 8, -8, 0]);
  await screen.advance(200);
  assert.deepEqual([comesTo(pair('d'), 320).size, pair('d').own['opacity'], pair('d').box['opacity']], [152, 0.5, undefined]);
  await screen.unmount();
});

test('a size that a class from outside says goes to the box as well', needsKit, async () => {
  const { pair, screen } = await drawn(`import type { ReactNode } from 'react';
function Card({ id, className, children }: { id: string; className?: string; children: ReactNode }) { return <div data-testid={id} className={\`rounded-lg p-2 \${className ?? ''}\`}>{children}</div>; }
export function A() { return <div className="flex w-80"><Card id="a" className="w-[calc(50%-8px)]"><p>One</p></Card><Card id="b" className="w-20"><p>Two</p></Card></div>; }`);
  assert.deepEqual(comesTo(pair('a'), 320), { size: 152, taken: 152 });
  assert.equal(pair('b').box['width'], 80);
  await screen.unmount();
});

test('padding that is not counted in a size, and a size a phone takes as it is', needsKit, async () => {
  const { pair, screen, code } = await drawn({ 'src.tsx': `import './a.css';
export function A() { return <div className="row"><div data-testid="a" className="wide"><p>One</p></div><div data-testid="b" className="most"><p>Two</p></div></div>; }`, 'a.css': `.row { display: flex; width: 320px } .wide { box-sizing: content-box; padding: 0 6px; border: 1px solid red; width: calc(50% - 20px) } .most { width: 50%; max-width: 100px }` });
  // 140 of its own, with the 14 of its padding and its edges around that
  assert.equal(comesTo(pair('a'), 320).size, 154);
  assert.equal(code.match(/<Spared/g)?.length, 1);
  await screen.unmount();
});

test('where no box around it can make up for it, that is said', needsKit, async () => {
  const loss = /it adds points to a share of what is around it/;
  const of = async (inside: string, head = ''): Promise<string> => (await drawn(`${head}export function A({ on }: { on: boolean }) { return <div className="flex w-80" data-on={on}>${inside}</div>; }`, { on: true }, false)).said.join();
  // two sizes with other points, and a change of the size that takes its time
  assert.match(await of('<div className="w-[calc(50%-8px)] min-w-[calc(30%-2px)]"><p>One</p></div>'), loss);
  assert.match(await of('<div className={`transition-all ${on ? "w-[calc(50%-8px)]" : "w-10"}`}><p>One</p></div>'), loss);
  assert.match(await of('<motion.div layout className="w-[calc(50%-8px)]"><p>One</p></motion.div>', `import { motion } from 'motion/react';\n`), loss);
});
