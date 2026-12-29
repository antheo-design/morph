import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { KIT } from '../native.js';

const needs = KIT ? {} : { skip: 'needs React Native: set MORPH_NATIVE_KIT to a folder that has it in node_modules' };
const COUNT = 40;

/**
 * A UI folder whose parts take one another through its index file, as nearly every real one does: each part of it is
 * reached from each other by very many ways, and looking at all the ways takes for ever.
 */
function folder(last: string): Record<string, string> {
  const name = (i: number): string => `Part${i}`;
  const files: Record<string, string> = {
    'App.tsx': `import { useState } from 'react';
import { ${name(0)}, ${name(COUNT - 1)} } from './ui';
export default function App() {
  const [n, setN] = useState(0);
  return (
    <main>
      <button onClick={() => setN(n + 1)}>More</button>
      <${name(0)} depth={2}>count {n}</${name(0)}>
      <${name(COUNT - 1)} depth={0}>last</${name(COUNT - 1)}>
    </main>
  );
}`,
    'ui/index.ts': Array.from({ length: COUNT }, (_, i) => `export * from './part${i}';`).join('\n'),
  };
  for (let i = 0; i < COUNT; i++) {
    const next = name((i + 1) % COUNT);
    const after = name((i + 7) % COUNT);
    files[`ui/part${i}.tsx`] = `import type { ReactNode } from 'react';
import { ${next}, ${after} } from '.';
export function ${name(i)}({ depth, children }: { depth: number; children?: ReactNode }) {
  if (depth > 0) return <section className="p-2 text-sm"><${next} depth={depth - 1}>{children}</${next}><${after} depth={0}>part ${i}</${after}></section>;
  return ${i === COUNT - 1 ? last : '<p className="font-bold">{children}</p>'};
}`;
  }
  return files;
}

test('forty parts that take one another through an index file are converted in bounded time', { ...needs, timeout: 100_000 }, async () => {
  const out = await toNative(folder('<p className="font-bold">{children}</p>'), 'App.tsx', { webViews: false });
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info'), []);
  const screen = await render(out.files, { entry: 'App.tsx', component: 'default' });
  await screen.press('More');
  assert.match(screen.text(), /count 1/);
  assert.match(screen.text(), /last/);
});

test('and when one of them can only be a web page', { ...needs, timeout: 100_000 }, async () => {
  const out = await toNative(folder('<iframe srcDoc={`<b>${String(depth)}</b>`} title="page" />'), 'App.tsx');
  assert.ok(out.files.some((f) => f.path === 'App.tsx'));
  assert.deepEqual(out.diagnostics.filter((d) => d.severity === 'error'), []);
});
