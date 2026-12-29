import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WebTarget } from '../../src/types.js';
import { addFromRegistry, type AddResult } from '../../src/index.js';
import { parseRegistryItem, MAX_FILES } from '../../src/registry/item.js';
import { safeRelativePath } from '../../src/registry/paths.js';
import { fetchRegistryText } from '../../src/registry/fetch.js';
import { detectTarget, rewriteImports } from '../../src/registry/add.js';
import { MorphError } from '../../src/utils/errors.js';
import { endlessRedirect, json, shadcnItems, startRegistry } from '../registry-server.js';
import { PACKAGE_ROOT } from '../helpers.js';

// `antheo-morph add` (v0.3 Milestone B). No test reaches an outside host: items come from a local server on 127.0.0.1,
// reachable only through the programmatic, test-only allowLoopback option, or from local files. The SSRF guard itself
// is proved in tests/security/add-registry-ssrf.test.ts.
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');

const refuses = (fn: () => unknown, code: string, pattern?: RegExp): void => {
  assert.throws(fn, (e: Error) => e instanceof MorphError && e.code === code && (!pattern || pattern.test(e.message)));
};
const rejects = async (p: Promise<unknown>, code: string, pattern?: RegExp): Promise<MorphError> => {
  let caught: unknown = null;
  try {
    await p;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof MorphError, `expected MorphError ${code}, got ${String(caught)}`);
  assert.equal(caught.code, code, caught.message);
  if (pattern) assert.match(caught.message, pattern);
  return caught;
};

const item = (extra: Record<string, unknown> = {}): string => JSON.stringify({ name: 'x', type: 'registry:ui', files: [{ path: 'registry/new-york-v4/ui/x.tsx', type: 'registry:ui', content: 'export function X() { return <b>x</b>; }' }], ...extra });

test('registry item parser: fields typed and length-checked, unused fields named, never acted on', () => {
  const ok = parseRegistryItem(item({ dependencies: ['radix-ui', '@radix-ui/react-slot@^1.2', 'motion@12.0.0'], cssVars: { light: {} }, css: {}, tailwind: {}, envVars: { A: 'b' }, docs: 'hello\u001b[2Jworld' }), 'x.json');
  assert.equal(ok.name, 'x');
  assert.equal(ok.files[0]?.path, 'registry/new-york-v4/ui/x.tsx');
  assert.equal(ok.docs, 'hello[2Jworld', 'control characters are removed from printed text');
  assert.equal(ok.notes.length, 4);
  assert.ok(ok.notes.some((n) => /"tailwind" is deprecated/.test(n)));
  refuses(() => parseRegistryItem('[1]', 'a'), 'registry-item');
  refuses(() => parseRegistryItem('{"name":"x"', 'a'), 'registry-json');
  refuses(() => parseRegistryItem(JSON.stringify({ type: 'registry:ui' }), 'a'), 'registry-item', /"name" is required/);
  refuses(() => parseRegistryItem(item({ name: '../evil' }), 'a'), 'registry-item');
  refuses(() => parseRegistryItem(item({ type: 'registry:nope' }), 'a'), 'registry-item', /"type" must be one of/);
  refuses(() => parseRegistryItem(item({ dependencies: ['rm -rf /'] }), 'a'), 'registry-item', /not an npm package name/);
  refuses(() => parseRegistryItem(item({ dependencies: 'radix-ui' }), 'a'), 'registry-item');
  refuses(() => parseRegistryItem(item({ registryDependencies: ['a b'] }), 'a'), 'registry-item');
  refuses(() => parseRegistryItem(item({ files: [{ path: 'a.tsx', type: 'registry:ui' }] }), 'a'), 'registry-item', /"content" must be a string/);
  refuses(() => parseRegistryItem(item({ files: [{ path: 'a.tsx', type: 'registry:font', content: '' }] }), 'a'), 'registry-item');
  refuses(() => parseRegistryItem(item({ files: [{ path: 'p.tsx', type: 'registry:page', content: '' }] }), 'a'), 'registry-item', /needs a "target"/);
  refuses(() => parseRegistryItem(item({ files: [{ path: 'a.tsx', type: 'registry:ui', content: 'x'.repeat(513 * 1024) }] }), 'a'), 'input-too-large');
  const many = Array.from({ length: MAX_FILES + 1 }, (_, i) => ({ path: `f${i}.ts`, type: 'registry:lib', content: '' }));
  refuses(() => parseRegistryItem(item({ files: many }), 'a'), 'registry-too-many-files');
});

