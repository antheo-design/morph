/**
 * The Angular compile step resolves the output's package imports from the React project the output came from (its
 * node_modules, its tsconfig `paths`), as they resolve once the files are copied into it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import type { EmittedFile } from '../../src/types.js';
import { tempProject } from '../helpers.js';

const PROJECT = {
  'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "paths": { "#tokens/*": ["./vendor/tokens/*"] } } }\n',
  'node_modules/tiny-tone/package.json': '{ "name": "tiny-tone", "version": "1.0.0", "types": "./index.d.ts", "main": "./index.js" }\n',
  'node_modules/tiny-tone/index.d.ts': 'export type Tone = "soft" | "loud";\nexport declare function toneClass(tone: Tone, base?: string): string;\n',
  'node_modules/tiny-tone/index.js': 'export function toneClass(tone, base = "") { return base + " tone-" + tone; }\n',
  'vendor/tokens/space.d.ts': 'export declare const GAP: number;\n',
  'Entry.tsx': `
import { toneClass, type Tone } from 'tiny-tone';
import { GAP } from '#tokens/space';
export default function Badge({ tone = 'soft', label }: { tone?: Tone; label: string }) {
  return <span className={toneClass(tone, 'badge')} style={{ gap: GAP }}>{label}</span>;
}
`,
};

test('Angular compile: a package installed in the source project resolves from its node_modules and tsconfig paths', async () => {
  const p = tempProject(PROJECT);
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    const code = ng.files.find((f) => f.path === 'entry.ts')?.contents ?? '';
    assert.match(code, /from 'tiny-tone'/);
    assert.match(code, /from '#tokens\/space'/);
    // the compiler's own node_modules has neither: the check finds them only in the project
    const alone = await compileAngular(ng.files);
    assert.ok(alone.problems.some((x) => /Cannot find module 'tiny-tone'/.test(x.message)), alone.problems.map((x) => x.message).join(' | '));
    const { problems } = await compileAngular(ng.files, false, p.dir);
    assert.deepEqual(problems.map((x) => `${x.path}: ${x.message}`), []);
    // the package's own types are read: a misuse is still an error
    const misuse: EmittedFile = { path: 'misuse.ts', contents: "import { toneClass } from 'tiny-tone';\nexport const width: number = toneClass('soft');\n", kind: 'module' };
    const checked = await compileAngular([...ng.files, misuse], false, p.dir);
    assert.deepEqual(checked.problems.map((x) => x.path), ['misuse.ts']);
    assert.match(checked.problems[0]?.message ?? '', /Type 'string' is not assignable to type 'number'/);
  } finally {
    p.remove();
  }
});

test('Angular compile: a type imported and exported again is exported once', async () => {
  const p = tempProject({
    'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx", "strict": true } }\n',
    'prepare.ts': "export type Frame = 'none' | 'card';\n",
    'Entry.tsx': `
import { type Frame } from './prepare';
export type { Frame };
export function Panel({ frame = 'none', label }: { frame?: Frame; label: string }) {
  return <div data-frame={frame}>{label}</div>;
}
`,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    const code = ng.files.find((f) => f.path === 'entry.ts')?.contents ?? '';
    assert.equal(code.match(/export type \{ Frame \}/g)?.length, 1, code);
    const { problems } = await compileAngular(ng.files, false, p.dir);
    assert.deepEqual(problems.map((x) => `${x.path}: ${x.message}`), []);
  } finally {
    p.remove();
  }
});
