import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { checkReactNative } from '../../src/validate.js';
import { FIXTURES, assertReactNativeClean, tempProject } from '../helpers.js';

// the writer of 0.3, which MORPH_NATIVE=old still gives; what stands now is tested in tests/native
const chosen = process.env.MORPH_NATIVE;
before(() => void (process.env.MORPH_NATIVE = 'old'));
after(() => void (chosen === undefined ? delete process.env.MORPH_NATIVE : (process.env.MORPH_NATIVE = chosen)));

test('bare text is wrapped in <Text>, text classes move onto it, web tags and props go', async () => {
  const p = tempProject({
    'Card.tsx': `export function Card({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-lg p-4 text-white font-bold tracking-wide bg-blue-600" data-kind="card" tabIndex={0} title="x">
      Hello {label}
      <button type="button" className="mt-2 text-sm underline" onClick={() => alert(label)}>Press</button>
      <span className="text-xs">small</span>
      {children}
    </div>
  );
}\n`,
  });
  try {
    const r = await compile(p.file('Card.tsx'), { targets: ['react-native'] });
    const rn = r.targets[0];
    assert.ok(rn?.validated);
    const file = rn.files.find((f) => f.path === 'Card.tsx');
    assert.ok(file);
    assertReactNativeClean(file);
    const src = file.contents;
    assert.match(src, /import \{ Pressable, Text, View \} from 'react-native'/);
    assert.match(src, /<View className="rounded-lg p-4 bg-blue-600"/);
    assert.match(src, /<Text className="text-white font-bold tracking-wide">Hello \{label\}/);
    assert.match(src, /<Pressable className="mt-2" onPress=/);
    assert.match(src, /<Text className="text-sm underline">Press<\/Text>/);
    assert.match(src, /<Text className="text-xs">small<\/Text>/);
    assert.match(src, /typeof children === 'string' \|\| typeof children === 'number' \?/);
    assert.doesNotMatch(src, /data-kind|tabIndex|title=/);
  } finally {
    p.remove();
  }
});

test('CSS custom properties in style objects are resolved to their values', async () => {
  const p = tempProject({ 'Dot.tsx': "export function Dot({ c }: { c: string }) { return <div style={{ '--dot': c, backgroundColor: 'var(--dot)', width: '12px', boxShadow: '0 0 4px red' }} />; }\n" });
  try {
    const r = await compile(p.file('Dot.tsx'), { targets: ['react-native'] });
    const src = r.targets[0]?.files.find((f) => f.path === 'Dot.tsx')?.contents ?? '';
    assert.match(src, /backgroundColor: c/);
    assert.match(src, /width: 12/);
    assert.doesNotMatch(src, /--dot|boxShadow/);
    assert.ok(r.targets[0]?.diagnostics.some((d) => d.code === 'rn-style'));
  } finally {
    p.remove();
  }
});

test('the AST check catches bare text and web tags', () => {
  const bad = "import { View } from 'react-native';\nexport const A = () => <View>loose text<div /></View>;";
  const problems = checkReactNative(bad, 'A.tsx');
  assert.ok(problems.some((m) => m.includes('bare text')));
  assert.ok(problems.some((m) => m.includes('<div>')));
  assert.deepEqual(checkReactNative("import { View, Text } from 'react-native';\nexport const B = () => <View><Text>ok</Text></View>;", 'B.tsx'), []);
});