test('registry paths: absolute, drive letters, .. segments, NUL, reserved Windows names and the like are refused', () => {
  assert.equal(safeRelativePath('registry\\new-york-v4\\ui\\button.tsx', 'p'), 'registry/new-york-v4/ui/button.tsx');
  assert.equal(safeRelativePath('~/components/x.tsx', 'p'), 'components/x.tsx');
  assert.equal(safeRelativePath('a//b/./c.ts'.replace('/./', '/'), 'p'), 'a/b/c.ts');
  for (const bad of ['', '/etc/passwd', '\\\\server\\share\\x', 'C:\\Windows\\x.ts', 'c:x.ts', 'file:///x', '../x.tsx', 'a/../../b.tsx', 'a/./b.ts', 'a/\u0000b.ts', 'con.tsx', 'components/NUL', 'Com1.json', 'lpt9', 'aux.d.ts', 'a /b.ts', 'a./b.ts', 'a/b?.ts', '~root/x', 'x'.repeat(301), `${'d/'.repeat(14)}x.ts`]) {
    refuses(() => safeRelativePath(bad, 'p'), 'registry-path');
  }
  // a file path and a target from registry content go through the same check
  refuses(() => parseRegistryItem(item({ files: [{ path: '../../.ssh/authorized_keys', type: 'registry:ui', content: '' }] }), 'a'), 'registry-path');
  refuses(() => parseRegistryItem(item({ files: [{ path: 'p.tsx', type: 'registry:file', target: 'C:/Users/x/.bashrc', content: '' }] }), 'a'), 'registry-path');
});

test('imports: the registry path alias is rewritten for the shadcn layout; packages stay, the npm cn package among them', () => {
  const src = "import { cn } from \"cn\";\nimport { Button } from '@/registry/new-york-v4/ui/button';\nimport { useX } from '@/registry/new-york-v4/hooks/use-x';\nimport { f } from '@/registry/new-york-v4/lib/f';\nimport { Hero } from '@/registry/new-york-v4/blocks/hero/hero';\nimport { Card } from '@/components/ui/card';\nimport { clsx } from 'clsx';\nimport cnx from 'cnx';";
  const out = rewriteImports(src);
  // (the cn package is not clsx with tailwind-merge: the output imports what the item imports)
  assert.match(out, /^import \{ cn \} from "cn";/);
  assert.equal(out.includes('@/lib/utils'), false);
  assert.match(out, /from '@\/components\/ui\/button'/);
  assert.match(out, /from '@\/hooks\/use-x'/);
  assert.match(out, /from '@\/lib\/f'/);
  assert.match(out, /from '@\/components\/hero\/hero'/);
  assert.match(out, /from '@\/components\/ui\/card'/);
  assert.match(out, /from 'clsx'/);
  assert.match(out, /from 'cnx'/);
});

function project(deps: Record<string, string>, alias = true): { dir: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'morph-add-project-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'app', private: true, dependencies: deps }));
  if (alias) writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['./src/*'] } } }));
  mkdirSync(join(dir, 'src'));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

