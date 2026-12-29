import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { compile } from '../../src/index.js';
import type { CompileOptions, CompileResult, Target } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

// M6, --extract-ui: a component that reads its app (Next's router, a zustand store hook, a server action, data it
// awaits) is refused by default; with the option on, it is sliced into a pure component whose props stand for what it
// read, and converts. With the option off, nothing changes.

const DIR = join(PACKAGE_ROOT, 'tests', 'fixtures', 'extract-ui');
const BENCH = join(PACKAGE_ROOT, 'benchmark', 'components');
const WEB: Target[] = ['vue', 'svelte', 'angular'];
const fixture = (name: string): string => join(DIR, name);

/** Everything a compile produced that a user sees: per target, status, diagnostics and every emitted file. */
function observable(r: CompileResult): string {
  return JSON.stringify({ file: r.file, status: r.status, targets: r.targets.map((t) => ({ target: t.target, status: t.status, validated: t.validated, diagnostics: t.diagnostics, files: t.files })) });
}

async function threeWays(file: string, options: CompileOptions): Promise<[string, string, string]> {
  const absent = observable(await compile(file, options));
  const off = observable(await compile(file, { ...options, extractUi: false }));
  const on = observable(await compile(file, { ...options, extractUi: true }));
  return [absent, off, on];
}

test('extract-ui off: the refused app components stay refused, byte for byte the same with the option absent or false', { timeout: 600_000 }, async () => {
  const expected: Record<string, string[]> = {
    'ProductFilters.tsx': ['next-app-api', 'unknown-hook'],
    'ArchiveButton.tsx': ['server-action'],
    'OrdersList.tsx': ['async-component'],
  };
  for (const [name, codes] of Object.entries(expected)) {
    const absent = await compile(fixture(name), { targets: WEB });
    const off = await compile(fixture(name), { targets: WEB, extractUi: false });
    assert.equal(observable(off), observable(absent), name);
    for (const tr of absent.targets) {
      assert.equal(tr.status, 'unsupported', `${name} ${tr.target}`);
      const errors = new Set(tr.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code));
      for (const code of codes) assert.ok(errors.has(code), `${name} ${tr.target}: ${code} in ${[...errors].join(', ')}`);
      assert.ok(!tr.diagnostics.some((d) => d.code.startsWith('ui-extract')), `${name}: no extract-ui diagnostic without the option`);
      assert.ok(!tr.files.some((f) => f.path.endsWith('.contract.ts')));
    }
  }
});

test('extract-ui off: 20 ordinary benchmark components convert byte for byte the same with the option absent or false; on, a component that reads no app is unchanged too', { timeout: 600_000 }, async () => {
  const sample = ['accordion', 'alert', 'avatar-group', 'badge', 'breadcrumb', 'button', 'card', 'checkbox', 'copy-button', 'data-table', 'dialog', 'dropdown-menu', 'empty-state', 'input', 'kbd', 'pagination', 'rating', 'segmented-control', 'switch', 'tabs'];
  assert.equal(sample.length, 20);
  for (const name of sample) {
    const [absent, off, on] = await threeWays(join(BENCH, `${name}.tsx`), { targets: WEB, validate: false, typecheck: false });
    assert.equal(off, absent, `${name}: extractUi false`);
    assert.equal(on, absent, `${name}: extractUi true on a component that reads no app`);
  }
});

