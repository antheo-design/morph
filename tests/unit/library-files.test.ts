/**
 * The TypeScript work one process shares between its programs (the type oracle, extract-UI, the bridge, the Vue and
 * Svelte checks, the Angular compiler): the options of the project's tsconfig, read without listing the project, and
 * the installed declaration files, parsed once. What a program works out from them is its own, and a tsconfig that
 * changed between two conversions is read again (tests/unit/upgraded-package.test.ts has the packages).
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { compile } from '../../src/index.js';
import { makeProject } from '../../src/analyzer/deps.js';
import { bridgeProgram } from '../../src/bridge/props.js';
import { SliceChecker } from '../../src/ir/extract-ui-types.js';
import { TypeOracle } from '../../src/ir/oracle.js';
import { LibraryFiles, sourceHost } from '../../src/typecheck/library-files.js';
import { startCompile } from '../../src/utils/freshness.js';
import { projectCompilerOptions, reactSourceOptions } from '../../src/utils/tsconfig.js';
import type { WebTarget } from '../../src/types.js';
import { tempProject } from '../helpers.js';

const { readFile, readDirectory } = ts.sys;
/** how often each installed declaration file was read from disk, since the process started */
const reads = new Map<string, number>();
/** the folders TypeScript was asked to list */
const listed: string[] = [];
ts.sys.readFile = (path, encoding) => {
  if (/\.d\.[cm]?ts$/.test(path) && path.includes('node_modules')) reads.set(path.replace(/\\/g, '/'), (reads.get(path.replace(/\\/g, '/')) ?? 0) + 1);
  return readFile(path, encoding);
};
ts.sys.readDirectory = (path, ...rest) => {
  listed.push(path);
  return readDirectory(path, ...rest);
};
after(() => {
  ts.sys.readFile = readFile;
  ts.sys.readDirectory = readDirectory;
});

const WEB: WebTarget[] = ['vue', 'svelte', 'angular'];

const COUNTER = `import { useState } from 'react';
export function Counter({ step }: { step: number }) {
  const [count, setCount] = useState(0);
  const next = count + step;
  const shown = [count, next].map((n) => n.toFixed(1));
  return <button onClick={() => setCount(next)}>{shown.join(', ')}</button>;
}
`;

test('the targets of a process read an installed declaration file once between them', { timeout: 240_000 }, async () => {
  const p = tempProject({ 'Counter.tsx': COUNTER, 'Again.tsx': COUNTER.replace('Counter', 'Again') });
  try {
    for (const name of ['Counter.tsx', 'Again.tsx']) {
      const r = await compile(p.file(name), { targets: WEB });
      for (const tr of r.targets) assert.equal(tr.status, 'clean', `${tr.target}: ${tr.diagnostics.map((d) => d.message).join(' | ')}`);
    }
    const dom = [...reads].filter(([path]) => path.endsWith('/typescript/lib/lib.dom.d.ts'));
    assert.deepEqual(dom.map(([, times]) => times), [1], 'the DOM library, which every program loads');
    const again = [...reads].filter(([, times]) => times > 1);
    assert.deepEqual(again, [], 'no declaration file is read twice');
  } finally {
    p.remove();
  }
});

test('the options of a tsconfig are read without listing the project', { timeout: 240_000 }, async () => {
  const p = tempProject({ 'Counter.tsx': COUNTER, 'src/deep/other.ts': 'export const other = 1;\n' });
  try {
    listed.length = 0;
    await compile(p.file('Counter.tsx'), { targets: WEB });
    const project = makeProject(p.file('Counter.tsx'));
    const files = [p.file('Counter.tsx')];
    // each part that opens a program of its own over the React source
    assert.equal(new TypeOracle(project, files).typeOf(p.file('Counter.tsx'), 'Counter', 'count')?.type, 'TSNumberKeyword');
    assert.ok(new SliceChecker(project, files).checker);
    assert.equal(bridgeProgram(project, files).getCompilerOptions().jsx, ts.JsxEmit.ReactJSX);
    assert.deepEqual(listed, []);
  } finally {
    p.remove();
  }
});

test('a target converted alone and with the others is the same output', { timeout: 240_000 }, async () => {
  const p = tempProject({ 'Counter.tsx': COUNTER });
  try {
    const together = await compile(p.file('Counter.tsx'), { targets: WEB });
    for (const target of WEB) {
      const alone = await compile(p.file('Counter.tsx'), { targets: [target] });
      assert.deepEqual(alone.targets[0]?.files, together.targets.find((t) => t.target === target)?.files, target);
    }
  } finally {
    p.remove();
  }
});

