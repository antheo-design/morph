/** The type check knows the libraries the compiled project uses: what its source may call, the output may too. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { baseOptions, useProjectLib } from '../../src/typecheck/host.js';

const SOURCE = `
export default function Last({ items }: { items: number[] }) {
  const at = items.findLastIndex((n) => n > 2);
  return <p className="last">{at}</p>;
}
`;

function project(lib: string[] | null): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'morph-test-'));
  const options: Record<string, unknown> = { jsx: 'react-jsx', strict: true };
  if (lib) options['lib'] = lib;
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: options }));
  writeFileSync(join(dir, 'Last.tsx'), SOURCE);
  return { dir, file: join(dir, 'Last.tsx') };
}

test('a project on esnext: an ES2023 call is not reported by the check', async () => {
  const p = project(['dom', 'dom.iterable', 'esnext']);
  try {
    const r = await compile(p.file, { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) assert.ok(!tr.diagnostics.some((d) => d.code === 'type-error'), `${tr.target}: ${tr.diagnostics.map((d) => d.message).join(' | ')}`);
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test('the libraries are the project tsconfig lib, else esnext with the DOM', () => {
  const p = project(['dom', 'es2020']);
  try {
    useProjectLib(p.dir);
    assert.deepEqual(baseOptions().lib, ['lib.dom.d.ts', 'lib.es2020.d.ts']);
    const none = project(null);
    useProjectLib(none.dir);
    assert.deepEqual(baseOptions().lib, ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts']);
    rmSync(none.dir, { recursive: true, force: true });
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});
