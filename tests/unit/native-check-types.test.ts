import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { validateNative } from '../../src/native-check/diagnostics.js';
import { nativeTypesRoot } from '../../src/native-check/index.js';
import { KIT, findings, needsKit, said } from '../native.js';
import { tempProject } from '../helpers.js';

const types = (code: string): string[] => said('types', code, { types: true });

test('a prop of the wrong type, a missing prop and a misspelt one are warnings with their line', needsKit, () => {
  assert.match(types("import { Pressable } from 'react-native';\nexport const A = () => <Pressable disabled=\"yes\" />;\n")[0] ?? '', /^warning 2: TS2322: Type 'string' is not assignable to type 'boolean/);
  assert.match(types("import { Text } from 'react-native';\nexport const A = () => <Text numberOfLine={2}>a</Text>;\n")[0] ?? '', /^warning 2: .*numberOfLine/);
  assert.match(types('function B(_: { id: string }) { return null; }\nexport const A = () => <B />;\n')[0] ?? '', /^warning 2: TS2741: Property 'id' is missing/);
  assert.deepEqual(types("import { Pressable, Text } from 'react-native';\nexport const A = () => <Pressable disabled onPress={() => {}}><Text numberOfLines={2}>a</Text></Pressable>;\n"), []);
});

test('types are strict, and a browser element is no native one', needsKit, () => {
  assert.match(types('export const f = (a) => a;\n')[0] ?? '', /implicitly has an 'any' type/);
  assert.match(types('export const f = (a: MediaQueryList) => a;\n')[0] ?? '', /Cannot find name 'MediaQueryList'/);
  // React's own types name HTMLDivElement, with nothing in it: the ref of a View is not one
  assert.match(types("import { useRef } from 'react';\nimport { View } from 'react-native';\nexport const A = () => { const box = useRef<HTMLDivElement>(null); return <View ref={box} />; };\n")[0] ?? '', /^warning 3: TS2322: Type 'RefObject<HTMLDivElement \| null>' is not assignable/);
  assert.match(types('export const f = (a: string | null) => a.length;\n')[0] ?? '', /'a' is possibly 'null'/);
});

test('the packages of the kit are typed: Reanimated, Skia, the icons', needsKit, () => {
  assert.match(types("import { withSpring } from 'react-native-reanimated';\nexport const a = withSpring(1, { stifness: 2 });\n")[0] ?? '', /stifness/);
  assert.match(types("import { Canvas, Circle } from '@shopify/react-native-skia';\nexport const A = () => <Canvas><Circle cx={1} cy={2} r=\"x\" color=\"red\" fit={3} /></Canvas>;\n")[0] ?? '', /^warning 2: /);
  assert.deepEqual(types("import { Check } from 'lucide-react-native';\nexport const A = () => <Check size={16} color=\"#fff\" />;\n"), []);
});

test('a DOMException is a class: a test for it says what an error is', needsKit, () => {
  const load = (use: string): string[] => types(`export async function load(run: () => Promise<void>) {\n  try { await run(); } catch (e) { if (e instanceof DOMException && ${use}) return null; throw e; }\n  return 1;\n}\n`);
  assert.deepEqual(load("e.name === 'AbortError'"), []);
  assert.match(load('e.nam')[0] ?? '', /^warning 2: .*'nam' does not exist/);
  assert.deepEqual(types("export const stop = new DOMException('Stopped', 'AbortError').message.length;\n"), []);
});

test('one fault is said once: the type check leaves out what the scope check found', needsKit, () => {
  const all = findings("import { gone } from './gone';\nexport function useA() {\n  const b = a + 1;\n  const a = 1;\n  return b + missing + gone;\n}\n", { types: true });
  assert.deepEqual(all.map((f) => [f.check, f.line]), [['scope', 1], ['scope', 3], ['scope', 5]]);
});

test('className does not hide the next wrong prop of the same element', needsKit, () => {
  assert.match(types("import { View } from 'react-native';\nexport const A = () => <View className=\"p-4\" acessible />;\n")[0] ?? '', /acessible/);
});

test('the project that has React Native is checked against its own, before the kit', needsKit, () => {
  assert.equal(nativeTypesRoot({ root: `${KIT}/node_modules/expo` }), nativeTypesRoot({ root: KIT ?? '' }));
  const kit = process.env['MORPH_NATIVE_KIT'];
  const p = tempProject({ 'package.json': '{}', 'node_modules/react-native/package.json': '{ "name": "react-native", "version": "0.80.0" }' });
  try {
    assert.equal(nativeTypesRoot({ root: `${p.dir}/src/deep` })?.toLowerCase(), p.dir.toLowerCase());
    process.env['MORPH_NATIVE_KIT'] = `${p.dir}/nothing`;
    assert.equal(nativeTypesRoot(null), null);
  } finally {
    process.env['MORPH_NATIVE_KIT'] = kit;
    p.remove();
  }
});

/** Runs `work` on a machine with no kit. */
async function withoutKit(work: () => Promise<void> | void): Promise<void> {
  const kit = process.env['MORPH_NATIVE_KIT'];
  delete process.env['MORPH_NATIVE_KIT'];
  try {
    await work();
  } finally {
    if (kit !== undefined) process.env['MORPH_NATIVE_KIT'] = kit;
  }
}

const GOOD = "import { Text, View } from 'react-native';\n\nexport function A() {\n  return (\n    <View>\n      <Text>a</Text>\n    </View>\n  );\n}\n";

test('output nobody type checked is never clean: it says so and what to install', async () => {
  await withoutKit(() => {
    const said = validateNative([{ path: 'A.tsx', contents: GOOD, kind: 'component' }], null, true);
    assert.deepEqual(said.map((d) => [d.code, d.severity, d.file]), [['rn-not-type-checked', 'warning', 'A.tsx']]);
    assert.match(said[0]?.message ?? '', /was not type checked: the project has no react-native.*MORPH_NATIVE_KIT/);
  });
  // turned off by the caller is not checked either
  assert.deepEqual(validateNative([{ path: 'A.tsx', contents: GOOD, kind: 'component' }], null, false).map((d) => d.code), ['rn-not-type-checked']);
});

test('good output that was checked has nothing said about it', needsKit, () => {
  assert.deepEqual(validateNative([{ path: 'A.tsx', contents: GOOD, kind: 'component' }], null, true), []);
});

test('a conversion carries the findings: an error refuses the output, a warning leaves it partial', needsKit, async () => {
  const p = tempProject({
    'Wide.tsx': "export function Wide() {\n  return <p>{typeof indexedDB.databases}</p>;\n}\n",
    'Dot.tsx': "export function Dot() {\n  return <div style={{ width: 8, height: 8 }} />;\n}\n",
  });
  try {
    const wide = (await compile(p.file('Wide.tsx'), { targets: ['react-native'], webViews: false })).targets[0];
    assert.equal(wide?.status, 'unsupported');
    assert.equal(wide?.validated, false);
    const name = wide?.diagnostics.find((d) => d.code === 'rn-phone-name');
    assert.match(name?.message ?? '', /^Wide\.tsx: line \d+: indexedDB does not exist on a phone/);
    assert.equal(name?.file, 'Wide.tsx');

    const dot = (await compile(p.file('Dot.tsx'), { targets: ['react-native'] })).targets[0];
    assert.equal(dot?.validated, true);
    assert.deepEqual(dot?.diagnostics.filter((d) => d.severity !== 'info'), []);
    assert.equal(dot?.status, 'clean');
    await withoutKit(async () => {
      const unchecked = (await compile(p.file('Dot.tsx'), { targets: ['react-native'] })).targets[0];
      assert.equal(unchecked?.status, 'partial');
      assert.equal(unchecked?.validated, true);
    });
  } finally {
    p.remove();
  }
});