test('extract-ui on: a Next.js filter bar with useRouter, usePathname, useSearchParams and a zustand useAuthStore converts to Vue, Svelte and Angular with no errors, never clean', { timeout: 600_000 }, async () => {
  const r = await compile(fixture('ProductFilters.tsx'), { targets: WEB, extractUi: true });
  for (const tr of r.targets) {
    assert.equal(tr.status, 'partial', `${tr.target}: ${JSON.stringify(tr.diagnostics)}`);
    assert.ok(tr.validated, `${tr.target} passed its compiler`);
    // the only finding is the slice's own warning: no error, no type error from the strict check (vue-tsc, svelte-check; Angular's compiler is strict)
    assert.deepEqual(tr.diagnostics.map((d) => `${d.severity} ${d.code}`), ['warning ui-extracted'], `${tr.target}: ${JSON.stringify(tr.diagnostics)}`);
    const warning = tr.diagnostics[0];
    assert.equal(warning?.line, 13, 'located at the component');
    assert.equal(warning?.file, 'extract-ui/ProductFilters.tsx');
    // every lifted value and callback, with its type and its source line
    for (const part of [
      'onRouterPush: (href: string) => void (router.push of useRouter() from next/navigation, lines 28, 38)',
      'pathname: string (usePathname() from next/navigation, line 15)',
      'searchParams: URLSearchParams (useSearchParams() from next/navigation, line 16)',
      'user: null | { id: string; name: string } (user of the store hook useAuthStore (./auth-store), line 17)',
      'onLogout: () => void (logout of the store hook useAuthStore (./auth-store), line 18)',
      'no longer reads the router, a store or the server itself',
      'ReadonlyURLSearchParams (from its library) is written as the standard URLSearchParams it extends',
      // zustand is not installed beside the fixtures: the store's own declared state type is used, and the warning says so
      'user is typed from the state type the store declares, as the store library\'s own types did not resolve',
    ]) assert.ok(warning?.message.includes(part), `${tr.target}: missing "${part}" in ${warning?.message}`);
    // the output reads neither the router, nor the store, nor any loose type
    const code = tr.files.filter((f) => !f.path.endsWith('.contract.ts')).map((f) => f.contents).join('\n');
    assert.doesNotMatch(code, /next\/navigation|auth-store|zustand|useRouter|useAuthStore/);
    assert.doesNotMatch(code, /:\s*any\b|as any|<any>/);
    assert.equal(tr.files.filter((f) => f.path.endsWith('.contract.ts')).length, 1);
  }
  const vue = r.targets.find((t) => t.target === 'vue')?.files.find((f) => f.path.endsWith('.vue'))?.contents ?? '';
  assert.match(vue, /onRouterPush\(query \? `\$\{pathname\}\?\$\{query\}` : pathname\)/);
  assert.match(vue, /defineProps<Props>\(\)/);
  // Angular: the callbacks are outputs (React's onX convention), the values inputs
  const ng = r.targets.find((t) => t.target === 'angular')?.files.find((f) => f.path.endsWith('product-filters.ts'))?.contents ?? '';
  assert.match(ng, /routerPush = output<string>\(\)/);
  assert.match(ng, /searchParams = input\.required<URLSearchParams>\(\)/);
  // the contract states the boundary and compiles on its own
  const contract = r.targets[0]?.files.find((f) => f.path.endsWith('.contract.ts'));
  assert.equal(contract?.path, 'extract-ui/ProductFilters.contract.ts');
  assert.match(contract?.contents ?? '', /export interface ExtractedContract \{/);
  for (const member of ['onRouterPush: (href: string) => void;', 'pathname: string;', 'searchParams: URLSearchParams;', 'user: null | { id: string; name: string };', 'onLogout: () => void;']) assert.ok(contract?.contents.includes(member), member);
  assertCompiles(contract?.contents ?? '');
});

/** A TypeScript module type-checks on its own, strictly, with the DOM's types. */
function assertCompiles(code: string): void {
  const name = '/contract.ts';
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (file, lang) => (file === name ? ts.createSourceFile(file, code, lang) : read(file, lang));
  const program = ts.createProgram([name], options, host);
  const problems = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
  assert.deepEqual(problems, []);
}

test("extract-ui on: a 'use server' action becomes a typed callback prop, and an async component's awaited data a value prop with async gone", { timeout: 600_000 }, async () => {
  const action = await compile(fixture('ArchiveButton.tsx'), { targets: WEB, extractUi: true });
  for (const tr of action.targets) {
    assert.deepEqual(tr.diagnostics.map((d) => `${d.severity} ${d.code}`), ['warning ui-extracted'], `${tr.target}: ${JSON.stringify(tr.diagnostics)}`);
    assert.ok(tr.validated);
    assert.ok(tr.diagnostics[0]?.message.includes("onArchiveOrder: (id: string) => Promise<{ ok: boolean }> (the server action archiveOrder ('use server' in ./actions), line 13)"), tr.diagnostics[0]?.message);
    assert.doesNotMatch(tr.files.filter((f) => !f.path.endsWith('.contract.ts')).map((f) => f.contents).join('\n'), /\.\/actions|archiveOrder\(/);
  }
  const awaited = await compile(fixture('OrdersList.tsx'), { targets: WEB, extractUi: true });
  for (const tr of awaited.targets) {
    assert.deepEqual(tr.diagnostics.map((d) => `${d.severity} ${d.code}`), ['warning ui-extracted'], `${tr.target}: ${JSON.stringify(tr.diagnostics)}`);
    assert.ok(tr.validated);
    assert.ok(tr.diagnostics[0]?.message.includes('orders: { id: string; total: number }[] (the value OrdersList awaited while it rendered, line 4)'), tr.diagnostics[0]?.message);
    assert.doesNotMatch(tr.files.filter((f) => !f.path.endsWith('.contract.ts')).map((f) => f.contents).join('\n'), /getOrders|\.\/data|\basync\b|\bawait\b/);
  }
  // the data module is no longer part of the conversion
  assert.ok(!awaited.targets[0]?.files.some((f) => f.path.includes('data')));
});

test('extract-ui on: useParams() becomes a value prop typed from Next\'s Params, router.back() a callback with no argument', { timeout: 600_000 }, async () => {
  const off = await compile(fixture('TeamHeader.tsx'), { targets: WEB });
  for (const tr of off.targets) assert.equal(tr.status, 'unsupported', tr.target);
  const r = await compile(fixture('TeamHeader.tsx'), { targets: WEB, extractUi: true });
  for (const tr of r.targets) {
    assert.deepEqual(tr.diagnostics.map((d) => `${d.severity} ${d.code}`), ['warning ui-extracted'], `${tr.target}: ${JSON.stringify(tr.diagnostics)}`);
    assert.ok(tr.validated, tr.target);
    const message = tr.diagnostics[0]?.message ?? '';
    // Next's Params, `Record<string, string | string[] | undefined>`, written out (the checker's own order of the union)
    assert.ok(message.includes('params: { [key: string]: undefined | string | string[] } (useParams() from next/navigation, line 6)'), message);
    assert.ok(message.includes('onRouterBack: () => void (router.back of useRouter() from next/navigation, line 14)'), message);
  }
});

test('extract-ui on: a store hook is recognised by its declaration (zustand create), not by its name', { timeout: 600_000 }, async () => {
  // `useCart`, destructured: sliced, because cart-store.ts declares it with zustand's create
  const cart = await compile(fixture('CartBadge.tsx'), { targets: ['vue'], extractUi: true });
  const tr = cart.targets[0];
  assert.deepEqual(tr?.diagnostics.map((d) => `${d.severity} ${d.code}`), ['warning ui-extracted'], JSON.stringify(tr?.diagnostics));
  assert.ok(tr?.diagnostics[0]?.message.includes('count: number (count of the store hook useCart (./cart-store), line 4)'));
  assert.ok(tr?.diagnostics[0]?.message.includes('onClear: () => void (clear of the store hook useCart (./cart-store), line 4)'));
  assert.match(tr?.files[0]?.contents ?? '', /@click="onClear"/);
  // a plain custom hook named `useAuthStore`: not a store, so the option changes nothing at all
  const [absent, , on] = await threeWays(fixture('Greeting.tsx'), { targets: ['vue'] });
  assert.equal(on, absent);
});

test('extract-ui on: a shape it does not slice converts exactly as without the option, with one located ui-extract-skipped note', { timeout: 600_000 }, async () => {
  // (a store of zustand converts, so the file that reads one whole is not refused)
  const cases: [string, number, RegExp, string][] = [
    ['RouterPassed.tsx', 7, /router \(useRouter\(\)\) is used other than by calling one of its methods/, 'unsupported'],
    ['StoreWhole.tsx', 4, /useAuthStore\(\) is read whole into auth/, 'partial'],
  ];
  for (const [name, line, why, status] of cases) {
    const off = await compile(fixture(name), { targets: ['vue'] });
    const on = await compile(fixture(name), { targets: ['vue'], extractUi: true });
    const [a, b] = [off.targets[0], on.targets[0]];
    assert.equal(b?.status, status, name);
    assert.equal(a?.status, status, name);
    assert.deepEqual(b?.files, a?.files, name);
    const notes = b?.diagnostics.filter((d) => d.code === 'ui-extract-skipped') ?? [];
    assert.equal(notes.length, 1, name);
    assert.equal(notes[0]?.severity, 'info');
    assert.equal(notes[0]?.line, line, name);
    assert.match(notes[0]?.message ?? '', why);
    assert.deepEqual(b?.diagnostics.filter((d) => d.code !== 'ui-extract-skipped'), a?.diagnostics, name);
  }
});

// the CLI runs `main` when it is loaded: spawn the built file, as a user does
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');

test('extract-ui CLI: --extract-ui on convert slices the file; it is refused for verify; --help documents it', { timeout: 300_000 }, () => {
  const help = spawnSync(process.execPath, [CLI, 'convert', '--help'], { encoding: 'utf8' });
  assert.match(help.stdout, /--extract-ui\s+slice the component from its app first/);
  const on = spawnSync(process.execPath, [CLI, 'convert', fixture('ArchiveButton.tsx'), '--target', 'vue', '--extract-ui', '--json', '--no-typecheck'], { encoding: 'utf8', timeout: 240_000 });
  assert.equal(on.error, undefined);
  const result = JSON.parse(on.stdout) as CompileResult;
  assert.equal(result.targets[0]?.status, 'partial');
  assert.ok(result.targets[0]?.diagnostics.some((d) => d.code === 'ui-extracted'));
  const off = spawnSync(process.execPath, [CLI, 'convert', fixture('ArchiveButton.tsx'), '--target', 'vue', '--json', '--no-typecheck'], { encoding: 'utf8', timeout: 240_000 });
  assert.equal((JSON.parse(off.stdout) as CompileResult).targets[0]?.status, 'unsupported');
  const verify = spawnSync(process.execPath, [CLI, 'verify', fixture('ArchiveButton.tsx'), '--extract-ui'], { encoding: 'utf8', timeout: 60_000 });
  assert.notEqual(verify.status, 0);
  assert.match(verify.stderr, /--extract-ui applies to convert and batch, not verify/);
});

test('extract-ui in a batch: the option reaches every file; off, the totals are what they were', { timeout: 600_000 }, async () => {
  const { runBatch } = await import('../../src/batch.js');
  const options = { targets: ['vue' as const], typecheck: false, exclude: ['harness'] };
  const off = await runBatch(DIR, options);
  const on = await runBatch(DIR, { ...options, extractUi: true });
  assert.equal(off.totals.files, 8);
  // (Greeting, and the two that read a store of zustand, which converts)
  assert.deepEqual(off.totals.byTarget.vue, { clean: 3, partial: 0, unsupported: 5 });
  // ProductFilters, ArchiveButton, OrdersList, CartBadge and TeamHeader slice; RouterPassed stays refused
  assert.deepEqual(on.totals.byTarget.vue, { clean: 2, partial: 5, unsupported: 1 });
  assert.equal(on.entries.filter((e) => e.diagnostics.some((d) => d.code === 'ui-extracted')).length, 5);
});
