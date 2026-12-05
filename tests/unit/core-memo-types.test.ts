/**
 * A memo's written return type (`useMemo((): Look => …)`) is the derived value's type on every target, so the literals
 * it returns are not widened (`tone: 'loud'` stays the literal a function taking a Look accepts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const LOOK = `import { useMemo } from 'react';
type Look = { tone?: 'loud' | 'soft'; size?: number };
function describe(look: Look): string {
  return (look.tone ?? 'plain') + (look.size ?? 0);
}
export function Badge({ loud, size }: { loud: boolean; size: number }) {
  const changed = useMemo((): Look => {
    const b = size > 10 ? size : undefined;
    return { tone: loud ? 'loud' : undefined, size: b };
  }, [loud, size]);
  return <span>{describe(changed)}</span>;
}
`;

for (const [name, entry, source, check] of [
  ['a memo keeps its written return type', 'Badge.tsx', LOOK, /\(\): Look =>/],
] as const) {
  test(name, async () => {
    const p = tempProject({ [entry]: source });
    try {
      const r = await compile(p.file(entry), { targets: ['vue', 'svelte', 'angular'] });
      for (const tr of r.targets) {
        assert.ok(tr.validated, `${tr.target}: ${tr.diagnostics.map((d) => d.message).join(' | ')}`);
        assert.deepEqual(tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), [], tr.target);
      }
      assert.ok(r.targets.some((tr) => check.test(tr.files.map((f) => f.contents).join('\n'))), r.targets.map((tr) => tr.files.map((f) => f.contents).join('\n')).join('\n----\n'));
    } finally {
      p.remove();
    }
  });
}
