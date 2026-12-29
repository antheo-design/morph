import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsKit, screenOf } from '../native.js';

test('a shape on the simulated phone tells its length and its box, and a way along it', needsKit, async () => {
  const measured = async (shape: string): Promise<{ length: number; half: { x: number; y: number }; box: Record<string, number> }> => {
    const screen = await screenOf(`import { useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Svg, * as S from 'react-native-svg';
export function Box() {
  const ref = useRef<any>(null);
  const [said, say] = useState('');
  useLayoutEffect(() => { const length = ref.current.getTotalLength(); say(JSON.stringify({ length, half: ref.current.getPointAtLength(length / 2), box: ref.current.getBBox() })); }, []);
  return <View><Svg width={200} height={200}><S.${shape.replace(' ', ' ref={ref} ')} /></Svg><Text>{said}</Text></View>;
}`);
    return JSON.parse(screen.text()) as never;
  };
  const near = (got: number, wanted: number, why: string): void => assert.ok(Math.abs(got - wanted) < 0.05, `${why}: ${got}, not ${wanted}`);

  const line = await measured('Line x1="0" y1="0" x2="30" y2="40"');
  assert.deepEqual(line, { length: 50, half: { x: 15, y: 20 }, box: { x: 0, y: 0, width: 30, height: 40 } });
  // relative steps, a close, and a second part that starts where the first one began
  near((await measured('Path d="M10 10h20v20H10zm50 0l0 5"')).length, 85, 'steps');
  near((await measured('Circle cx="50" cy="50" r="10"')).length, 20 * Math.PI, 'a circle');
  near((await measured('Rect x="0" y="0" width="40" height="20" rx="5"')).length, 2 * 30 + 2 * 10 + 10 * Math.PI, 'round corners');
  // half a circle, its flags written against the number after them
  const half = await measured('Path d="M0 0a10 10 0 0120 0"');
  near(half.length, 10 * Math.PI, 'an arc');
  near(half.half.x, 10, 'the top of an arc');
  near(half.half.y, -10, 'the top of an arc');
  // a curve that is a straight line, and a smooth one after it
  near((await measured('Path d="M0 0C10 0 20 0 30 0S50 0 60 0"')).length, 60, 'curves');
  near((await measured('Path d="M0 0Q10 0 20 0T40 0"')).length, 40, 'quadratic curves');
  near((await measured('Polygon points="0,0 30,0 30,40"')).length, 120, 'a triangle');
});

test('expo-crypto gives random values, ids and digests on the simulated phone', needsKit, async () => {
  const code = `import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import * as Crypto from 'expo-crypto';
export function Box() {
  const [said, say] = useState('');
  useEffect(() => { void (async () => {
    const bytes = Crypto.getRandomValues(new Uint8Array(16));
    const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, 'abc');
    const raw = new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new Uint8Array([97, 98, 99])));
    say(JSON.stringify({ bytes: [...bytes], digest, first: raw[0], size: raw.length, id: Crypto.randomUUID() }));
  })(); }, []);
  return <Text>{said}</Text>;
}`;
  const once = async (): Promise<string> => {
    const screen = await screenOf(code);
    await screen.advance(10);
    return screen.text();
  };
  const text = await once();
  assert.equal(await once(), text, 'the same in every render');
  const said = JSON.parse(text) as { bytes: number[]; digest: string; first: number; size: number; id: string };
  assert.equal(said.bytes.length, 16);
  assert.ok(new Set(said.bytes).size > 4, 'the bytes differ from each other');
  assert.equal(said.digest, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.deepEqual([said.first, said.size], [0xba, 32]);
  assert.match(said.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('using everything on a screen leaves a field that is only read alone', needsKit, async () => {
  const box = (field: string): string => `import { TextInput, View } from 'react-native';\nexport const Box = () => <View><TextInput aria-label="Link" value="antheo" ${field} /></View>;`;
  assert.deepEqual((await (await screenOf(box('readOnly'))).touchAll()).filter((did) => did.startsWith('type')), []);
  assert.deepEqual((await (await screenOf(box('editable={false}'))).touchAll()).filter((did) => did.startsWith('type')), []);
  assert.equal((await (await screenOf(box(''))).touchAll()).filter((did) => did.startsWith('type')).length, 1);
});

test('a component of Reanimated calls its ref once, as its view comes, and what that returned as it leaves', needsKit, async () => {
  const screen = await screenOf(`import { Pressable, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
export function Box() {
  const [count, setCount] = useState(0);
  const said = useRef<string[]>([]);
  return <View>
    {count < 2 && <Animated.View ref={(node) => { said.current.push(\`\${node ? 'comes' : 'null'} \${count}\`); return () => void said.current.push(\`leaves \${count}\`); }} />}
    {count < 2 && <Animated.View ref={(node) => { said.current.push(\`\${node ? 'plain' : 'none'} \${count}\`); }} />}
    <Pressable role="button" onPress={() => setCount(count + 1)}><Text>{said.current.join(', ')}</Text></Pressable>
  </View>;
}`);
  for (let i = 0; i < 3; i++) await screen.press({ role: 'button' });
  assert.equal(screen.text(), 'comes 0, plain 0, leaves 0, none 1');
});

test('expo-file-system keeps the files of the app on the simulated phone, and has no others', needsKit, async () => {
  const screen = await screenOf(`import { Text } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
export function Box() {
  const [said, say] = useState('');
  useEffect(() => { void (async () => {
    const note = new File(Paths.cache, 'note.txt');
    const before = note.exists;
    note.writeSync('aGVsbG8=', { encoding: 'base64' });
    const box = new Directory(Paths.document, 'kept');
    box.create();
    await note.copy(box);
    const lost = await new File(Paths.cache, 'lost.txt').text().catch((e: Error) => e.message);
    say(JSON.stringify([before, note.exists, await note.text(), box.list().map((one) => one.name), note.size, lost]));
  })(); }, []);
  return <Text>{said}</Text>;
}`);
  await screen.advance(10);
  const said = JSON.parse(screen.text()) as unknown[];
  assert.deepEqual(said.slice(0, 5), [false, true, 'hello', ['note.txt'], 5]);
  assert.match(String(said[5]), /lost\.txt is not there/);
});