test('output is not called validated while something in it cannot run on a phone, whichever file it is in', async () => {
  const cases: { files: Record<string, string>; entry: string; stays: RegExp; code: string }[] = [
    {
      files: {
        'tokens.ts': "export const colors = { brand: 'oklch(0.7 0.1 200)', ink: 'var(--ink)' };\n",
        'Card.tsx': "import { colors } from './tokens';\nexport function Card() {\n  return <div style={{ backgroundColor: colors.brand }}><span style={{ color: colors.ink }}>Hello</span></div>;\n}\n",
      },
      entry: 'Card.tsx',
      stays: /oklch\(|var\(--ink\)/,
      code: 'rn-colour',
    },
    {
      // the file comes out as size.ts, and Metro does not look for that when it is asked for size.js
      files: { 'size.js': 'export const SIZE = 24;\n', 'Box.jsx': "import { SIZE } from './size.js';\nexport function Box() {\n  return <div style={{ width: SIZE }} />;\n}\n" },
      entry: 'Box.jsx',
      stays: /from '\.\/size\.js'/,
      code: 'rn-missing-file',
    },
    {
      files: { 'Poly.tsx': "import type { ReactNode } from 'react';\nexport function Poly({ as: Tag = 'div', children }: { as?: any; children?: ReactNode }) {\n  return <Tag><span>{children}</span></Tag>;\n}\n" },
      entry: 'Poly.tsx',
      stays: /Tag = 'div'/,
      code: 'rn-web-tag',
    },
  ];
  for (const { files, entry, stays, code } of cases) {
    const p = tempProject(files);
    try {
      const [rn] = (await compile(p.file(entry), { targets: ['react-native'] })).targets;
      assert.ok(rn?.files.length, entry);
      const left = rn.files.some((f) => stays.test(f.contents));
      assert.equal(rn.diagnostics.some((d) => d.code === code && d.severity === 'error'), left, `${entry}: ${left ? 'it is still there and nothing says so' : 'it is gone and still called an error'}`);
      if (left) assert.deepEqual([rn.validated, rn.status], [false, 'unsupported'], entry);

      // what MORPH_NATIVE does not hold back converts each of them, and gives no score: it says what is lost where it is lost
      delete process.env.MORPH_NATIVE;
      const [now] = (await compile(p.file(entry), { targets: ['react-native'] })).targets;
      process.env.MORPH_NATIVE = 'old';
      assert.deepEqual([now?.validated, now?.diagnostics.filter((d) => d.severity === 'error'), now?.fidelity], [true, [], undefined], entry);
    } finally {
      p.remove();
    }
  }
});

test('hooks in a default export without a name, and in Object.assign, are no reason to refuse', async () => {
  const p = tempProject({
    'Count.tsx': "import { useState } from 'react';\nexport default function () {\n  const [n, setN] = useState(0);\n  return <button onClick={() => setN(n + 1)}><span>{n}</span></button>;\n}\n",
    'Panel.tsx': "import { useState } from 'react';\nconst Header = () => <span>Title</span>;\nexport const Panel = Object.assign(() => {\n  const [open, setOpen] = useState(false);\n  return <button onClick={() => setOpen(!open)}><span>{open ? 'open' : 'closed'}</span></button>;\n}, { Header });\n",
  });
  try {
    for (const name of ['Count.tsx', 'Panel.tsx']) {
      const [rn] = (await compile(p.file(name), { targets: ['react-native'] })).targets;
      assert.deepEqual(rn?.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), [], name);
      assert.equal(rn?.validated, true, name);
    }
  } finally {
    p.remove();
  }
});

test('fixtures convert to React Native with no web tags and a fidelity report', async () => {
  for (const name of ['PressButton.tsx', 'TodoList.tsx', 'SpringCard.tsx']) {
    const r = await compile(join(FIXTURES, name), { targets: ['react-native'] });
    const rn = r.targets[0];
    assert.ok(rn);
    // held to what a phone runs (tests/unit/native-check-*): output with an error is never called validated
    assert.equal(rn.validated, !rn.diagnostics.some((d) => d.severity === 'error'), name);
    if (name === 'PressButton.tsx') assert.ok(rn.validated, name);
    for (const f of rn.files) if (f.path.endsWith('.tsx')) assertReactNativeClean(f);
    assert.ok(rn.fidelity && rn.fidelity.score >= 0 && rn.fidelity.score <= 100);
  }
  const canvas = await compile(join(FIXTURES, 'CanvasWaves.tsx'), { targets: ['react-native'] });
  assert.equal(canvas.status, 'unsupported');
  assert.ok(canvas.targets[0]?.diagnostics.some((d) => d.code === 'rn-canvas'));
});
