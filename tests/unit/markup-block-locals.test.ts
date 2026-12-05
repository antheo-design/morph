/**
 * A memo that computes values and returns markup (`const cells = useMemo(() => { const sorted = …; const top = …;
 * return values.map(…) })`) is opened: its values become the component's own, and they follow the props they read
 * (computed in Vue, read with `.value` in script code; `$derived` in Svelte). They used to be computed once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const SRC = `import { useMemo, useState } from 'react';

export default function Cells({ values, unit }: { values: number[]; unit: string }) {
  const [hover, setHover] = useState(-1);
  const cells = useMemo(() => {
    const sorted = [...values].sort((a, b) => a - b);
    const top = sorted[sorted.length - 1] ?? 0;
    return values.map((v, i) => <button key={i} type="button" data-top={v === top ? '' : undefined} aria-label={\`\${v} \${unit}\`} onFocus={() => setHover(i)} />);
  }, [values, unit]);
  return <div data-hover={hover}>{cells}</div>;
}
`;

test('the values of an opened markup memo follow the props they read', async () => {
  const p = tempProject({ 'Entry.tsx': SRC });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, tr.target);
      assert.deepEqual(tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), [], tr.target);
    }
    const vue = r.targets.find((x) => x.target === 'vue')?.files.map((f) => f.contents).join('\n') ?? '';
    assert.match(vue, /const sorted = computed\(\(\) => \[\.\.\.values\]\.sort/);
    assert.match(vue, /const top = computed\(\(\) => sorted\.value\[sorted\.value\.length - 1\] \?\? 0\);/);
    const svelte = r.targets.find((x) => x.target === 'svelte')?.files.map((f) => f.contents).join('\n') ?? '';
    assert.match(svelte, /const top = \$derived\(sorted\[sorted\.length - 1\] \?\? 0\);/);
  } finally {
    p.remove();
  }
});
