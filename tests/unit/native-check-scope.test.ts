import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findings, needsKit, said } from '../native.js';

// Each test plants one fault the checks must find, beside the same code without it, which they must let through.

test('a name declared twice in one scope is an error, and twice in two scopes is not', () => {
  const twice = said('scope', "export function A() {\n  const open = 1;\n  const open = 2;\n  return open;\n}\n");
  assert.equal(twice.length, 1);
  assert.match(twice[0] ?? '', /^error 3: open is declared twice in one scope \(lines 2 and 3\)/);
  assert.deepEqual(said('scope', "export function A() {\n  const open = 1;\n  return open;\n}\nexport function B() {\n  const open = 2;\n  return open;\n}\n"), []);
});

test('two functions of one name are an error, two overloads of one function are not', () => {
  assert.match(said('scope', 'export const a = 1;\nfunction pick() { return a; }\nfunction pick() { return a; }\npick();\n')[0] ?? '', /pick is declared twice/);
  assert.deepEqual(said('scope', 'export function pick(v: string): string;\nexport function pick(v: number): number;\nexport function pick(v: unknown): unknown { return v; }\n'), []);
});

test('a name nothing declares is an error once, however often it is read', () => {
  const lost = said('scope', 'export const a = () => cn(x) + cn(x);\n');
  assert.deepEqual(lost.map((m) => /^error 1: (\w+) is used and never imported or declared/.exec(m)?.[1]), ['cn', 'x']);
  assert.match(said('scope', "import { View } from 'react-native';\nexport const A = () => <View><ChevronDown /></View>;\n")[0] ?? '', /<ChevronDown> is used and never imported or declared, so rendering it throws/);
});

test('React used as a value without its import is an error, as a type it is not', () => {
  assert.match(said('scope', 'export const useIt = () => React.useState(0);\n')[0] ?? '', /React is used and never imported/);
  assert.deepEqual(said('scope', 'export const f = (node: React.ReactNode) => node;\n'), []);
});

test('typeof of a name nothing declares does not throw, so it is not an error', () => {
  assert.deepEqual(said('scope', "export const known = typeof SomeGlobal === 'undefined';\n"), []);
});

test('a value read before its line is an error, from a callback that runs later it is not', () => {
  assert.match(said('scope', 'export function useA() {\n  const b = a + 1;\n  const a = 1;\n  return b;\n}\n')[0] ?? '', /^error 2: a is read before the line that declares it/);
  assert.deepEqual(said('scope', 'export function useA() {\n  const b = () => a + 1;\n  const a = 1;\n  return b;\n}\n'), []);
});

test('a value read too early inside a callback that runs at once is an error TypeScript does not see', () => {
  const early = said('scope', `import { useState } from 'react';
import { useAnimatedStyle } from 'react-native-reanimated';
export function useFade() {
  const style = useAnimatedStyle(() => ({ opacity: open ? 1 : 0 }));
  const [open] = useState(false);
  return style;
}
`);
  assert.equal(early.length, 1);
  assert.match(early[0] ?? '', /^error 4: open is read before the line that declares it, by a callback that runs at once/);
  const right = said('scope', `import { useState } from 'react';
import { useAnimatedStyle } from 'react-native-reanimated';
export function useFade() {
  const [open] = useState(false);
  const style = useAnimatedStyle(() => ({ opacity: open ? 1 : 0 }));
  return style;
}
`);
  assert.deepEqual(right, []);
  // an effect runs after the whole component has
  assert.deepEqual(said('scope', "import { useEffect, useState } from 'react';\nexport function useLog() {\n  useEffect(() => console.log(open));\n  const [open] = useState(false);\n  return open;\n}\n"), []);
});

test('an import nothing uses is a note, not a fault', () => {
  const unused = findings("import { Text, View } from 'react-native';\nexport const A = () => <View />;\n");
  assert.deepEqual(unused.map((f) => [f.code, f.severity, f.line]), [['rn-unused-import', 'info', 1]]);
  assert.match(unused[0]?.message ?? '', /Text is imported from react-native and never used/);
});

