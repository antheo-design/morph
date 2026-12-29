import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { loadNativeHelper } from '../native-helpers.js';
import { checked } from './library-app.js';

/** Web Audio, and the text of `CSS.escape`. */

const beep = (start: string): string => `import { useRef } from 'react';
let shared: AudioContext | null = null;
function beep() {
  ${start}
  const gain = shared.createGain();
  gain.gain.setValueAtTime(0.2, shared.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, shared.currentTime + 0.2);
  const tone = shared.createOscillator();
  tone.type = 'sine';
  tone.frequency.value = 880;
  tone.connect(gain).connect(shared.destination);
  tone.start();
  tone.stop(shared.currentTime + 0.2);
}
export function App() {
  const count = useRef(0);
  return <button onClick={() => { count.current += 1; beep(); }}>Beep</button>;
}`;
const GUARDED = beep(`if (typeof AudioContext === 'undefined') return;\n  shared ??= new AudioContext();`);
const OLD = beep(`const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;\n  if (!Ctx) return;\n  shared ??= new Ctx();`);
const IN = beep(`if (!('AudioContext' in window)) return;\n  if (typeof window !== 'undefined' && typeof window.AudioContext !== 'undefined') shared ??= new AudioContext();\n  if (!shared) return;`);
const CAUGHT = beep('try { shared ??= new AudioContext(); } catch { return; }');
// neither of these keeps it from being made where there is none
const OTHER = beep(`if (typeof navigator === 'undefined' && typeof AudioContext === 'undefined') return;\n  shared ??= new AudioContext();`);
const LATE = beep('try { void setTimeout(() => { shared ??= new AudioContext(); }, 0); } catch { return; }\n  if (!shared) return;');
const BARE = beep('shared ??= new AudioContext();');
const said = ({ diagnostics }: Awaited<ReturnType<typeof checked>>): string[] => diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code);

test('a component that can do without sound is native, and silent where the sound package is not', needsKit, async () => {
  for (const code of [GUARDED, OLD, IN, CAUGHT]) {
    const inGo = await checked({ 'App.tsx': code });
    assert.deepEqual(said(inGo), ['native-sound']);
    assert.equal(inGo.status, 'partial');
    const own = await checked({ 'App.tsx': code }, { ownBuild: true });
    assert.deepEqual([own.status, said(own)], ['clean', []]);
    // it says what has to be installed all the same
    assert.ok(own.diagnostics.some((d) => d.code === 'native-sound' && d.message.includes('react-native-audio-api')));
  }
});

test('one that takes the sound for granted breaks in Expo Go, so it is native only in a build of its own', needsKit, async () => {
  for (const code of [BARE, OTHER, LATE]) assert.ok(said(await checked({ 'App.tsx': code })).includes('web-view'), code);
  const own = await checked({ 'App.tsx': BARE }, { ownBuild: true });
  assert.deepEqual([own.status, said(own)], ['clean', []]);
});

test('without the package there is no AudioContext, and nothing breaks', async () => {
  assert.equal((await loadNativeHelper<{ AudioContext: unknown }>('browser-sound.ts')).AudioContext, undefined);
  class AudioContext {}
  assert.equal((await loadNativeHelper<{ AudioContext: unknown }>('browser-sound.ts', { 'react-native-audio-api': { AudioContext } })).AudioContext, AudioContext);
});

test('CSS.escape writes what a browser writes, and a selector reads it back', async () => {
  const { escapeName } = await loadNativeHelper<{ escapeName: (text: string) => string }>('browser-escape.ts');
  const { matches } = await loadNativeHelper<{ matches: (subject: object, selector: string) => boolean }>('element-selector');
  // the examples of the standard (CSSOM, "serialize an identifier") as Chrome gives them
  for (const [text, wanted] of [['a', 'a'], ['a:1', 'a\\:1'], ['1a', '\\31 a'], ['-1a', '-\\31 a'], ['-', '\\-'], ['--x', '--x'], ['a b', 'a\\ b'], ['\u0001', '\\1 '], ['\0', '\ufffd'], ['é_', 'é_'], ['#.[]"', '\\#\\.\\[\\]\\"']] as const) assert.equal(escapeName(text), wanted);
  for (const text of ['a:1', '1a', '-1a', 'a b', 'x"y', 'r[2].z', ':r1:']) {
    const it = { tag: 'i', around: null, get: (name: string) => (name === 'id' || name === 'data-id' ? text : null) };
    assert.ok(matches(it, `#${escapeName(text)}`), text);
    assert.ok(matches(it, `[data-id="${escapeName(text)}"]`), text);
  }
});
