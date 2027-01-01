import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prove } from '../../src/proof/index.js';
import type { FormSource } from '../../src/form/types.js';
import { readerOf } from '../../src/readers/index.js';
import { unit } from './forms.js';
import { told } from './told.js';

const READERS = { react: await readerOf('react'), vue: await readerOf('vue'), svelte: await readerOf('svelte'), angular: await readerOf('angular'), 'react-native': await readerOf('react-native') };

/**
 * A name that is read above the line that declares it: JavaScript throws, and the component never shows. Both files hold
 * the same parts, so only their order gives it away.
 */
const HEAD = `
  import { useOutside } from './outside'
  component Menu({ list, onPick }: { list: string[]; onPick?: (n: number) => void })`;
const VIEW = `
  view <p on:click={() => onPick?.(n)}>{n}</p>`;

function report(steps: readonly string[], order: readonly number[], source: FormSource): ReturnType<typeof prove>[number] {
  const text = (of: readonly string[]): string => `${HEAD}\n  ${of.join('\n  ')}${VIEW}`;
  return prove([unit('react', text(steps))], [unit(source, text(order.map((i) => steps[i]!)))])[0]!;
}
const early = (r: ReturnType<typeof report>): string[] => r.obligations.filter((o) => o.id.startsWith('Menu/order/')).map((o) => `${o.verdict} ${o.id.slice(11)}`);

/** what it is, the steps in their right order, the order in the other file, what is read too early, and in which frameworks */
const CASES: [string, string[], number[], string[], FormSource[]?][] = [
  ['a function given to a hook', ['cell n: number = 0', 'function close = () => { $write(n, 0) }', 'hook { out } = useOutside(close)'], [0, 2, 1], ['open close']],
  ['the same in a function, which runs later', ['cell n: number = 0', 'function close = () => { $write(n, 0) }', 'hook { out } = useOutside(() => close())'], [0, 2, 1], []],
  ['a value state starts with', ['derived first = list.length', 'cell n: number = first'], [1, 0], ['open first']],
  ['a value that is asked for on the spot by a method', ['derived first = list.length', 'cell n: number = list.map((x) => x.length + first).length'], [1, 0], ['open first']],
  ['a value that is worked out when somebody asks', ['cell n: number = 0', 'memo twice = n * 2'], [1, 0], []],
  ['a value that is kept from the start', ['cell n: number = 0', 'memo twice mount = n * 2'], [1, 0], ['open n']],
  ['what an effect follows: Vue reads it on the spot', ['cell n: number = 0', 'effect after [n] { console.log(n) }'], [1, 0], ['open n'], ['vue']],
  ['what an effect follows: Svelte reads it when the effect runs', ['cell n: number = 0', 'effect after [n] { console.log(n) }'], [1, 0], [], ['svelte']],
  ['the right order', ['cell n: number = 0', 'function close = () => { $write(n, 0) }', 'hook { out } = useOutside(close)'], [0, 1, 2], []],
];

for (const [what, steps, order, expected, sources = ['vue', 'svelte'] as FormSource[]] of CASES) {
  for (const source of sources) {
    test(`order in ${source}: ${what}`, () => {
      const r = report(steps, order, source);
      assert.deepEqual(early(r), expected, told(r));
      if (expected.length) assert.equal(r.verdict, 'open', told(r));
    });
  }
}

test('order: a function declaration is there above its line, and the report says that this was used', () => {
  const steps = ['cell n: number = 0', 'function close = function () { $write(n, 0) }', 'hook { out } = useOutside(close)'];
  const r = report(steps, [0, 2, 1], 'svelte');
  assert.deepEqual(early(r), []);
  assert.ok(r.outside.some((s) => /^`close` is a `function` declaration, so it is there above its own line too/.test(s)), told(r));
});

test('order: constants of the file', () => {
  const text = (a: string, b: string): string => `
  module ${a}
  module ${b}
  component Size({ n }: { n: number })
  view <p title={wide}>{n}</p>`;
  const [narrow, wide] = ['const narrow = 4;', 'const wide = narrow * 2;'];
  const both = prove([unit('react', text(narrow, wide))], [unit('vue', text(wide, narrow))])[0]!;
  assert.deepEqual(both.obligations.filter((o) => o.verdict !== 'proved').map((o) => o.id), ['Size/order/narrow'], told(both));
  const helper = 'function narrow() { return 4 }';
  const [early, late] = [text(`const wide = narrow() * 2;`, helper), text(helper, `const wide = narrow() * 2;`)];
  const fine = prove([unit('react', late)], [unit('vue', early)])[0]!;
  assert.equal(fine.verdict, 'proved', told(fine));
});

/** What Proof says of two files that are written out, read the way the real ones are. */
function files(react: string, output: string): string[] {
  const read = (side: 'react' | 'react-native', code: string) => READERS[side]!({ file: 'a.tsx', code, files: new Map() });
  const [r] = prove([read('react', react)], [read('react-native', output)]);
  return r!.obligations.filter((o) => /\/order\//.test(o.id)).map((o) => `${o.verdict} ${o.id}`);
}
const lamp = (head: string, body: string): string => `${head}\nexport function Lamp({ size = 4 }: { size?: number }) {\n${body}\n}`;

test('order: a hook that is called inside a line is there for the rest of that line', () => {
  const head = `import { useColorScheme, View } from 'react-native';`;
  const react = lamp('', `  return <div title="a" />;`);
  assert.deepEqual(files(react, lamp(head, `  const dark = useColorScheme() === 'dark';\n  return <View accessibilityLabel={dark ? 'a' : 'a'} />;`)), []);
  const late = files(react, lamp(head, `  const dark = scheme === 'dark';\n  const scheme = useColorScheme();\n  return <View accessibilityLabel={dark ? 'a' : 'a'} />;`));
  assert.equal(late.length, 1, late.join());
});

test('order: a list and the loop that fills it are one value, on the line of the list', () => {
  const body = (box: string): string => `  const cells = [];\n  const step = size * 2;\n  for (let i = 0; i < 3; i++) cells.push(<${box} key={i} id={String(i * step)} />);\n  return <${box}>{cells}</${box}>;`;
  assert.deepEqual(files(lamp('', body('div')), lamp(`import { View } from 'react-native';`, body('View'))), []);
});