test('an import of a file that is not in the output is an error, and one that is there is not', () => {
  const code = "import { cn } from './cn';\nexport const a = cn();\n";
  const missing = findings(code);
  assert.deepEqual(missing.map((f) => [f.code, f.severity]), [['rn-missing-file', 'error']]);
  assert.deepEqual(findings(code, { beside: { 'cn.ts': "export const cn = () => 'x';\n" } }), []);
});

test('a file is found the way Metro finds it: by its own ending, on both phones', () => {
  const size = "export const SIZE = 24;\n";
  const from = (path: string, beside: Record<string, string>): string[] => said('scope', `import { SIZE } from '${path}';\nexport const a = SIZE;\n`, { beside });
  // TypeScript reads ./size.js as size.ts, and Metro does not
  assert.match(from('./size.js', { 'size.ts': size })[0] ?? '', /^error 1: \.\/size\.js .*Write \.\/size\./);
  assert.deepEqual(from('./size', { 'size.ts': size }), []);
  assert.deepEqual(from('./size.js', { 'size.js': size }), []);
  assert.deepEqual(from('./size', { 'size/index.ts': size }), []);
  assert.deepEqual(from('./size', { 'size.native.ts': size }), []);
  assert.deepEqual(from('./size', { 'size.ios.ts': size, 'size.android.ts': size }), []);
  assert.match(from('./size', { 'size.ios.ts': size })[0] ?? '', /android/i, 'one phone has no file');
  assert.match(from('./size', { 'size.web.ts': size })[0] ?? '', /^error 1: /);
  // an import of a type is gone before Metro looks
  assert.deepEqual(said('scope', "import type { Size } from './size.js';\nexport const a = (s: Size) => s;\n", { beside: { 'size.ts': 'export type Size = number;\n' } }), []);
});

test('an import of a name its file does not export is an error', () => {
  const wrong = said('scope', "import { clsx } from './cn';\nexport const a = clsx();\n", { beside: { 'cn.ts': "export const cn = () => 'x';\n" } });
  assert.match(wrong[0] ?? '', /^error 1: \.\/cn exports no clsx/);
});

test('an import of a name a package does not export is an error, a type it exports is not', needsKit, () => {
  assert.match(said('scope', "import { Buton } from 'react-native';\nexport const A = () => <Buton />;\n", { types: true })[0] ?? '', /react-native exports no Buton/);
  assert.deepEqual(said('scope', "import { type ViewProps, View } from 'react-native';\nexport const A = (p: { v: ViewProps }) => <View accessible={p.v.accessible} />;\n", { types: true }), []);
});

test('a file that does not parse is an error', () => {
  const broken = findings('export const a = (;\n');
  assert.deepEqual(broken.map((f) => [f.code, f.severity, f.line]), [['rn-syntax', 'error', 1]]);
});

const hook = (body: string): string[] => said('scope', `import { useState } from 'react';\n${body}`).filter((m) => m.includes('React requires hooks'));

test('a hook in a callback, a condition, a loop or after a return is an error', () => {
  assert.match(hook('export const A = ({ all }: { all: number[] }) => all.map(() => useState(0)[0]);\n')[0] ?? '', /useState is called inside a callback/);
  assert.match(hook('export function A({ on }: { on: boolean }) {\n  if (on) useState(0);\n  return null;\n}\n')[0] ?? '', /^error 3: useState is called inside an if/);
  assert.match(hook('export function A({ on }: { on: boolean }) {\n  const a = on && useState(0);\n  return a ? 1 : 0;\n}\n')[0] ?? '', /inside a condition/);
  assert.match(hook('export function A({ all }: { all: number[] }) {\n  for (const _ of all) useState(0);\n  return null;\n}\n')[0] ?? '', /inside a loop/);
  assert.match(hook('export function A({ on }: { on: boolean }) {\n  if (on) return null;\n  const [a] = useState(0);\n  return a;\n}\n')[0] ?? '', /after an early return/);
  assert.match(hook('export function A() {\n  const [a] = useState(0);\n  const set = () => useState(1);\n  return <P onPress={set} a={a} />;\n}\n')[0] ?? '', /^error 5: set calls useState and is given to onPress/);
  assert.match(hook('export const first = useState(0);\n')[0] ?? '', /outside a component/);
});

