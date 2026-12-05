import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { assertAllCompile, tempProject } from '../helpers.js';

test('render statements: a lint no-op is dropped, a loop that finishes a value joins that value', async () => {
  const p = tempProject({
    'Tag.tsx': [
      "const HIDDEN = ['tone', 'size'] as const;",
      'export function Tag({ as: _as, label, ...props }: { as?: string; label: string; tone?: string; size?: number; title?: string }) {',
      '  void _as;',
      '  const rest: Record<string, unknown> = { ...props };',
      '  for (const key of HIDDEN) delete rest[key];',
      '  return <span title={String(rest.title ?? "")}>{label}</span>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Tag.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, `${tr.target}: ${JSON.stringify(tr.diagnostics)}`);
      assertAllCompile(tr.target, tr.files);
      assert.ok(!tr.diagnostics.some((d) => d.code === 'render-statement'), `${tr.target}: ${tr.diagnostics.map((d) => d.code).join(', ')}`);
      const src = tr.files[0]?.contents ?? '';
      assert.doesNotMatch(src, /void _as/, tr.target);
      // the loop runs inside the value it finishes, so it re-runs whenever the props do
      assert.match(src, /for \(const key of HIDDEN\) delete rest\[key\];\s*return rest;/, tr.target);
    }
  } finally {
    p.remove();
  }
});
