/**
 * Every cleanup React runs is run by every target. An effect written as an expression returns its value, and React runs
 * it on cleanup when it is a function: `() => stop`, `() => (on ? stop : undefined)`, `() => subscribe(fn)`, in
 * useEffect, useLayoutEffect and useInsertionEffect alike. A value React's types say is never a function stays a plain
 * statement. A hook's live argument that an effect adds as a listener is the same function when the cleanup removes it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { Target, TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

async function convert(src: string, target: Target): Promise<{ tr: TargetResult; code: string }> {
  const p = tempProject({ 'Entry.tsx': src });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: [target] });
    const tr = r.targets[0];
    assert.ok(tr, `${target} result`);
    assert.ok(tr.validated, `${target} validated: ${tr.diagnostics.map((d) => d.message).join('\n')}`);
    assert.deepEqual(tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`), [], `${target} diagnostics`);
    return { tr, code: tr.files.filter((f) => f.kind === 'component').map((f) => f.contents).join('\n') };
  } finally {
    p.remove();
  }
}

const SHAPES = `import { useCallback, useEffect, useInsertionEffect, useLayoutEffect, useRef, useState } from 'react';

function on(target: EventTarget, type: string, fn: () => void): () => void {
  target.addEventListener(type, fn);
  return () => target.removeEventListener(type, fn);
}

function note(message: string): void {
  console.log(message);
}

export default function Spin({ active, label }: { active: boolean; label: string }) {
  const id = useRef(0);
  const [n, setN] = useState(0);
  const stop = useCallback(() => cancelAnimationFrame(id.current), []);
  const tick = useCallback(() => setN((v) => v + 1), []);
  useEffect(() => stop, [stop]);
  useEffect(() => (active ? stop : undefined), [active, stop]);
  useLayoutEffect(() => on(window, 'resize', tick), [tick]);
  useInsertionEffect(() => on(document, 'scroll', tick), [tick]);
  useEffect(() => note(label), [label]);
  return <i>{n}</i>;
}
`;

test('an effect that returns a function by name, by a choice or from a call registers it as its cleanup (Vue)', async () => {
  const { code } = await convert(SHAPES, 'vue');
  assert.match(code, /cleanup\d* = stop;/);
  assert.match(code, /const (stop\d+) = active \? stop : undefined;\s*if \(typeof \1 === 'function'\) onCleanup\(\1\);/);
  assert.match(code, /cleanup\d* = on\(window, 'resize', tick\);/);
  assert.match(code, /cleanup\d* = on\(document, 'scroll', tick\);/);
  // every cleanup that is stored is run on unmount
  assert.equal((code.match(/let cleanup\d*/g) ?? []).length, (code.match(/onUnmounted\(\(\) => cleanup\d*\?\.\(\)\)/g) ?? []).length);
  // a call React's types say returns nothing is no cleanup
  assert.match(code, /\(\) => \{\s*note\(label\);\s*\}/);
  assert.doesNotMatch(code, /= note\(label\)/);
});

test('the same shapes return their cleanup from the Svelte effect', async () => {
  const { code } = await convert(SHAPES, 'svelte');
  assert.match(code, /onMount\(\(\) => stop\)/);
  assert.match(code, /untrack\(\(\) => \(active \? stop : undefined\)\)/);
  assert.match(code, /onMount\(\(\) => on\(window, 'resize', tick\)\)/);
  assert.match(code, /onMount\(\(\) => on\(document, 'scroll', tick\)\)/);
  assert.match(code, /untrack\(\(\) => \{\s*note\(label\);\s*\}\)/);
});

test('the same shapes hand their cleanup to Angular\'s destroy and effect cleanup', async () => {
  const { code } = await convert(SHAPES, 'angular');
  assert.match(code, /const cleanup = this\.stop;\s*if \(typeof cleanup === 'function'\) this\.destroyRef\.onDestroy\(cleanup\);/);
  assert.match(code, /const cleanup = active \? this\.stop : undefined;\s*if \(typeof cleanup === 'function'\) onCleanup\(cleanup\);/);
  assert.match(code, /const cleanup = on\(window, 'resize', this\.tick\);\s*if \(typeof cleanup === 'function'\) this\.destroyRef\.onDestroy\(cleanup\);/);
  assert.match(code, /const cleanup = on\(document, 'scroll', this\.tick\);/);
  assert.doesNotMatch(code, /cleanup = note\(/);
});

const LIVE = `import { useEffect, useState } from 'react';

function useResize(onResize: () => void): void {
  useEffect(() => {
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [onResize]);
}

export default function Box() {
  const [w, setW] = useState(0);
  useResize(() => setW(0));
  return <i>{w}</i>;
}
`;

test('a listener a hook adds from its live argument is the one its cleanup removes, on every target', async () => {
  for (const target of ['vue', 'svelte', 'angular'] as const) {
    const { code } = await convert(LIVE, target);
    // the getter builds the caller's arrow each time it is called: the effect calls it once
    assert.match(code, /const onResizeValue = onResize\(\);\s*window\.addEventListener\('resize', onResizeValue\);/, target);
    assert.match(code, /window\.removeEventListener\('resize', onResizeValue\)/, target);
    assert.doesNotMatch(code, /removeEventListener\('resize', onResize\(\)\)/, target);
  }
});