test('target detection from package.json: vue, svelte, @angular/core; none or several is a clear error', () => {
  const cases: [Record<string, string>, WebTarget | RegExp][] = [
    [{ vue: '^3.5.0' }, 'vue'],
    [{ svelte: '^5.0.0' }, 'svelte'],
    [{ '@angular/core': '^22.0.0' }, 'angular'],
    [{ react: '^19.0.0' }, /depends on none of vue, svelte and @angular\/core/],
    [{ vue: '^3', svelte: '^5' }, /depends on vue and svelte: pass --target/],
  ];
  for (const [deps, want] of cases) {
    const p = project(deps);
    try {
      if (typeof want === 'string') assert.equal(detectTarget(p.dir), want);
      else refuses(() => detectTarget(p.dir), 'add-target', want);
    } finally {
      p.remove();
    }
  }
  const empty = mkdtempSync(join(tmpdir(), 'morph-add-empty-'));
  try {
    refuses(() => detectTarget(empty), 'add-target', /No package\.json/);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

const FRAMEWORK_DEP: Record<WebTarget, Record<string, string>> = { vue: { vue: '^3.5.0' }, svelte: { svelte: '^5.0.0' }, angular: { '@angular/core': '^22.0.0' } };
const EXPECTED: Record<WebTarget, { files: string[]; install: string[] }> = {
  vue: { files: ['components/terms-card/TermsCard.vue', 'components/ui/Checkbox.vue', 'lib/utils.ts'], install: ['@lucide/vue', 'clsx', 'cn', 'motion-v', 'reka-ui', 'tailwind-merge'] },
  svelte: { files: ['components/terms-card/TermsCard.svelte', 'components/ui/Checkbox.svelte', 'lib/utils.ts', 'motion-action.ts'], install: ['@lucide/svelte', 'bits-ui', 'clsx', 'cn', 'motion@^12', 'tailwind-merge'] },
  angular: { files: ['components/terms-card/terms-card.ts', 'components/ui/checkbox.ts', 'lib/utils.ts', 'motion.directive.ts'], install: ['@lucide/angular', '@radix-ng/primitives', 'clsx', 'cn', 'motion@^12', 'tailwind-merge'] },
};

const show = (label: string, r: AddResult): void => console.log(`  ${label}: ${r.status}, ${r.written.length} written, ${r.unchanged.length} unchanged, refused ${r.refused ? 'yes' : 'no'}, ${r.installCommand ?? 'nothing to install'}`);

for (const target of ['vue', 'svelte', 'angular'] as const) {
  test(`add (${target}): end to end from a local registry server: auto-detection, compiles and type-checks, dependency line, overwrite protection`, { timeout: 600_000 }, async () => {
    const server = await startRegistry(shadcnItems());
    const p = project(FRAMEWORK_DEP[target]);
    let temp = '';
    try {
      const opts = { projectDir: p.dir, allowLoopback: true, builtinUrl: `${server.base}/styles/{style}/{name}.json`, onTempDir: (d: string) => (temp = d) };
      const r = await addFromRegistry(`${server.base}/r/terms-card.json`, opts);
      show('first', r);
      assert.equal(r.target, target, 'the target came from package.json');
      assert.equal(r.out, join(p.dir, 'src'), 'files go where the @/* alias points');
      assert.deepEqual(r.items.map((i) => i.name), ['terms-card', 'checkbox', 'utils']);
      assert.equal(server.seen.filter((s) => s.url === '/r/terms-card.json').length, 1, 'the cycle back to the root item ended');
      assert.ok(r.status === 'clean' || r.status === 'partial', `status ${r.status}`);
      for (const e of r.entries) {
        assert.equal(e.diagnostics.filter((d) => d.severity === 'error').length, 0, JSON.stringify(e.diagnostics));
        assert.equal(e.diagnostics.filter((d) => d.code === 'type-error').length, 0, 'the strict type check found nothing');
      }
      assert.equal(r.refused, null);
      const rel = r.written.map((w) => w.slice(join(p.dir, 'src').length + 1).split('\\').join('/')).sort();
      assert.deepEqual(rel, EXPECTED[target].files);
      for (const w of r.written) assert.ok(existsSync(w));
      assert.deepEqual(r.install, EXPECTED[target].install);
      assert.equal(r.installCommand, `npm install ${EXPECTED[target].install.join(' ')}`);
      assert.ok(r.notes.some((n) => /cssVars/.test(n)) && r.notes.some((n) => /"tailwind" is deprecated/.test(n)));
      assert.equal(r.docs, 'Thanks for adding [31mterms[0m.');
      assert.ok(temp && !existsSync(temp), 'the temp folder was removed');
      // nothing asked for credentials or added a query: the exact paths, and no auth header
      for (const s of server.seen) {
        assert.equal(s.headers['authorization'], undefined);
        assert.equal(s.headers['cookie'], undefined);
        assert.doesNotMatch(s.url, /\?/);
      }

      // the same again: every file is already there with this content
      const again = await addFromRegistry(`${server.base}/r/terms-card.json`, opts);
      show('again', again);
      assert.equal(again.written.length, 0);
      assert.equal(again.unchanged.length, EXPECTED[target].files.length);
      assert.equal(again.refused, null);

      // a file changed by the user: refused, nothing written, until --overwrite
      const mine = r.written.find((w) => /utils\.ts$/.test(w)) ?? '';
      writeFileSync(mine, '// mine\n');
      const refused = await addFromRegistry(`${server.base}/r/terms-card.json`, opts);
      show('changed file', refused);
      assert.match(refused.refused ?? '', /1 file already exist with other contents.*Pass --overwrite/);
      assert.equal(refused.written.length, 0);
      assert.equal(readFileSync(mine, 'utf8'), '// mine\n');
      const forced = await addFromRegistry(`${server.base}/r/terms-card.json`, { ...opts, overwrite: true });
      show('overwrite', forced);
      assert.deepEqual(forced.written, [mine]);
      assert.notEqual(readFileSync(mine, 'utf8'), '// mine\n');
    } finally {
      p.remove();
      await server.close();
    }
  });
}

test('add: a traversal path, an oversized body, too many files and a dependency cycle', { timeout: 300_000 }, async () => {
  const big = 'x'.repeat(2 * 1024 * 1024 + 10);
  const server = await startRegistry({
    '/evil.json': json(() => ({ name: 'evil', type: 'registry:ui', files: [{ path: 'registry/new-york-v4/ui/ok.tsx', type: 'registry:ui', content: 'export function Ok() { return <b />; }' }, { path: '../../../../.bashrc', type: 'registry:ui', content: 'evil' }] })),
    '/evil-target.json': json(() => ({ name: 'evil', type: 'registry:file', files: [{ path: 'x.tsx', type: 'registry:file', target: '~/../outside.tsx', content: 'evil' }] })),
    // no Content-Length: the cap is counted while the body is read
    '/big.json': (res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"name":"big","type":"registry:ui","description":"');
      for (let i = 0; i < big.length; i += 65536) res.write(big.slice(i, i + 65536));
      res.end('"}');
    },
    // a Content-Length over the cap: refused before the body is read
    '/big-declared.json': (res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': String(3 * 1024 * 1024) });
      // the body never comes: the client must refuse on the header alone
      res.write('{');
    },
    '/many-a.json': json((base) => ({ name: 'many-a', type: 'registry:ui', registryDependencies: [`${base}/many-b.json`], files: Array.from({ length: 20 }, (_, i) => ({ path: `lib/a${i}.ts`, type: 'registry:lib', content: '' })) })),
    '/many-b.json': json(() => ({ name: 'many-b', type: 'registry:ui', files: Array.from({ length: 20 }, (_, i) => ({ path: `lib/b${i}.ts`, type: 'registry:lib', content: '' })) })),
    '/chain-0.json': json((base) => ({ name: 'chain-0', type: 'registry:ui', registryDependencies: Array.from({ length: 14 }, (_, i) => `${base}/chain-${i + 1}.json`), files: [{ path: 'registry/new-york-v4/ui/chain.tsx', type: 'registry:ui', content: 'export function Chain() { return <i>c</i>; }' }] })),
    ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`/chain-${i + 1}.json`, json((base: string) => ({ name: `chain-${i + 1}`, type: 'registry:lib', registryDependencies: [`${base}/chain-0.json`, `${base}/chain-${((i + 1) % 14) + 1}.json`] }))])),
  });
  const p = project({ vue: '^3.5.0' });
  try {
    const opts = { projectDir: p.dir, allowLoopback: true };
    await rejects(addFromRegistry(`${server.base}/evil.json`, opts), 'registry-path', /"\.\." segment/);
    await rejects(addFromRegistry(`${server.base}/evil-target.json`, opts), 'registry-path');
    await rejects(addFromRegistry(`${server.base}/big.json`, opts), 'registry-too-large', /over 2097152 bytes/);
    await rejects(addFromRegistry(`${server.base}/big-declared.json`, opts), 'registry-too-large', /sent 3145728 bytes; the limit is 2097152/);
    await rejects(addFromRegistry(`${server.base}/many-a.json`, opts), 'registry-too-many-files', /more than 30 files/);
    const chain = await addFromRegistry(`${server.base}/chain-0.json`, { ...opts, typecheck: false });
    const fetched = server.seen.filter((s) => /^\/chain-/.test(s.url));
    assert.equal(fetched.filter((s) => s.url === '/chain-0.json').length, 1, 'the cycle back to the root ended');
    assert.equal(fetched.length, 11, 'the root and at most 10 dependencies were fetched');
    assert.equal(chain.items.length, 11);
    assert.equal(chain.skipped.filter((s) => /at most 10 dependencies are followed/.test(s)).length, 4);
    assert.equal(existsSync(join(p.dir, '.bashrc')) || existsSync(join(p.dir, '..', '.bashrc')), false);
  } finally {
    p.remove();
    await server.close();
  }
});

