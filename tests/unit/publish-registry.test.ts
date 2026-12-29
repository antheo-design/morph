import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WebTarget } from '../../src/types.js';
import { PUBLISH_TARGETS, itemNames, kebab, publishFolder, type PublishResult, type Scorecard } from '../../src/registry/publish.js';
import { loadRegistryItems } from '../../src/registry/load.js';
import { parseRegistryItem } from '../../src/registry/item.js';
import { addFromRegistry } from '../../src/index.js';
import { MorphError } from '../../src/utils/errors.js';
import { PACKAGE_ROOT } from '../helpers.js';

// `antheo-morph publish` (v0.3 Milestone C) on tests/fixtures/publish: PressButton (clean on every target), SpringCard and
// HoverTile (clean; both need the motion helper file), and Stamp (a class component: refused on every target). No test
// reaches an outside host: --base-url is only written into items, never requested.
const FIXTURE = join(PACKAGE_ROOT, 'tests', 'fixtures', 'publish');

const rejects = async (p: Promise<unknown>, code: string, pattern?: RegExp): Promise<void> => {
  let caught: unknown = null;
  try {
    await p;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof MorphError, `expected MorphError ${code}, got ${String(caught)}`);
  assert.equal(caught.code, code, caught.message);
  if (pattern) assert.match(caught.message, pattern);
};

const folders: string[] = [];
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-publish-'));
  folders.push(dir);
  return dir;
};
const readJson = (file: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(typeof value === 'object' && value !== null && !Array.isArray(value), `${file} is not a JSON object`);
  return Object.fromEntries(Object.entries(value));
};
const list = (value: unknown): unknown[] => {
  assert.ok(Array.isArray(value), 'expected a list');
  return value;
};
const record = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === 'object' && value !== null && !Array.isArray(value), 'expected an object');
  return Object.fromEntries(Object.entries(value));
};

let out = '';
let result: PublishResult;
const messages: string[] = [];

// the component files read in this thread: the batch compiles in a thread of its own, whose files are the ones published
const readHere: string[] = [];

before(async () => {
  out = scratch();
  const read = fs.readFileSync;
  fs.readFileSync = ((...args: Parameters<typeof read>) => {
    if (String(args[0]).endsWith('.tsx')) readHere.push(String(args[0]));
    return read(...args);
  }) as typeof read;
  syncBuiltinESMExports();
  try {
    result = await publishFolder(FIXTURE, { out, onProgress: (m) => messages.push(m) });
  } finally {
    fs.readFileSync = read;
    syncBuiltinESMExports();
  }
});

