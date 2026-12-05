/**
 * A Vue render piece (`{active && (() => { … })()}`) whose closures read a name the enclosing v-if narrowed: the name is
 * read once at the top of the piece into a const (`const activeNow = active.value`), the guard and the body read the
 * const, so the closures keep the narrowing and see this render's value, as React's closures see that render's const.
 * Compiled by the real @vue/compiler-sfc and the strict type check inside `compile`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function vue(code: string): Promise<TargetResult> {
  const proj = tempProject({ 'Entry.tsx': code });
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets: ['vue'] });
    const out = r.targets[0];
    assert.ok(out);
    return out;
  } finally {
    proj.remove();
  }
}

const problems = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.code}: ${d.message}`);

test('a closure in a piece reads the narrowed state through a const read at the top', async () => {
  const r = await vue(`import { useState } from 'react';
type Point = { id: string; x: number };
const POINTS: Point[] = [{ id: 'a', x: 1 }, { id: 'b', x: 2 }, { id: 'c', x: 3 }];
export default function Points() {
  const [active, setActive] = useState<Point | null>(null);
  const [log, setLog] = useState('');
  return (
    <div>
      {POINTS.map((p) => <button key={p.id} type="button" onClick={() => setActive(p)}>{p.id}</button>)}
      {active && (() => {
        const at = POINTS.findIndex((p) => p.id === active.id);
        return <button type="button" onClick={() => { setLog(active.id + at); setActive(null); }}>drop {active.id}</button>;
      })()}
      <output>{log}</output>
    </div>
  );
}
`);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = r.files.find((f) => f.path.endsWith('Points.vue'))?.contents ?? '';
  assert.match(out, /const activeNow = active\.value;/);
  assert.match(out, /if \(!activeNow\) return null;/);
  assert.match(out, /setLog|log\.value = activeNow\.id \+ at/);
  assert.match(out, /<component :is="renderBlock\(\)" \/>/);
});

test('a piece that declares the narrowed name itself stays refused', async () => {
  const r = await vue(`import { useState } from 'react';
type Point = { id: string };
export default function Points({ points }: { points: Point[] }) {
  const [active, setActive] = useState<Point | null>(null);
  return (
    <div>
      <button type="button" onClick={() => setActive(points[0] ?? null)}>pick</button>
      {active && (() => {
        const list = points.map((active) => <i key={active.id}>{active.id}</i>);
        return <p onClick={() => setActive(active)}>{list}</p>;
      })()}
    </div>
  );
}
`);
  assert.ok(r.diagnostics.some((d) => d.severity === 'error' && d.code === 'jsx-in-expression'), problems(r).join('\n'));
});