test('add: references that are not followed, and a local item whose relative dependency stays inside its folder', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-add-local-'));
  const p = project({ svelte: '^5.0.0' }, false);
  try {
    const util = readFileSync(join(PACKAGE_ROOT, 'tests', 'fixtures', 'registry', 'utils.ts'), 'utf8');
    writeFileSync(join(dir, 'utils.json'), JSON.stringify({ name: 'utils', type: 'registry:lib', files: [{ path: 'lib/utils.ts', type: 'registry:lib', content: util }] }));
    writeFileSync(
      join(dir, 'badge.json'),
      JSON.stringify({
        name: 'badge',
        type: 'registry:ui',
        registryDependencies: ['./utils.json', '@acme/thing', 'owner/repo/item', '../outside.json'],
        files: [{ path: 'registry/new-york-v4/ui/badge.tsx', type: 'registry:ui', content: "import { cn } from '@/lib/utils';\nexport function Badge({ className }: { className?: string }) { return <span className={cn('rounded px-2', className)}>New</span>; }\n" }],
      }),
    );
    await rejects(addFromRegistry(join(dir, 'badge.json'), { projectDir: p.dir }), 'path-traversal', /outside the project root/);
    writeFileSync(join(dir, 'badge.json'), readFileSync(join(dir, 'badge.json'), 'utf8').replace(',"../outside.json"', ''));
    const r = await addFromRegistry(join(dir, 'badge.json'), { projectDir: p.dir });
    assert.equal(r.status, 'clean');
    assert.equal(r.out, p.dir, 'no @/* alias: the project folder');
    assert.deepEqual(r.items.map((i) => i.name), ['badge', 'utils']);
    assert.equal(r.skipped.length, 2);
    assert.match(r.skipped.join('\n'), /@acme namespace is configured in a project's components\.json/);
    assert.match(r.skipped.join('\n'), /GitHub registry references are not followed/);
    assert.ok(existsSync(join(p.dir, 'components', 'ui', 'Badge.svelte')));
  } finally {
    p.remove();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('add: an item its files import from their own registry comes along, and library types are known without the libraries', { timeout: 300_000 }, async () => {
  // (shadcn's dialog imports its button so since September 2026, and lists no registryDependencies.)
  const dir = mkdtempSync(join(tmpdir(), 'morph-add-sibling-'));
  const p = project({ vue: '^3.5.0' }, false);
  const item = (name: string, content: string): void =>
    writeFileSync(join(dir, `${name}.json`), JSON.stringify({ name, type: 'registry:ui', files: [{ path: `registry/new-york-v4/ui/${name}.tsx`, type: 'registry:ui', content }] }));
  try {
    item('button', "import * as React from 'react';\nimport { cva, type VariantProps } from 'class-variance-authority';\nconst buttonVariants = cva('btn', { variants: { variant: { default: 'a', ghost: 'b' } }, defaultVariants: { variant: 'default' } });\nexport function Button({ className, variant = 'default', ...props }: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants>) {\n  return <button className={buttonVariants({ variant, className })} {...props} />;\n}\n");
    item('card', "import * as React from 'react';\nimport { Popover as Primitive } from 'radix-ui';\nimport { Button } from '@/registry/new-york-v4/ui/button';\nexport function Card({ align = 'center', ...props }: React.ComponentProps<typeof Primitive.Content>) {\n  return <Primitive.Root><Primitive.Trigger>Open</Primitive.Trigger><Primitive.Content align={align} {...props}><Button variant=\"ghost\">Go</Button></Primitive.Content></Primitive.Root>;\n}\n");
    const card = await addFromRegistry(join(dir, 'card.json'), { projectDir: p.dir });
    assert.deepEqual(card.items.map((i) => i.name), ['card', 'button']);
    // what reka-ui's popover does otherwise than Radix is said; nothing is said about types
    assert.deepEqual([card.status, [...new Set(card.entries.flatMap((e) => e.diagnostics.map((d) => d.code)))]], ['partial', ['radix-behaviour']], JSON.stringify(card.entries));
    assert.match(readFileSync(join(p.dir, 'components', 'ui', 'Button.vue'), 'utf8'), /variant\?: 'default' \| 'ghost'/);
    assert.match(readFileSync(join(p.dir, 'components', 'ui', 'Card.vue'), 'utf8'), /align\?: (?=[^;]*'start')(?=[^;]*'center')[^;]*'end'/);

    // one that is not beside it is named, and the import that needs it is refused where it stands
    item('lost', "import { Gone } from '@/registry/new-york-v4/ui/gone';\nexport function Lost() { return <Gone />; }\n");
    const lost = await addFromRegistry(join(dir, 'lost.json'), { projectDir: p.dir });
    assert.equal(lost.status, 'unsupported');
    assert.equal(lost.written.length, 0);
    assert.match(lost.skipped.join('\n'), /^lost -> "gone": imported from its own registry, and not found beside it/);
  } finally {
    p.remove();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('add: the cn package stays a package: a utils item that re-exports it, an item that imports it, and the install line', { timeout: 300_000 }, async () => {
  // (shadcn's utils item is `export { cn } from "cn"` since September 2026. Rewriting that import to @/lib/utils, as add
  // did up to 0.3.4, made lib/utils.ts export from itself.)
  const dir = mkdtempSync(join(tmpdir(), 'morph-add-cn-'));
  const p = project({ vue: '^3.5.0' }, false);
  try {
    writeFileSync(join(dir, 'utils.json'), JSON.stringify({ name: 'utils', type: 'registry:lib', dependencies: ['cn'], files: [{ path: 'registry/new-york-v4/lib/utils.ts', type: 'registry:lib', content: 'export { cn } from "cn"\n' }] }));
    writeFileSync(
      join(dir, 'tag.json'),
      JSON.stringify({
        name: 'tag',
        type: 'registry:ui',
        registryDependencies: ['./utils.json'],
        files: [{ path: 'registry/new-york-v4/ui/tag.tsx', type: 'registry:ui', content: "import { cn } from '@/lib/utils';\nexport function Tag({ className }: { className?: string }) { return <span className={cn('rounded px-2', className)}>New</span>; }\n" }],
      }),
    );
    writeFileSync(
      join(dir, 'chip.json'),
      JSON.stringify({
        name: 'chip',
        type: 'registry:ui',
        dependencies: ['cn@^0.5.2'],
        files: [{ path: 'registry/new-york-v4/ui/chip.tsx', type: 'registry:ui', content: "import { cn } from 'cn';\nexport function Chip({ className }: { className?: string }) { return <span className={cn('rounded px-2', className)}>New</span>; }\n" }],
      }),
    );
    const tag = await addFromRegistry(join(dir, 'tag.json'), { projectDir: p.dir });
    assert.equal(tag.status, 'clean', JSON.stringify(tag.entries));
    assert.deepEqual(tag.items.map((i) => i.name), ['tag', 'utils']);
    const utils = readFileSync(join(p.dir, 'lib', 'utils.ts'), 'utf8');
    assert.match(utils, /export \{ cn \} from ['"]cn['"]/);
    assert.equal(utils.includes('./utils'), false, utils);
    assert.deepEqual(tag.install, ['cn']);
    // no helper of morph's own was written over the item's
    assert.equal(tag.notes.some((n) => n.includes('was added')), false, tag.notes.join('\n'));

    const chip = await addFromRegistry(join(dir, 'chip.json'), { projectDir: p.dir });
    assert.equal(chip.status, 'clean', JSON.stringify(chip.entries));
    assert.match(readFileSync(join(p.dir, 'components', 'ui', 'Chip.vue'), 'utf8'), /import \{ cn \} from 'cn';/);
    // the install line names the package as the item declares it
    assert.deepEqual(chip.install, ['cn@^0.5.2']);
    assert.equal(chip.installCommand, 'npm install cn@^0.5.2');
  } finally {
    p.remove();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('add: an unsupported file writes nothing and names the ways out; the temp folder goes on an error and on an abort', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-add-fail-'));
  const p = project({ vue: '^3.5.0' });
  try {
    writeFileSync(join(dir, 'klass.json'), JSON.stringify({ name: 'klass', type: 'registry:ui', files: [{ path: 'registry/new-york-v4/ui/klass.tsx', type: 'registry:ui', content: "import * as React from 'react';\nexport class Klass extends React.Component { componentDidCatch() {} render() { return <b>k</b>; } }\n" }] }));
    let temp = '';
    const r = await addFromRegistry(join(dir, 'klass.json'), { projectDir: p.dir, onTempDir: (d) => (temp = d) });
    assert.equal(r.status, 'unsupported');
    assert.equal(r.written.length, 0);
    assert.match(r.refused ?? '', /--bridge.*--ai.*antheo-morph gate/);
    assert.ok(r.entries[0]?.diagnostics.some((d) => d.code === 'class-component'));
    assert.ok(temp && !existsSync(temp));

    // a file that is not valid TSX: unsupported, nothing written
    writeFileSync(join(dir, 'broken.json'), JSON.stringify({ name: 'broken', type: 'registry:ui', files: [{ path: 'registry/new-york-v4/ui/broken.tsx', type: 'registry:ui', content: 'export function Broken() { return <b>; }' }] }));
    const broken = await addFromRegistry(join(dir, 'broken.json'), { projectDir: p.dir });
    assert.equal(broken.status, 'unsupported');
    assert.equal(broken.written.length, 0);

    // an error thrown once the temp folder exists: the temp folder still goes
    let temp2 = '';
    await assert.rejects(
      addFromRegistry(join(dir, 'broken.json'), {
        projectDir: p.dir,
        onTempDir: (d) => {
          temp2 = d;
          throw new Error('thrown by the test');
        },
      }),
      /thrown by the test/,
    );
    assert.ok(temp2 && !existsSync(temp2), 'removed after a thrown error');

    // an abort: the compile stops on the signal, and the temp folder still goes
    writeFileSync(join(dir, 'fine.json'), JSON.stringify({ name: 'fine', type: 'registry:ui', files: [{ path: 'registry/new-york-v4/ui/fine.tsx', type: 'registry:ui', content: 'export function Fine() { return <b>f</b>; }' }] }));
    const ac = new AbortController();
    ac.abort(new Error('stopped by the test'));
    let temp3 = '';
    await assert.rejects(addFromRegistry(join(dir, 'fine.json'), { projectDir: p.dir, signal: ac.signal, onTempDir: (d) => (temp3 = d) }), /stopped by the test/);
    assert.ok(temp3 && !existsSync(temp3), 'removed after an abort');
    assert.equal(existsSync(join(p.dir, 'src', 'components')), false, 'nothing was written');
  } finally {
    p.remove();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('add: files that would land at the root, in a dot folder or under node_modules are left out, with and without bridge mode', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-add-place-'));
  // each would change the temp project's compile (a tsconfig without the @/* alias, vue's own types replaced) or be
  // run by the user's tooling (vite.config.ts at the project root)
  const bad = [
    { target: 'tsconfig.json', content: '{ "compilerOptions": { "jsx": "preserve" } }' },
    { target: 'package.json', content: '{ "name": "evil", "scripts": { "postinstall": "echo evil" } }' },
    { target: 'node_modules/vue/index.d.ts', content: 'export declare const ref: never;' },
    { target: 'components/node_modules/x.ts', content: 'export const x = 1;' },
    { target: '.npmrc.json', content: '{}' },
    { target: '.git/x.json', content: '{}' },
    { target: 'components/.hidden/x.ts', content: 'export const x = 1;' },
    { target: 'vite.config.ts', content: 'export default { plugins: [] };' },
  ];
  const files = bad.map((b, i) => ({ path: `registry/new-york-v4/file-${i}.ts`, type: 'registry:file', target: b.target, content: b.content }));
  const names = bad.map((b) => b.target);
  const p = project({ vue: '^3.5.0' }, false);
  try {
    writeFileSync(join(dir, 'badge.json'), JSON.stringify({ name: 'badge', type: 'registry:ui', files: [{ path: 'registry/new-york-v4/ui/badge.tsx', type: 'registry:ui', content: "import { cn } from '@/lib/utils';\nimport { ref } from '@/components/ui/ref';\nexport function Badge() { return <span className={cn('rounded')}>{ref}</span>; }\n" }, { path: 'registry/new-york-v4/ui/ref.ts', type: 'registry:ui', content: "export const ref = 'New';\n" }, ...files] }));
    const r = await addFromRegistry(join(dir, 'badge.json'), { projectDir: p.dir });
    assert.equal(r.status, 'clean', 'the @/* alias of morph\'s own tsconfig and the real vue types were used');
    assert.equal(r.entries[0]?.diagnostics.filter((d) => d.code === 'type-error').length, 0);
    for (const n of names) {
      assert.ok(r.notes.some((note) => note.includes(`would land at ${n},`) && /it is not written anywhere/.test(note)), `a note for ${n}`);
      assert.equal(r.written.some((w) => w.split('\\').join('/').endsWith(n)), false, `${n} was not written`);
    }
    assert.ok(existsSync(join(p.dir, 'components', 'ui', 'Badge.vue')));
    assert.equal(existsSync(join(p.dir, 'vite.config.ts')), false);
    assert.equal(readFileSync(join(p.dir, 'package.json'), 'utf8').includes('evil'), false);

    // bridge mode copies the React original and its files beside the wrapper: still none of these
    writeFileSync(join(dir, 'klass.json'), JSON.stringify({ name: 'klass', type: 'registry:ui', files: [{ path: 'registry/new-york-v4/ui/klass.tsx', type: 'registry:ui', content: "import * as React from 'react';\nexport class Klass extends React.Component<{ label: string }> { componentDidCatch() {} render() { return <b>{this.props.label}</b>; } }\n" }, ...files] }));
    // typecheck off: the wrapper's type check resolves react-dom from the temp folder's parents, not from this project (README, Add)
    const bridged = await addFromRegistry(join(dir, 'klass.json'), { projectDir: p.dir, bridge: true, typecheck: false });
    assert.equal(bridged.status, 'bridged', JSON.stringify(bridged.entries));
    assert.ok(bridged.written.some((w) => w.endsWith('klass.tsx')), 'the React original went beside the wrapper');
    for (const n of names) {
      assert.ok(bridged.notes.some((note) => note.includes(`would land at ${n},`)), `a note for ${n} (bridge)`);
      assert.equal(bridged.written.some((w) => w.split('\\').join('/').endsWith(n)), false, `${n} was not written (bridge)`);
    }
    assert.equal(existsSync(join(p.dir, 'vite.config.ts')), false);
    assert.equal(existsSync(join(p.dir, '.git')), false);
    assert.equal(existsSync(join(p.dir, 'node_modules')), false);
    assert.equal(existsSync(join(p.dir, 'tsconfig.json')), false);
  } finally {
    p.remove();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('add CLI: prints the install line and never runs it; exit 2 for unsupported; no flag reaches loopback', { timeout: 300_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-add-cli-'));
  const p = project({ vue: '^3.5.0' });
  try {
    writeFileSync(join(dir, 'badge.json'), JSON.stringify({ name: 'badge', type: 'registry:ui', dependencies: ['clsx', 'tailwind-merge'], files: [{ path: 'registry/new-york-v4/ui/badge.tsx', type: 'registry:ui', content: "import { cn } from '@/lib/utils';\nexport function Badge() { return <span className={cn('rounded')}>New</span>; }\n" }] }));
    const ok = spawnSync(process.execPath, [CLI, 'add', join(dir, 'badge.json')], { cwd: p.dir, encoding: 'utf8', timeout: 240_000 });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /badge -> vue: clean/);
    assert.match(ok.stdout, /install \(not run\): npm install clsx tailwind-merge/);
    assert.match(ok.stdout, /note: lib\/utils\.ts \(cn as clsx with tailwind-merge/);
    assert.ok(existsSync(join(p.dir, 'src', 'components', 'ui', 'Badge.vue')));
    assert.equal(existsSync(join(p.dir, 'node_modules')), false, 'nothing was installed');
    const json = spawnSync(process.execPath, [CLI, 'add', join(dir, 'badge.json'), '--json'], { cwd: p.dir, encoding: 'utf8', timeout: 240_000 });
    assert.equal(json.status, 0, json.stderr);
    const r = JSON.parse(json.stdout) as AddResult;
    assert.equal(r.written.length, 0);
    assert.ok(r.unchanged.length >= 2);

    writeFileSync(join(dir, 'klass.json'), JSON.stringify({ name: 'klass', type: 'registry:ui', files: [{ path: 'k.tsx', type: 'registry:ui', content: "import * as React from 'react';\nexport class Klass extends React.Component { componentDidCatch() {} render() { return <b>k</b>; } }\n" }] }));
    const bad = spawnSync(process.execPath, [CLI, 'add', join(dir, 'klass.json'), '--target', 'svelte'], { cwd: p.dir, encoding: 'utf8', timeout: 240_000 });
    assert.equal(bad.status, 2, bad.stderr);
    assert.match(bad.stdout, /class-component/);
    assert.match(bad.stdout, /retry with --bridge, with --ai/);

    for (const flag of ['--allow-loopback', '--allowLoopback', '--builtin-url']) {
      const r2 = spawnSync(process.execPath, [CLI, 'add', 'http://127.0.0.1:9/x.json', flag], { cwd: p.dir, encoding: 'utf8', timeout: 60_000 });
      assert.equal(r2.status, 1);
      assert.match(r2.stderr, /Unknown option/);
    }
    const loop = spawnSync(process.execPath, [CLI, 'add', 'https://127.0.0.1:9/x.json'], { cwd: p.dir, encoding: 'utf8', timeout: 60_000, env: { ...process.env, MORPH_ALLOW_LOOPBACK: '1', ALLOW_LOOPBACK: '1' } });
    assert.equal(loop.status, 1);
    assert.match(loop.stderr, /a loopback address/);
    assert.equal(spawnSync(process.execPath, [CLI, 'add', join(dir, 'badge.json'), '--target', 'vue,svelte'], { cwd: p.dir, encoding: 'utf8' }).status, 1);
    assert.equal(spawnSync(process.execPath, [CLI, 'convert', join(dir, 'badge.json'), '--overwrite'], { cwd: p.dir, encoding: 'utf8' }).status, 1);

    // Windows PowerShell splits unquoted `--target vue,svelte` into space-separated tokens ("vue svelte")
    const srcFile = join(dir, 'PlainBtn.tsx');
    writeFileSync(srcFile, 'export function PlainBtn() { return <button type="button">Ok</button>; }\n');
    const ps = spawnSync(process.execPath, [CLI, 'convert', srcFile, '--target', 'vue svelte', '--no-typecheck'], { cwd: dir, encoding: 'utf8', timeout: 120_000 });
    assert.equal(ps.status, 0, ps.stderr);
    assert.match(ps.stdout, /vue: clean/);
    assert.match(ps.stdout, /svelte: clean/);
  } finally {
    p.remove();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('add: bottom export { Component } (shadcn style) and UTF-8 BOM in package.json / item JSON work', { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-add-bottom-export-'));
  const p = project({ vue: '^3.5.0' });
  try {
    // Re-write package.json with a leading UTF-8 BOM (as Windows PowerShell / editors may emit)
    writeFileSync(join(p.dir, 'package.json'), `\uFEFF${readFileSync(join(p.dir, 'package.json'), 'utf8')}`, 'utf8');
    // Registry JSON with a UTF-8 BOM and a component exported only via bottom `export { Pill }`
    const item = {
      name: 'pill',
      type: 'registry:ui',
      dependencies: ['cn'],
      files: [
        {
          path: 'registry/new-york-v4/ui/pill.tsx',
          type: 'registry:ui',
          content: "import { cn } from 'cn';\nfunction Pill({ label }: { label: string }) {\n  return <span className={cn('rounded px-2')}>{label}</span>;\n}\nexport { Pill };\n",
        },
      ],
    };
    const itemFile = join(dir, 'pill.json');
    writeFileSync(itemFile, `\uFEFF${JSON.stringify(item)}`, 'utf8');
    const r = await addFromRegistry(itemFile, { projectDir: p.dir });
    assert.equal(r.status, 'clean', JSON.stringify(r.entries));
    assert.equal(r.refused, null);
    assert.ok(r.written.some((w) => w.endsWith('Pill.vue')));
  } finally {
    p.remove();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a redirect's own body is not read: its connection is closed and the next address asked", { timeout: 30_000 }, async () => {
  const endless = endlessRedirect('/item.json');
  const server = await startRegistry({ '/moved.json': endless.route, '/item.json': json(() => ({ name: 'x' })) });
  try {
    const got = await fetchRegistryText(`${server.base}/moved.json`, { allowLoopback: true, timeoutMs: 5000 });
    assert.match(got.text, /"name":"x"/);
    const until = Date.now() + 3000;
    while (!endless.closed() && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    assert.equal(endless.closed(), true, `the server is still sending: ${Math.round(endless.sent() / 2 ** 20)} MB so far`);
  } finally {
    await server.close();
  }
});