test('hooks at the top of a component, a hook, or a wrapped component are right', () => {
  assert.deepEqual(hook(`import { forwardRef, memo } from 'react';
export function Card() {
  const [a] = useState(() => 0);
  if (a) return null;
  return a;
}
export const useCount = () => useState(0);
export const Row = memo(() => { useState(0); return null; });
export const Field = forwardRef(function (_props: object, _ref) { useState(0); return null; });
`), []);
});

test('a component without a name of its own is one: an export default, and what a wrapper is given', () => {
  assert.deepEqual(hook('export default function () {\n  const [n] = useState(0);\n  return n;\n}\n'), []);
  assert.deepEqual(hook('export default () => {\n  const [n] = useState(0);\n  return n;\n};\n'), []);
  assert.deepEqual(hook("export const Panel = Object.assign(() => {\n  const [open] = useState(false);\n  return open ? 'a' : 'b';\n}, { Header: () => null });\n"), []);
  assert.deepEqual(hook("const watched = (c: () => unknown) => c;\nexport const W = watched(() => {\n  const [n] = useState(1);\n  return n;\n});\n"), []);
  assert.deepEqual(hook('export const make = (start: number) => () => {\n  const [n] = useState(start);\n  return n;\n};\n'), []);
  // the rules hold inside them all the same
  assert.match(hook('export default function () {\n  if (Math.random() > 1) useState(0);\n  return null;\n}\n')[0] ?? '', /^error 3: useState is called inside an if/);
  assert.match(hook("export const Panel = Object.assign(() => {\n  return [1].map(() => useState(0)[0]);\n}, {});\n")[0] ?? '', /^error 3: useState is called inside a callback/);
});

test('a function that calls a hook is judged where it is called', () => {
  const format = 'function format() {\n  return useState(0)[0];\n}\n';
  // at the top of a component it is a hook that is badly named
  assert.deepEqual(hook(`${format}export function A() {\n  return format();\n}\n`), []);
  assert.match(hook(`${format}export function A() {\n  return [1].map(() => format());\n}\n`)[0] ?? '', /^error 6: format/);
  assert.match(hook(`${format}export function A({ on }: { on: boolean }) {\n  return on ? format() : null;\n}\n`)[0] ?? '', /^error 6: format/);
  assert.match(hook(`${format}export function A() {\n  return <P onPress={format} />;\n}\n`)[0] ?? '', /^error 6: format/);
});

test('use may stand in a condition, and a condition that never changes is none', () => {
  assert.deepEqual(hook("import { use } from 'react';\nexport function A({ all, on }: { all: Promise<string>[]; on: boolean }) {\n  if (on) return use(all[0]!);\n  return all.map((one) => use(one));\n}\n"), []);
  assert.match(hook("import { use } from 'react';\nexport function A({ one }: { one: Promise<string> }) {\n  return <P onPress={() => use(one)} />;\n}\n")[0] ?? '', /use is called inside/);
  assert.deepEqual(hook("import { Platform } from 'react-native';\nexport function A() {\n  if (__DEV__) useState(0);\n  if (Platform.OS === 'ios') useState(1);\n  return null;\n}\n"), []);
});

test('a method that is only named like a hook is not one', () => {
  assert.deepEqual(hook('export const read = (store: { useValue: () => number }) => [1].map(() => store.useValue());\n'), []);
});
