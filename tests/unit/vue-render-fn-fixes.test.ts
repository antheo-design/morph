/**
 * Two Vue faults the browser found once render functions made their files convert (both compiled by the real
 * @vue/compiler-sfc and the strict type check inside `compile`):
 * - a hook that returns a tuple computed from a live argument (`[value === undefined ? own : value, set] as const`)
 *   returned a computed of the whole tuple, which a caller's `const [page, setPage] = useValue(…)` cannot destructure;
 * - a value computed from a prop that may hold markup (`const picture = isPerState(art) ? art[key] : art`) was printed
 *   as text, so a functional component showed its source.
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

test('a hook returning a tuple that reads a live argument returns each member, so a caller can destructure it', async () => {
  const r = await vue(`import { useState } from 'react';
function useValue<T>(value: T | undefined, initial: T, onChange?: (v: T) => void) {
  const [own, setOwn] = useState(initial);
  const set = (v: T) => {
    if (value === undefined) setOwn(v);
    onChange?.(v);
  };
  return [value === undefined ? own : value, set] as const;
}
export default function Pager({ page: pageIn, onPageChange }: { page?: number; onPageChange?: (p: number) => void }) {
  const [page, setPage] = useValue(pageIn, 1, onPageChange);
  return <button type="button" onClick={() => setPage(page + 1)}>page {page}</button>;
}
`);
  assert.deepEqual(problems(r), []);
  assert.equal(r.status, 'clean');
  assertAllCompile('vue', r.files);
  const out = r.files.find((f) => f.path.endsWith('Pager.vue'))?.contents ?? '';
  assert.match(out, /return \[computed\(\(\) => (\w+)\.value\[0\]\), \1\.value\[1\]\] as const;/);
  assert.match(out, /const \[page, setPage\] = useValue\(/);
});

test('a value computed from a prop that may hold markup renders as markup, never as its source text', async () => {
  const r = await vue(`import type { ReactNode } from 'react';
const isPerState = (art: ReactNode | Record<string, ReactNode>): art is Record<string, ReactNode> =>
  !!art && typeof art === 'object' && !('$$typeof' in art) && !Array.isArray(art);
export function Card({ art, open }: { art?: ReactNode | Record<string, ReactNode>; open?: string }) {
  const key = open && art && isPerState(art) && art[open] ? open : 'closed';
  const picture = art && isPerState(art) ? art[key] : art;
  return <div className="card">{picture}</div>;
}
`);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = r.files.find((f) => f.path.endsWith('Card.vue'))?.contents ?? '';
  assert.match(out, /<component :is="picture" v-if="typeof picture === 'function'" \/><template v-else>\{\{ picture \}\}<\/template>/);
});