after(() => {
  for (const dir of folders) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('publish: each component is compiled once, in the batch', () => {
  assert.deepEqual(readHere, []);
  const compiling = messages.filter((m) => m.startsWith('compiling '));
  assert.equal(compiling.length, result.scorecard.components.length);
});

test('publish: an index, the items and the scorecard are written for vue, svelte and angular', () => {
  assert.deepEqual(result.registries.map((r) => r.target), [...PUBLISH_TARGETS]);
  for (const target of PUBLISH_TARGETS) {
    const index = readJson(join(out, target, 'registry.json'));
    assert.equal(index['$schema'], 'https://ui.shadcn.com/schema/registry.json');
    assert.match(String(index['name']), new RegExp(`^publish-${target}$`));
    const items = list(index['items']).map(record);
    const names = items.map((i) => String(i['name']));
    for (const want of ['press-button', 'spring-card', 'hover-tile']) assert.ok(names.includes(want), `${target}: ${want} is in the index`);
    assert.ok(!names.includes('stamp'), `${target}: the unsupported component has no entry`);
    assert.ok(!existsSync(join(out, target, 'stamp.json')));
    for (const item of items) {
      assert.ok(existsSync(join(out, target, `${String(item['name'])}.json`)), `${target}/${String(item['name'])}.json exists`);
      // the index carries no file contents, as shadcn's registry.json does not
      for (const f of list(item['files'])) assert.equal(record(f)['content'], undefined);
    }
  }
  assert.ok(existsSync(join(out, 'SCORECARD.md')));
  assert.ok(existsSync(join(out, 'scorecard.json')));
});

test('publish: an item has the item schema fields and meta.morph with status, validated and typechecked', () => {
  for (const target of PUBLISH_TARGETS) {
    const item = readJson(join(out, target, 'press-button.json'));
    assert.equal(item['$schema'], 'https://ui.shadcn.com/schema/registry-item.json');
    assert.equal(item['name'], 'press-button');
    assert.equal(item['type'], 'registry:component');
    assert.ok(Array.isArray(item['dependencies']));
    const files = list(item['files']).map(record);
    assert.ok(files.length >= 1);
    for (const f of files) {
      assert.equal(typeof f['path'], 'string');
      assert.equal(typeof f['content'], 'string');
      assert.match(String(f['type']), /^registry:(component|lib|file)$/);
      // a path in the project that keeps morph's layout, so the relative imports between the files hold
      assert.equal(f['target'], f['path']);
    }
    const morph = record(record(item['meta'])['morph']);
    assert.equal(morph['status'], 'clean');
    assert.equal(morph['validated'], true, `${target}: validated`);
    assert.equal(morph['typechecked'], true, `${target}: typechecked`);
    assert.equal(morph['target'], target);
    assert.equal(morph['source'], 'publish/PressButton.tsx');
  }
  const vue = list(readJson(join(out, 'vue', 'press-button.json'))['files']).map(record);
  assert.equal(vue[0]?.['path'], 'publish/PressButton.vue');
  assert.match(String(vue[0]?.['content']), /<template>/);
  const svelte = list(readJson(join(out, 'svelte', 'press-button.json'))['files']).map(record);
  assert.equal(svelte[0]?.['path'], 'publish/PressButton.svelte');
});

test('publish: every item and every index entry reads through the Milestone B parser; shared files follow as dependencies', async () => {
  for (const target of PUBLISH_TARGETS) {
    const registry = result.registries.find((r) => r.target === target);
    assert.ok(registry);
    for (const rel of [...registry.items, ...registry.shared]) {
      const text = readFileSync(join(out, rel), 'utf8');
      const item = parseRegistryItem(text, rel);
      assert.equal(`${target}/${item.name}.json`, rel);
      assert.ok(item.files.length >= 1 && item.files.every((f) => f.content.length > 0));
    }
  }
  // the motion helper both motion components need is one item of its own, written once, and each of them depends on it
  const helper: Record<WebTarget, string | null> = { vue: null, svelte: 'motion-action', angular: 'motion-directive' };
  for (const target of PUBLISH_TARGETS) {
    const name = helper[target];
    if (!name) {
      assert.deepEqual(result.registries.find((r) => r.target === target)?.shared, [], `${target} needs no helper file`);
      continue;
    }
    assert.deepEqual(result.registries.find((r) => r.target === target)?.shared, [`${target}/${name}.json`]);
    const shared = parseRegistryItem(readFileSync(join(out, target, `${name}.json`), 'utf8'), name);
    assert.equal(shared.type, 'registry:lib');
    const usedBy = record(record(readJson(join(out, target, `${name}.json`))['meta'])['morph'])['usedBy'];
    assert.deepEqual(usedBy, ['hover-tile', 'spring-card']);
    for (const user of ['spring-card', 'hover-tile']) {
      const loaded = await loadRegistryItems(join(out, target, `${user}.json`));
      assert.deepEqual(loaded.items.map((i) => i.item.name), [user, name], `${target}/${user} loads with its helper`);
      assert.deepEqual(loaded.skipped, []);
      const paths = loaded.items.flatMap((i) => i.item.files.map((f) => f.path));
      assert.equal(new Set(paths).size, paths.length, 'no file is in two items');
    }
    // a component with nothing shared depends on nothing
    assert.deepEqual(parseRegistryItem(readFileSync(join(out, target, 'press-button.json'), 'utf8'), 'p').registryDependencies, []);
    // npm packages the files import are the item's dependencies (the framework itself is not)
    assert.ok(shared.dependencies.includes('motion'), `${target}: the helper declares motion`);
    assert.ok(!shared.dependencies.some((d) => d === 'svelte' || d === 'vue' || d.startsWith('@angular/')));
  }
});

test('publish: the scorecard counts clean, partial and unsupported per target and lists what has no item', () => {
  const card: Scorecard = JSON.parse(readFileSync(join(out, 'scorecard.json'), 'utf8'));
  assert.deepEqual(card.targets, [...PUBLISH_TARGETS]);
  assert.equal(card.components.length, 4);
  assert.equal(card.folder, 'publish');
  assert.equal(card.verify, false);
  for (const target of PUBLISH_TARGETS) {
    const row = card.totals[target];
    assert.deepEqual(row?.counts, { clean: 3, partial: 0, unsupported: 1 }, target);
    assert.equal(row?.published, 3);
    const stamp = card.components.find((c) => c.file.endsWith('Stamp.tsx'));
    assert.equal(stamp?.targets[target]?.status, 'unsupported');
    assert.equal(stamp?.targets[target]?.published, false);
    assert.equal(stamp?.targets[target]?.item, undefined);
    assert.ok(stamp?.targets[target]?.codes.length, 'the codes say why');
    for (const name of ['press-button', 'spring-card', 'hover-tile']) {
      const c = card.components.find((x) => x.name === name);
      assert.equal(c?.targets[target]?.published, true, `${target}/${name}`);
      assert.equal(c?.targets[target]?.item, `${target}/${name}.json`);
      assert.equal(c?.targets[target]?.verify, undefined, 'no verify without --verify');
    }
  }
  const md = readFileSync(join(out, 'SCORECARD.md'), 'utf8');
  assert.match(md, /^# Publish scorecard/);
  assert.match(md, /\| vue \| 3 \| 0 \| 1 \| 3 \|/);
  assert.match(md, /\| svelte \| 3 \| 0 \| 1 \| 3 \|/);
  assert.match(md, /\| angular \| 3 \| 0 \| 1 \| 3 \|/);
  assert.match(md, /\| publish\/PressButton\.tsx \| clean \| clean \| clean \|/);
  assert.match(md, /## Unsupported \(no item\)\n\n- `publish\/Stamp\.tsx` on vue, svelte, angular/);
  assert.doesNotMatch(md, /## Verify/);
});

test('publish: nothing leaks a local path, and every write stays under --out', () => {
  const found = readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(out.length + 1).split(sep).join('/')).sort();
  assert.deepEqual(found, [...result.written].sort(), 'the folder holds exactly what publish says it wrote');
  assert.ok(result.written.every((p) => !p.startsWith('/') && !p.includes('..') && !p.includes(':')));
  for (const rel of found) {
    const text = readFileSync(join(out, rel), 'utf8');
    assert.ok(!text.includes(PACKAGE_ROOT.split(sep).join('/')) && !text.includes(PACKAGE_ROOT), `${rel} names no local folder`);
    assert.ok(!text.includes(out.split(sep).join('/')) && !text.includes(out), `${rel} does not name the out folder`);
  }
  assert.ok(messages.some((m) => /^compiling 1\/4 /.test(m)), 'progress was reported');
});

test('publish: item names are kebab-cased file names, taken from the path when two files share one', () => {
  assert.equal(kebab('PressButton'), 'press-button');
  assert.equal(kebab('XMLHttpRequest'), 'xml-http-request');
  assert.equal(kebab('../Evil/Name'), 'evil-name');
  assert.equal(kebab('a b_c.d'), 'a-b-c-d');
  assert.equal(kebab('---'), '');
  const names = itemNames(['ui/Button.tsx', 'forms/Button.tsx', 'Card.tsx', 'a/index.tsx', 'b/index.tsx', 'c/Card.tsx']);
  assert.deepEqual([...names.values()], ['ui-button', 'forms-button', 'card', 'a-index', 'b-index', 'c-card']);
  assert.equal(new Set(names.values()).size, names.size);
  for (const name of names.values()) assert.match(name, /^[A-Za-z0-9][A-Za-z0-9._-]*$/);
});

test('publish: --base-url becomes the shared-file dependency and the index homepage, and must be a plain https URL', async () => {
  const dir = scratch();
  const small = await publishFolder(FIXTURE, { out: dir, targets: ['svelte'], include: ['ui'], baseUrl: 'https://registry.example.test/r/' });
  assert.deepEqual(small.registries.map((r) => r.target), ['svelte']);
  assert.ok(!existsSync(join(dir, 'vue')), 'only the asked target is written');
  const item = parseRegistryItem(readFileSync(join(dir, 'svelte', 'spring-card.json'), 'utf8'), 'x');
  assert.deepEqual(item.registryDependencies, ['https://registry.example.test/r/svelte/motion-action.json']);
  const index = readJson(join(dir, 'svelte', 'registry.json'));
  assert.equal(index['homepage'], 'https://registry.example.test/r');
  assert.equal(small.scorecard.baseUrl, 'https://registry.example.test/r');
  assert.equal(small.scorecard.components.length, 2);
  for (const bad of ['http://registry.example.test/r', 'registry.example.test', 'https://user:pass@registry.example.test/r', 'https://registry.example.test/r?x=1', 'file:///etc/passwd']) {
    await rejects(publishFolder(FIXTURE, { out: dir, baseUrl: bad }), 'publish-base-url');
  }
});

test('publish: an empty folder, no target and a missing folder are refused before anything is written', async () => {
  const dir = scratch();
  const empty = scratch();
  await rejects(publishFolder(empty, { out: dir }), 'publish-empty', /No component files/);
  await rejects(publishFolder(FIXTURE, { out: dir, targets: [] }), 'publish-targets');
  await rejects(publishFolder(join(empty, 'nope'), { out: dir }), 'not-found');
  assert.deepEqual(readdirSync(dir), [], 'nothing was written');
  assert.ok(statSync(dir).isDirectory());
});

test('publish then add: add reads the emitted item through the same parser and loader, and refuses it with its own message, because it holds Vue, Svelte or Angular code and add converts React', async () => {
  for (const [target, name] of [['vue', 'press-button'], ['svelte', 'spring-card'], ['angular', 'hover-tile']] as const) {
    const project = scratch();
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'app', private: true, dependencies: { [target === 'angular' ? '@angular/core' : target]: '^1.0.0' } }));
    const into = join(project, 'src');
    let caught: unknown = null;
    try {
      await addFromRegistry(join(out, target, `${name}.json`), { projectDir: project, out: into });
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof MorphError, `${target}: add refused`);
    assert.equal(caught.code, 'registry-item');
    assert.match(caught.message, new RegExp(`^${name} has no component file to convert`));
    assert.ok(!existsSync(into), `${target}: nothing was written`);
  }
});

// the CLI runs `main` when it is loaded, so these spawn the built file, as a user does
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');
function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 120_000 });
  assert.equal(r.error, undefined, `the CLI ran (${r.error ? String(r.error) : ''})`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('antheo-morph publish: runs end to end, prints the totals and exits 0 when items were written', () => {
  const dir = scratch();
  const r = run('publish', join(FIXTURE, 'ui'), '--out', dir, '--target', 'svelte', '--base-url', 'https://registry.example.test/r', '--json');
  assert.equal(r.status, 0, r.stderr);
  const data = record(JSON.parse(r.stdout));
  assert.deepEqual(list(data['registries']).map((x) => record(x)['target']), ['svelte']);
  assert.ok(existsSync(join(dir, 'svelte', 'registry.json')));
  assert.ok(existsSync(join(dir, 'svelte', 'motion-action.json')));
  const text = run('publish', join(FIXTURE, 'ui'), '--out', dir, '--target', 'svelte');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /2 component files from ui, published under /);
  assert.match(text.stdout, /svelte\s+clean 2  partial 0  unsupported 0  items 2 \(\+1 shared\)/);
});

