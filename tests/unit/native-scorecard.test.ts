import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KIT, needsKit } from '../native.js';

const BUILT = new URL('../../src/', import.meta.url);

/** Runs the scorecard on one component, with a compiler that calls `output` clean and says `diagnostics` about it. */
function scored(output: string, diagnostics: object[] = [], props: object[] = [], more: Record<string, string> = {}): { code: number | null; out: string; json: { totals: { calledCleanWithAFault: string[]; cleanNotRendered: string[] }; components: Record<string, unknown>[] } } {
  const dir = mkdtempSync(join(tmpdir(), 'morph-scorecard-'));
  try {
    const put = (path: string, text: string): void => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
    put('package.json', '{"type":"module"}');
    put('from/card.tsx', 'export const Card = () => null;');
    const target = { id: 'react-native', status: 'clean', diagnostics, files: Object.entries({ ...more, 'components/card.tsx': output }).map(([path, contents]) => ({ path, contents, kind: 'component' })) };
    put('morph/index.js', `export const compile = async () => (${JSON.stringify({ analysis: { components: [{ name: 'Card', exported: true, isDefault: false, props }] }, targets: [target] })});`);
    for (const real of ['native-check/index.js', 'native-check/render/index.js']) put(`morph/${real}`, `export * from ${JSON.stringify(new URL(real, BUILT).href)};`);
    const run = (...extra: string[]): { code: number | null; out: string } => {
      const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/native-scorecard.mjs', join(dir, 'from'), `--morph=${join(dir, 'morph')}`, ...extra], { encoding: 'utf8', env: { ...process.env, MORPH_NATIVE_KIT: KIT ?? '' } });
      assert.equal(stderr, '');
      return { code: status, out: stdout };
    };
    return { ...run(), json: JSON.parse(run('--json').out) as ReturnType<typeof scored>['json'] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the scorecard fails when a component called clean does not stand', needsKit, () => {
  const { code, out, json } = scored("import { View } from 'react-native';\nexport const Card = () => <View>loose</View>;");
  assert.equal(code, 1);
  assert.match(out, /^card +clean +\. +\. +\. +\. +text$/m);
  assert.match(out, /CALLED CLEAN WITH A FAULT: card\s*$/);
  assert.match(out, /components\/card\.tsx:2 {2}render text {2}Text strings must be rendered/);
  assert.deepEqual(json.totals.calledCleanWithAFault, ['card']);
});

test('it finds a handler that crashes, which no first render shows', needsKit, () => {
  const { code, out } = scored("import { Pressable, Text } from 'react-native';\nexport const Card = () => <Pressable onPress={() => document.body.focus()}><Text>Save</Text></Pressable>;");
  assert.equal(code, 1);
  assert.match(out, /document is not defined \(press "Save"\)/);
});

test('it fails when the compiler itself found the fault and called it clean', needsKit, () => {
  const { code, json } = scored("import { View } from 'react-native';\nexport const Card = () => <View />;", [{ code: 'rn-phone-name', severity: 'error', message: 'components/card.tsx: line 2: document does not exist' }]);
  assert.equal(code, 1);
  assert.equal(json.components[0]?.['names'], 1);
});

test('a note about something that is right is no fault', needsKit, () => {
  const { code, out, json } = scored("import { Text } from 'react-native';\nexport const Card = () => <Text>Hi</Text>;", [{ code: 'rn-text-maybe', severity: 'info', message: 'components/card.tsx: line 2: {icon} is a number when a caller passes one' }]);
  assert.equal(code, 0);
  assert.match(out, /^card +clean +\. +\. +\. +\. +ok$/m);
  assert.doesNotMatch(out, /when a caller passes one/);
  assert.deepEqual(json.totals.calledCleanWithAFault, []);
});

test('a clean component nobody could render is named, for nothing has shown that it stands', needsKit, () => {
  // broken, and its props are not known: the last line may not read as if all were well
  const { code, out, json } = scored("import { View } from 'react-native';\nexport const Card = ({ a }: { a: string }) => <View>{a}</View>;", [], [{ name: 'a', optional: false, hasDefault: false }]);
  assert.equal(code, 0);
  assert.match(out, /^card +clean +\. +\. +\. +\. +-$/m);
  assert.match(out, /^clean, and not rendered, for its props are not known: card$/m);
  assert.match(out, /called clean with a fault: none, and 1 clean one was not rendered\s*$/);
  assert.deepEqual(json.totals.cleanNotRendered, ['card']);
});

test('of a component in a web view the screen around it is rendered, not the code for the browser in there', needsKit, () => {
  const web = { 'morph-web/components/card.tsx': 'export const Card = () => <div>Hi</div>;', 'morph-native/web-view-frame.tsx': 'export const Frame = () => null;' };
  const { json } = scored("import { Text } from 'react-native';\nexport const Card = () => <Text>Hi</Text>;", [], [], web);
  assert.equal(json.components[0]?.['render'], 'ok');
});

test('a component that is right passes', needsKit, () => {
  const { code, out, json } = scored("import { Text } from 'react-native';\nexport const Card = () => <Text>Hi</Text>;");
  assert.equal(code, 0);
  assert.match(out, /^card +clean +\. +\. +\. +\. +ok$/m);
  assert.match(out, /called clean with a fault: none\s*$/);
  assert.equal(json.components[0]?.['render'], 'ok');
});
