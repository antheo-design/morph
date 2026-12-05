import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { checkReactNative } from '../../src/validate.js';
import { FIXTURES, assertReactNativeClean, tempProject } from '../helpers.js';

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

test('fixtures convert to React Native with no web tags and a fidelity report', async () => {
  for (const name of ['PressButton.tsx', 'TodoList.tsx', 'SpringCard.tsx']) {
    const r = await compile(join(FIXTURES, name), { targets: ['react-native'] });
    const rn = r.targets[0];
    assert.ok(rn?.validated, name);
    for (const f of rn.files) if (f.path.endsWith('.tsx')) assertReactNativeClean(f);
    assert.ok(rn.fidelity && rn.fidelity.score >= 0 && rn.fidelity.score <= 100);
  }
  const canvas = await compile(join(FIXTURES, 'CanvasWaves.tsx'), { targets: ['react-native'] });
  assert.equal(canvas.status, 'unsupported');
  assert.ok(canvas.targets[0]?.diagnostics.some((d) => d.code === 'rn-canvas'));
});
