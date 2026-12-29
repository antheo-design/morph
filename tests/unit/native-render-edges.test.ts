import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { needsKit, screenOf } from '../native.js';
import { PHONE_GAPS } from '../../src/native-check/gaps.js';
import { PHONE_GLOBALS } from '../../src/native-check/phone.js';

/** Every file of src/ with the files of src/ it imports, by path from src/. */
function imports(): Map<string, string[]> {
  const src = resolve('src');
  const short = (path: string): string => relative(src, path).split(sep).join('/');
  const found = new Map<string, string[]>();
  for (const name of readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((n) => /\.tsx?$/.test(n))) {
    const file = join(src, name);
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    found.set(short(file), importedFiles.filter((i) => i.fileName.startsWith('.')).map((i) => short(resolve(dirname(file), i.fileName.replace(/\.js$/, '.ts')))));
  }
  return found;
}

test('converting never reaches the render check, which runs the code it is given', () => {
  const all = imports();
  const inside = (file: string): boolean => file.startsWith('native-check/render/');
  // the walk sees imports of the render check at all: its own files import each other
  assert.ok(all.get('native-check/render/index.ts')?.includes('native-check/render/phone.ts'));
  assert.deepEqual([...all].filter(([file, to]) => !inside(file) && to.some(inside)).map(([file]) => file), []);
});

test('the globals of a render are the ones the static check knows a phone has, and no gap is among them', needsKit, async () => {
  const has = Object.keys(PHONE_GLOBALS).filter((n) => n !== 'module' && n !== 'require');
  const lacks = PHONE_GAPS.flatMap((g) => (g.use.on === 'global' ? g.use.names : [])).filter((n) => !(n in PHONE_GLOBALS));
  assert.ok(lacks.length > 50);
  const screen = await screenOf(`import { Text } from 'react-native';\nexport const Box = ({ names }: { names: string[] }) => <Text>{names.filter((n) => n in globalThis).join()}</Text>;`, { props: { names: [...has, ...lacks] } });
  assert.deepEqual(screen.text().split(','), has);
});

test('the globals do what a phone makes them do', needsKit, async () => {
  const says = async (expression: string): Promise<string> => (await screenOf(`import { Text } from 'react-native';\nexport const Box = () => <Text>{String(${expression})}</Text>;`)).text();
  assert.equal(await says('(() => { const a = { when: new Date(5), of: new Map([[1, [2]]]), none: undefined }; const b = structuredClone(a); return b !== a && b.when instanceof Date && b.when.getTime() === 5 && b.of.get(1)![0] === 2; })()'), 'true');
  assert.equal(await says('structuredClone(undefined)'), 'undefined');
  assert.equal(await says("typeof window.innerWidth + ' ' + (window as any === globalThis)"), 'undefined true');
  assert.equal(await says('new Date().toISOString()'), '2026-01-01T09:00:00.000Z');
  // the same dice every time
  assert.equal(await says('Math.random()'), await says('Math.random()'));
});

test('an element says its label, its role and its limits, however the code wrote them', needsKit, async () => {
  const screen = await screenOf(`import { Switch, View } from 'react-native';\nexport const Box = () => <View><Switch accessibilityLabel="Wi-Fi" value /><View accessible role="slider" aria-label="Size" aria-valuemin={1} aria-valuemax={9} aria-valuenow={4} /><View accessible accessibilityRole="adjustable" accessibilityLabel="Old" accessibilityValue={{ min: 1, max: 9, now: 4 }} /></View>;`);
  assert.deepEqual(screen.get('Wi-Fi').states, { checked: true });
  assert.equal(screen.get('Wi-Fi').role, 'switch');
  for (const name of ['Size', 'Old']) assert.deepEqual([screen.get(name).role, screen.get(name).value], ['slider', 4]);
  assert.deepEqual(screen.get('Size').props, { accessible: true, 'aria-valuemin': 1, 'aria-valuemax': 9 });
});
