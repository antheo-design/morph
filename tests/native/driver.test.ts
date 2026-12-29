import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import * as t from '@babel/types';
import { parseSource } from '../../src/analyzer/parse.js';
import { namesRead } from '../../src/targets/native/tree.js';
import type { NativePass } from '../../src/targets/native/plan.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { throughPasses as run } from './passes.js';

const asks = (apply: NonNullable<NativePass['apply']>): NativePass => ({ name: 'test', apply });

test('the source stays as written: state, effects and exports are not touched', async () => {
  const source = `import { useEffect, useState } from 'react';

export function useCount(start: number) {
  const [count, setCount] = useState(start);
  useEffect(() => {
    document.title = String(count);
  }, [count]);
  return { count, add: () => setCount((c) => c + 1) };
}
`;
  const { text } = await run({ 'use-count.ts': source }, []);
  assert.ok(t.isNodesEquivalent(parseSource(text('use-count.ts'), 'a.ts').program, parseSource(source, 'a.ts').program), text('use-count.ts'));
});

test('a name asked for stays clear of a name the source declares', async () => {
  const { text } = await run({ 'card.tsx': "function Text() { return null; }\nexport function Card() { return <Text/>; }\n" }, [
    asks((ctx) => {
      const local = ctx.use('react-native', 'Text');
      assert.equal(ctx.use('react-native', 'Text'), local);
      ctx.prelude.module.push(t.expressionStatement(t.identifier(local)));
    }),
  ]);
  assert.match(text('card.tsx'), /import \{ Text as NativeText \} from 'react-native';/);
});

test('an import nothing uses any more is left out, and so is a style sheet', async () => {
  const { text, packages } = await run({ 'a.tsx': "import { cx, type Kind } from './b';\nimport './a.css';\nimport { icon, other } from 'some-icons';\nexport const A = () => <i title={cx(icon)}/>;\nexport type K = Kind;\n", 'b.ts': "export const cx = (s: string) => s;\nexport type Kind = 'a';\n", 'a.css': '.a{}' }, []);
  assert.doesNotMatch(text('a.tsx'), /a\.css|other/);
  assert.match(text('a.tsx'), /import \{ cx, type Kind \} from '\.\/b';/);
  assert.deepEqual([...packages.keys()], ['some-icons']);
});

test('a type and a value of one module share one import; a type alone is a type import', async () => {
  const { text } = await run({ 'a.ts': 'export const a = 1;\n' }, [
    asks((ctx) => {
      const props = ctx.use('react-native', 'ViewProps', { type: true });
      ctx.prelude.module.push(t.tsTypeAliasDeclaration(t.identifier('P'), null, t.tsTypeReference(t.identifier(props))));
    }),
  ]);
  assert.match(text('a.ts'), /import type \{ ViewProps \} from 'react-native';/);
});

test('statements asked for the top of an arrow component give it a body', async () => {
  const { text } = await run({ 'a.tsx': 'export const A = () => <b/>;\n' }, [
    {
      name: 'test',
      analyse: (ctx) => {
        t.traverseFast(ctx.ast, (n) => {
          if (t.isArrowFunctionExpression(n) && typeof n.start === 'number') ctx.prelude.component.set(n.start, [t.expressionStatement(t.identifier('here'))]);
        });
      },
    },
  ]);
  assert.match(text('a.tsx'), /=> \{\s*here;\s*return <b ?\/>;\s*\}/);
});

test('a pass that fails on one file is reported there, and the other files are still written', async () => {
  const { files, diagnostics } = await run({ 'a.tsx': "import { b } from './b';\nexport const A = () => <i>{b}</i>;\n", 'b.ts': 'export const b = 1;\n' }, [
    { name: 'test', analyse: (ctx) => { if (ctx.rel === 'a.tsx') throw new Error('no'); } },
  ]);
  assert.deepEqual(files.map((f) => f.path), ['b.ts']);
  assert.deepEqual(diagnostics.map((d) => [d.code, d.severity, d.file]), [['emit-failed', 'error', 'a.tsx']]);
});

test('names read: values, types and tags, not property or attribute names', () => {
  const read = namesRead(parseSource("const x: Kind = a.b; const y = <Tag.Part label={v} {...rest}/>; type Z = NS.Inner; class C extends Base<Arg> {}", 'x.tsx').program.body);
  for (const name of ['Kind', 'a', 'Tag', 'v', 'rest', 'NS', 'Base', 'Arg']) assert.ok(read.has(name), name);
  for (const name of ['b', 'Part', 'label', 'Inner']) assert.ok(!read.has(name), name);
});

test('the helper file is what native-runtime/ holds', () => {
  execFileSync(process.execPath, [join(PACKAGE_ROOT, 'scripts', 'native-runtime.mjs'), '--check'], { stdio: 'pipe' });
});