test('programs share a parsed library file, each with its own checker, and never a file of the project', () => {
  const p = tempProject({ 'Counter.tsx': COUNTER });
  try {
    const options = { jsx: ts.JsxEmit.ReactJSX, strict: true, noEmit: true, skipLibCheck: true, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
    const programs = [ts.ScriptTarget.ES2020, ts.ScriptTarget.ESNext].map((target) => ts.createProgram([p.file('Counter.tsx')], { ...options, target, lib: ['lib.dom.d.ts', 'lib.esnext.d.ts'] }, sourceHost({ ...options, target })));
    const [a, b] = programs.map((program) => program.getSourceFiles().find((f) => f.fileName.endsWith('lib.dom.d.ts')));
    assert.ok(a);
    assert.equal(a, b);
    assert.notEqual(programs[0]?.getTypeChecker(), programs[1]?.getTypeChecker());
    const [own, other] = programs.map((program) => program.getSourceFile(p.file('Counter.tsx')));
    assert.ok(own && other);
    assert.notEqual(own, other);
  } finally {
    p.remove();
  }
});

test('past its limit the store drops the libraries of the conversions longest ago, never one in use', () => {
  const lib = (name: string): string => `export declare const ${name}: string;\n`.padEnd(1000);
  const p = tempProject(Object.fromEntries(['a', 'b', 'c', 'd'].map((n) => [`node_modules/${n}/index.d.ts`, lib(n)])));
  const store = new LibraryFiles(2500);
  const host = store.share(ts.createCompilerHost({}, true));
  const parse = (name: string): ts.SourceFile | undefined => host.getSourceFile(p.file(`node_modules/${name}/index.d.ts`), ts.ScriptTarget.ES2022);
  try {
    startCompile();
    const a = parse('a');
    const b = parse('b');
    assert.ok(a && b);
    startCompile();
    // this conversion uses `a`, so `b` is what goes when `c` takes the store past its limit
    assert.equal(parse('a'), a);
    parse('c');
    assert.equal(store.size, 2);
    assert.equal(parse('a'), a);
    assert.notEqual(parse('b'), b);
    startCompile();
    for (const n of ['a', 'b', 'c', 'd']) parse(n);
    assert.equal(store.size, 4, 'a conversion that needs more than the limit keeps what it uses');
    startCompile();
    parse('d');
    writeFileSync(p.file('node_modules/a/index.d.ts'), lib('upgraded'));
    assert.ok(parse('a')?.text.includes('upgraded'));
    assert.ok(store.size <= 3);
  } finally {
    p.remove();
  }
});

test('tsconfig options are kept until the tsconfig, or a file it extends, changes', () => {
  const p = tempProject({
    'tsconfig.json': '{ "extends": ["./base.json", "./later.json"], "compilerOptions": { "jsx": "react-jsx" } }\n',
    'base.json': '{ "extends": "./root.json" }\n',
    'root.json': '{ "compilerOptions": { "strict": true, "lib": ["es2020"] } }\n',
  });
  const read = (): Readonly<ts.CompilerOptions> | null => projectCompilerOptions(ts, p.dir);
  // (a file written twice within the disk's clock tick with the same length has the same stamp: the sizes differ here)
  const write = (name: string, text: string): void => writeFileSync(join(p.dir, name), text);
  try {
    startCompile();
    const first = read();
    assert.deepEqual([first?.strict, first?.lib], [true, ['lib.es2020.d.ts']]);
    startCompile();
    assert.equal(read(), first, 'nothing changed: not read again');

    write('root.json', '{ "compilerOptions": { "strict": false, "lib": ["es2022", "dom"] } }\n');
    assert.equal(read(), first, 'one conversion sees one tsconfig');
    startCompile();
    assert.deepEqual([read()?.strict, read()?.lib], [false, ['lib.es2022.d.ts', 'lib.dom.d.ts']], 'the far end of the extends chain');

    write('later.json', '{ "compilerOptions": { "lib": ["esnext"] } }\n');
    startCompile();
    assert.deepEqual(read()?.lib, ['lib.esnext.d.ts'], 'a file extends names that was not there before');

    write('tsconfig.json', '{ "compilerOptions": { "jsx": "preserve" } }\n');
    startCompile();
    assert.deepEqual([read()?.jsx, read()?.strict], [ts.JsxEmit.Preserve, undefined]);

    write('tsconfig.json', '{ "compilerOptions": \n');
    startCompile();
    assert.equal(read(), null, 'one that does not parse');
  } finally {
    p.remove();
  }
});

test('a tsconfig with a syntax error is left out, and the conversion goes on', { timeout: 120_000 }, async () => {
  const p = tempProject({ 'tsconfig.json': '{ "compilerOptions": { "strict": true, } "include": [ }\n', 'Counter.tsx': COUNTER });
  try {
    const r = await compile(p.file('Counter.tsx'), { targets: WEB });
    for (const tr of r.targets) assert.equal(tr.status, 'clean', `${tr.target}: ${tr.diagnostics.map((d) => d.message).join(' | ')}`);
  } finally {
    p.remove();
  }
});

test('a TypeScript with no file system, as in the browser build, takes a tsconfig as if there were none', () => {
  const p = tempProject({});
  try {
    const inBrowser: typeof ts = { ...ts, sys: undefined as unknown as ts.System };
    assert.equal(projectCompilerOptions(inBrowser, p.dir), null);
    assert.equal(reactSourceOptions(inBrowser, p.dir).jsx, ts.JsxEmit.ReactJSX);
  } finally {
    p.remove();
  }
});

test('a project without a tsconfig has no options, until it gets one', () => {
  const p = tempProject({ 'nested/file.ts': 'export {};\n' });
  try {
    const root = join(p.dir, 'nested');
    startCompile();
    assert.equal(projectCompilerOptions(ts, root), null);
    writeFileSync(join(root, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }\n');
    startCompile();
    assert.equal(projectCompilerOptions(ts, root)?.strict, true);
  } finally {
    p.remove();
  }
});
