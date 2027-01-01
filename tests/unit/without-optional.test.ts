/**
 * Morph where npm left the optional packages out, which it does without an error on a Node version Angular does not accept
 * (0.4.1). In 0.4.0 the first thing a command did was to load Angular's compiler, whatever it was asked for, and this
 * machine has the package, so no test saw it. Here the program runs in a process of its own in which none of the optional
 * packages can be found.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withoutAngular } from '../../src/readers/index.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';

const CLI = resolve(fileURLToPath(import.meta.url), '..', '..', '..', 'src', 'cli.js');
const API = resolve(CLI, '..', 'index.js');
const { optionalDependencies } = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { optionalDependencies: Record<string, string> };

const COUNTER = `import { useState } from 'react';
export function Counter({ step = 1 }: { step?: number }) {
  const [count, setCount] = useState(0);
  return <button type="button" onClick={() => setCount((c) => c + step)}>{count}</button>;
}
`;
/** Answers for an optional package what Node answers for one that is not installed. */
const HOOKS = `const LEFT_OUT = ${JSON.stringify(Object.keys(optionalDependencies))};
export async function resolve(specifier, context, next) {
  const name = LEFT_OUT.find((n) => specifier === n || specifier.startsWith(n + '/'));
  if (name) throw Object.assign(new Error("Cannot find package '" + name + "' imported from " + context.parentURL), { code: 'ERR_MODULE_NOT_FOUND' });
  return next(specifier, context);
}
`;

describe('without the optional packages', () => {
  let project: ReturnType<typeof tempProject>;
  before(() => {
    project = tempProject({ 'Counter.tsx': COUNTER, 'hooks.mjs': HOOKS, 'start.mjs': `import { register } from 'node:module';\nregister('./hooks.mjs', import.meta.url);\n` });
  });
  after(() => project.remove());

  const node = (args: string[], input = ''): { status: number | null; text: string } => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', pathToFileURL(project.file('start.mjs')).href, ...args], { cwd: project.dir, encoding: 'utf8', input });
    return { status, text: stdout + stderr };
  };

  it('the packages are really out of reach in that process', () => {
    const { status, text } = node(['--input-type=module', '-e', `await import('@angular/compiler')`]);
    assert.notEqual(status, 0);
    assert.match(text, /Cannot find package '@angular\/compiler'/);
  });

  it('converts to Vue, Svelte and React Native, and proves what it wrote', () => {
    const { status, text } = node([CLI, 'convert', 'Counter.tsx', '--target', 'vue,svelte,react-native', '--out', 'out']);
    assert.equal(status, 0, text);
    for (const target of ['vue', 'svelte', 'react-native']) assert.match(text, new RegExp(`${target}.*: (?:clean|partial), passes its compiler, .*parts proved the same`), text);
    assert.ok(existsSync(project.file('out/vue/Counter.vue')));
  });

  it('proves, and runs a folder without Angular', () => {
    const proved = node([CLI, 'prove', 'Counter.tsx', '--target', 'vue']);
    assert.equal(proved.status, 0, proved.text);
    const batch = node([CLI, 'batch', '.', '--out', 'out-batch']);
    assert.equal(batch.status, 0, batch.text);
    assert.match(batch.text, /angular.*not run: the optional Angular packages are not installed here/);
  });

  it('starts the MCP server', () => {
    const hello = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };
    const { text } = node([CLI, 'mcp'], `${JSON.stringify(hello)}\n`);
    assert.match(text, /"id":1,"result":/);
  });

  it('can be imported and used from code', () => {
    const { status, text } = node(['--input-type=module', '-e', `const { compile } = await import(${JSON.stringify(pathToFileURL(API).href)});
const { targets } = await compile('Counter.tsx', { targets: ['vue', 'svelte'] });
console.log(targets.map((t) => t.status).join(' '));`]);
    assert.equal(status, 0, text);
    assert.match(text, /clean clean/);
  });

  it('says which packages to add when Angular is asked for', () => {
    const { status, text } = node([CLI, 'convert', 'Counter.tsx', '--target', 'angular']);
    assert.notEqual(status, 0);
    assert.match(text, /Angular output needs the optional dependencies @angular\/compiler-cli/);
    assert.doesNotMatch(text, /ERR_MODULE_NOT_FOUND|Cannot find package/);
  });
});

describe('a reader that could not be loaded', () => {
  const failure = (message: string, code?: string): Error => Object.assign(new Error(message), code ? { code } : {});

  it('names the packages when it was Angular that is missing', () => {
    assert.throws(() => withoutAngular(failure(`Cannot find package '@angular/compiler' imported from x.js`, 'ERR_MODULE_NOT_FOUND')), { code: 'angular-missing', message: /@angular\/compiler-cli, @angular\/core/ });
  });

  it('hides no other failure', () => {
    for (const error of [failure(`Cannot find module './gone.js'`, 'ERR_MODULE_NOT_FOUND'), failure('a fault of our own')]) assert.throws(() => withoutAngular(error), (thrown) => thrown === error);
  });
});