test('antheo-morph publish: exits 2 and still writes the scorecard when no component could be published', () => {
  const dir = scratch();
  const project = scratch();
  writeFileSync(join(project, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true } }\n');
  writeFileSync(join(project, 'Stamp.tsx'), readFileSync(join(FIXTURE, 'Stamp.tsx'), 'utf8'));
  const r = run('publish', project, '--out', dir, '--target', 'svelte');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stdout, /no item: Stamp\.tsx on svelte: unsupported/);
  assert.deepEqual(readdirSync(join(dir, 'svelte')), ['registry.json'], 'an index with no items, and no item file');
  assert.deepEqual(list(readJson(join(dir, 'svelte', 'registry.json'))['items']), []);
  assert.match(readFileSync(join(dir, 'SCORECARD.md'), 'utf8'), /## Unsupported \(no item\)\n\n- `Stamp\.tsx` on svelte/);
});

test('antheo-morph publish: flags are checked before any work', () => {
  assert.match(run('publish', FIXTURE).stderr, /publish needs --out <folder>/);
  assert.match(run('publish', FIXTURE, '--out', 'x', '--target', 'react-native').stderr, /Unknown value "react-native"/);
  assert.match(run('publish', FIXTURE, '--out', 'x', '--base-url', 'http://registry.example.test').stderr, /--base-url must be a plain https URL/);
  assert.match(run('publish', FIXTURE, '--out', 'x', '--fonts').stderr, /--fonts applies to convert, batch and verify, not publish/);
  assert.match(run('publish', FIXTURE, '--out', 'x', '--bridge').stderr, /--bridge applies to convert, batch and add, not publish/);
  assert.match(run('publish', FIXTURE, '--out', 'x', '--report', 'r.json').stderr, /--report applies to batch, not publish/);
  assert.match(run('batch', FIXTURE, '--verify').stderr, /--verify applies to publish, not batch/);
  assert.match(run('convert', 'Button.tsx', '--base-url', 'https://registry.example.test').stderr, /--base-url applies to publish, not convert/);
  assert.match(run('publish', '--help').stdout, /antheo-morph publish <folder> --out <folder>/);
});
