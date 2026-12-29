import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transform } from 'esbuild';
import { writeReact } from '../../../src/writers/react/index.js';
import { live } from './runs.js';

/**
 * The refs written into an output, called as React 18 calls them and as React 19 does. Both call a ref with the element and,
 * when it is taken off or another function takes its place, with null. Only 19 also calls what the function gave back, and
 * then it leaves out the null.
 */
async function helper<F>(name: 'listen' | 'allRefs'): Promise<F> {
  const code = `import { useRef } from 'react'; export function Sample() { const box = useRef<HTMLDivElement>(null); return <div ref={box} onWheel={(e) => { e.preventDefault(); }}>{String(box)}</div>; }`;
  const written = (await writeReact(live(code))).code!;
  const [own] = new RegExp(`^function ${name}\\([\\s\\S]*?^\\}$`, 'm').exec(written) ?? [];
  assert.ok(own, written);
  const made = await transform(`${own}\nexport default ${name};`, { loader: 'tsx', format: 'esm' });
  return ((await import(`data:text/javascript,${encodeURIComponent(made.code)}`)) as { default: F }).default;
}
type Ref = (element: unknown) => unknown;

/** One element drawn three times, each time with a ref function of its own, and then taken off the page. */
function draw(element: unknown, made: () => Ref, version: 18 | 19): void {
  let leave = (): void => {};
  for (let i = 0; i < 3; i++) {
    leave();
    const ref = made();
    const undo = ref(element);
    leave = version === 19 && typeof undo === 'function' ? (undo as () => void) : () => void ref(null);
  }
  leave();
}

for (const version of [18, 19] as const) {
  test(`React ${version}: a listener put on by a ref is there once, and gone with the element`, async () => {
    const listen = await helper<(event: string, handler: () => void) => Ref>('listen');
    let most = 0;
    const heard = new Set<unknown>();
    const element = { addEventListener: (_: string, h: unknown) => void (heard.add(h), (most = Math.max(most, heard.size))), removeEventListener: (_: string, h: unknown) => void heard.delete(h) };
    draw(element, () => listen('wheel', () => {}), version);
    assert.deepEqual([most, heard.size], [1, 0]);
  });

  test(`React ${version}: several refs of one element are all given it and all let go of it`, async () => {
    const allRefs = await helper<(...refs: unknown[]) => Ref>('allRefs');
    const box = { current: null as unknown };
    const calls: unknown[] = [];
    let on = 0;
    draw('element', () => allRefs(box, undefined, (e: unknown) => void calls.push(e), () => (on++, () => void on--)), version);
    assert.deepEqual([box.current, on], [null, 0]);
    assert.deepEqual(calls, ['element', null, 'element', null, 'element', null]);
  });
}
