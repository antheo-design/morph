/**
 * tsconfig `paths` as TypeScript reads them: exact keys (`"@/lib/utils": ["./lib/utils.ts"]`) as well as wildcard ones,
 * relative to `baseUrl` or else to the file that sets them, through `extends`, and the longest matching prefix first.
 * An aliased project file is part of the conversion (an import the output can follow), never a package import that
 * the type check reports as missing (TS2307).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { applyAlias, isAliased, makeProject, resolveLocal } from '../../src/analyzer/deps.js';
import { tempProject } from '../helpers.js';

const UTILS = "export function cn(...parts: (string | false | undefined)[]): string {\n  return parts.filter(Boolean).join(' ');\n}\n";
const BADGE = (from: string): string => `import { cn } from '${from}';\n\nexport default function Badge({ on }: { on: boolean }) {\n  return <i className={cn('badge', on && 'on')}>x</i>;\n}\n`;

test('an exact paths key resolves the project file: the output imports it, no TS2307', async () => {
  const p = tempProject({
    'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "paths": { "@/lib/utils": ["./lib/utils.ts"] } } }\n',
    'lib/utils.ts': UTILS,
    'components/Badge.tsx': BADGE('@/lib/utils'),
  });
  try {
    const project = makeProject(p.file('components/Badge.tsx'));
    assert.equal(resolveLocal(p.file('components/Badge.tsx'), '@/lib/utils', project), p.file('lib/utils.ts'));
    // an exact key is the whole specifier, not a prefix
    assert.equal(applyAlias('@/lib/utils-extra', project), null);
    assert.equal(isAliased('@/lib/utils/x', project), false);
    const r = await compile(p.file('components/Badge.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assert.equal(tr.status, 'clean', `${tr.target}: ${tr.diagnostics.map((d) => d.message).join('\n')}`);
      assert.ok(tr.files.some((f) => /lib[\\/]utils/.test(f.path)), `${tr.target}: ${tr.files.map((f) => f.path).join(', ')}`);
      const main = tr.files.find((f) => /Badge/.test(f.path));
      assert.ok(main && !main.contents.includes("'@/lib/utils'"), `${tr.target}: ${main?.contents}`);
    }
  } finally {
    p.remove();
  }
});

test('paths through extends keep the base of the file that set them; baseUrl wins when set', () => {
  const p = tempProject({
    'config/tsconfig.base.json': '{ "compilerOptions": { "paths": { "~/*": ["../src/*"], "#utils": ["../src/lib/utils.ts"] } } }\n',
    'tsconfig.json': '{ "extends": "./config/tsconfig.base.json", "compilerOptions": { "jsx": "react-jsx" } }\n',
    'src/lib/utils.ts': UTILS,
    'src/ui/Badge.tsx': BADGE('~/lib/utils'),
  });
  try {
    const project = makeProject(p.file('src/ui/Badge.tsx'));
    assert.equal(resolveLocal(p.file('src/ui/Badge.tsx'), '~/lib/utils', project), p.file('src/lib/utils.ts'));
    assert.equal(resolveLocal(p.file('src/ui/Badge.tsx'), '#utils', project), p.file('src/lib/utils.ts'));
  } finally {
    p.remove();
  }
  const q = tempProject({
    'tsconfig.base.json': '{ "compilerOptions": { "baseUrl": "./src", "paths": { "@/*": ["*"], "@/ui/*": ["components/ui/*"] } } }\n',
    'tsconfig.json': '{ "extends": ["./tsconfig.base.json"] }\n',
    'src/lib/utils.ts': UTILS,
    'src/components/ui/Badge.tsx': BADGE('@/lib/utils'),
  });
  try {
    const project = makeProject(q.file('src/components/ui/Badge.tsx'));
    assert.equal(resolveLocal(q.file('src/components/ui/Badge.tsx'), '@/lib/utils', project), q.file('src/lib/utils.ts'));
    // the longest matching prefix decides, whatever the order of the keys
    assert.equal(applyAlias('@/ui/Badge', project), join(q.dir, 'src', 'components', 'ui') + '/Badge');
  } finally {
    q.remove();
  }
});

test('a bare "*" key is not a prefix alias: packages stay packages', () => {
  const p = tempProject({
    'tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "*": ["types/*"] } } }\n',
    'components/Badge.tsx': BADGE('clsx'),
  });
  try {
    const project = makeProject(p.file('components/Badge.tsx'));
    assert.equal(isAliased('clsx', project), false);
  } finally {
    p.remove();
  }
});
