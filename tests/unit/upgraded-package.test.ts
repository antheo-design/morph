/** A process that lives long (the MCP server, an editor's session) sees the packages as they are, not as they first were. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { compile } from '../../src/index.js';
import type { WebTarget } from '../../src/types.js';
import { tempProject } from '../helpers.js';

const WEB: WebTarget[] = ['vue', 'svelte', 'angular'];

test('a package upgraded between two conversions of one process is read as it is now', { timeout: 240_000 }, async () => {
  const lib = (name: string): string => `export declare const ${name}: string;\n`;
  const tag = (name: string): string => `import { ${name} } from 'foo-lib';
export function Tag({ text }: { text: string }) {
  const shown = ${name}.toUpperCase();
  return <span title={text}>{shown}</span>;
}
`;
  const p = tempProject({
    'package.json': '{ "name": "app", "private": true, "dependencies": { "foo-lib": "*" } }\n',
    'node_modules/foo-lib/package.json': '{ "name": "foo-lib", "version": "1.0.0", "types": "index.d.ts", "main": "index.js" }\n',
    'node_modules/foo-lib/index.js': 'export {};\n',
    'node_modules/foo-lib/index.d.ts': lib('oldName'),
    'Tag.tsx': tag('oldName'),
  });
  const problems = async (): Promise<string[]> => {
    const r = await compile(p.file('Tag.tsx'), { targets: WEB });
    return r.targets.flatMap((tr) => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${tr.target}: ${d.code}: ${d.message}`));
  };
  try {
    const before = await problems();
    assert.ok(!before.some((m) => m.includes('oldName')), before.join('\n'));
    writeFileSync(p.file('node_modules/foo-lib/index.d.ts'), lib('newerName'));
    // the source still names what the upgraded package no longer has: every target that type-checks says so
    const stale = await problems();
    for (const target of WEB) assert.ok(stale.some((m) => m.startsWith(target) && m.includes('oldName')), `${target}: ${stale.join('\n')}`);
    writeFileSync(p.file('Tag.tsx'), tag('newerName'));
    assert.deepEqual(await problems(), before);
  } finally {
    p.remove();
  }
});
