/**
 * The strict type check finds the packages a project has installed where the project's own code finds them: in the
 * project's node_modules (walking up from the source file), not only in the compiler's. A tiny package that exists only
 * in a temp project's node_modules types the output, and a wrong use of it is still an error.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const PKG = {
  'node_modules/morph-tiny-pkg/package.json': '{ "name": "morph-tiny-pkg", "version": "1.0.0", "type": "module", "main": "index.js", "types": "index.d.ts" }\n',
  'node_modules/morph-tiny-pkg/index.js': 'export function tiny(label) { return label.length; }\n',
  'node_modules/morph-tiny-pkg/index.d.ts': 'export declare function tiny(label: string): number;\n',
};

const typeErrors = (messages: { code: string; message: string }[]): string[] => messages.filter((d) => d.code === 'type-error').map((d) => d.message);

test('a package installed only in the compiled project resolves in the type check (no TS2307)', async () => {
  const p = tempProject({
    ...PKG,
    'components/Size.tsx': "import { tiny } from 'morph-tiny-pkg';\n\nexport default function Size({ label }: { label: string }) {\n  const n: number = tiny(label);\n  return <i>{n}</i>;\n}\n",
  });
  try {
    const r = await compile(p.file('components/Size.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, tr.target);
      assert.deepEqual(typeErrors(tr.diagnostics), [], tr.target);
    }
  } finally {
    p.remove();
  }
});

test('the package\'s own types still check the output: a wrong argument is reported', async () => {
  const p = tempProject({
    ...PKG,
    'components/Size.tsx': "import { tiny } from 'morph-tiny-pkg';\n\nexport default function Size({ count }: { count: number }) {\n  const n = tiny(count);\n  return <i>{n}</i>;\n}\n",
  });
  try {
    const r = await compile(p.file('components/Size.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      const errors = typeErrors(tr.diagnostics);
      assert.ok(errors.some((m) => /TS2345/.test(m)), `${tr.target}: ${errors.join('\n')}`);
      assert.ok(!errors.some((m) => /TS2307/.test(m)), `${tr.target}: ${errors.join('\n')}`);
    }
  } finally {
    p.remove();
  }
});
