import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { loadNativeHelper } from '../native-helpers.js';
import { moving } from './moving.js';

/** What the code of one file writes to the elements of another: hooks that are given refs, classes that keep them, parts that hand theirs on. */

const errors = (screen: { diagnostics: { severity: string; message: string }[] }): string[] => screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);

const RIDE = `import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
interface Options { ids: string[]; rows: RefObject<Map<string, HTMLElement>>; root: RefObject<HTMLElement | null> }
export function useRide(o: Options) {
  const live = useRef(o);
  useLayoutEffect(() => { live.current = o; });
  const place = useCallback((pos: number) => {
    const c = live.current;
    c.ids.forEach((id, i) => {
      const el = c.rows.current?.get(id);
      if (!el) return;
      const spot = { x: i * 10 + pos, k: 1 + pos };
      el.style.setProperty('--x', String(spot.x));
      el.style.setProperty('--k', String(spot.k));
      el.style.zIndex = String(9 - Math.round(i));
    });
  }, []);
  const moving = (yes: boolean) => live.current.root.current?.toggleAttribute('data-moving', yes);
  return { place, moving };
}`;

const CLOCK = `import type { RefObject } from 'react';
export class Clock {
  private hooks: { root?: RefObject<HTMLElement | null> } = {};
  connect(hooks: Clock['hooks']) { this.hooks = hooks; }
  tick(done: number) {
    const style = this.hooks.root?.current?.style;
    style?.setProperty('--done', String(done));
    if (done < 1) style?.setProperty('--left', String(10 - done * 10));
    else style?.removeProperty('--left');
  }
}
export const leftOf = (root: HTMLElement | null) => root?.style.getPropertyValue('--left') ?? '';`;

const ART = `import { forwardRef } from 'react';
export const Art = forwardRef<HTMLDivElement, { tilt: number }>(function Art({ tilt }, ref) {
  return <div ref={ref} data-testid="art"><i data-spin="" data-testid="spin" style={{ display: 'block', width: 9, height: 9, transform: \`rotate(\${tilt}deg)\` }} /></div>;
});`;

const PLAYER = `import { useEffect, useRef, useState } from 'react';
import { useRide } from './ride';
import { Clock, leftOf } from './clock';
import { Art } from './art';
import './player.css';
export default function Player({ ids = ['a', 'b'] }: { ids?: string[] }) {
  const root = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  const art = useRef<HTMLDivElement>(null);
  const ride = useRide({ ids, rows, root });
  const [clock] = useState(() => new Clock());
  const [left, setLeft] = useState('');
  useEffect(() => clock.connect({ root }));
  const spin = (angle: number) => {
    const one = art.current?.querySelector<HTMLElement>('[data-spin]');
    const rest = rows.current.get('b');
    if (!one || !rest) return;
    one.style.transform = \`rotate(\${angle}deg)\`;
    rest.style.transform = one.style.transform;
  };
  return <div ref={root} data-testid="root" className="player" style={{ '--left': 'none' } as React.CSSProperties}>
    {ids.map((id) => <div key={id} data-testid={id} ref={(node) => { if (node) rows.current.set(id, node); else rows.current.delete(id); }} style={{ marginLeft: 'calc(var(--x, 1) * 1px)', opacity: 'var(--k, 0.5)' }}><hr /></div>)}
    <Art ref={art} tilt={5} />
    <p data-testid="bar" style={{ width: 'calc(var(--done, 0) * 100px)' }}>{left}</p>
    <button data-testid="place" onClick={() => { ride.place(2); ride.moving(true); }}>place</button>
    <button data-testid="stop" onClick={() => { ride.place(-0.5); ride.moving(false); }}>stop</button>
    <button data-testid="half" onClick={() => { clock.tick(0.5); setLeft(leftOf(root.current)); }}>half</button>
    <button data-testid="end" onClick={() => { clock.tick(1); setLeft(leftOf(root.current)); }}>end</button>
    <button data-testid="turn" onClick={() => spin(30)}>turn</button>
  </div>;
}`;

test('a hook, a class and a part of other files write to the elements of a component, which show it', needsKit, async () => {
  const screen = await moving(PLAYER, {}, { 'ride.ts': RIDE, 'clock.ts': CLOCK, 'art.tsx': ART, 'player.css': '.player { opacity: 1; } .player[data-moving] { opacity: 0.4; }' });
  assert.deepEqual(errors(screen), []);
  const at = (): unknown[] => [...['a', 'b'].map((id) => [screen.at(id, 'marginLeft'), screen.at(id, 'opacity'), screen.at(id, 'zIndex')]), screen.at('root', 'opacity') ?? 1];
  assert.deepEqual(at(), [[1, 0.5, undefined], [1, 0.5, undefined], 1]);
  await screen.press({ testID: 'place' });
  assert.deepEqual(at(), [[2, 3, 9], [12, 3, 8], 0.4]);
  await screen.press({ testID: 'stop' });
  assert.deepEqual(at(), [[-0.5, 0.5, 9], [9.5, 0.5, 8], 1]);
  await screen.press({ testID: 'half' });
  assert.deepEqual([screen.at('bar', 'width'), screen.get({ testID: 'bar' }).text], [50, '5']);
  await screen.press({ testID: 'end' });
  // what is taken back leaves what the component itself says
  assert.deepEqual([screen.at('bar', 'width'), screen.get({ testID: 'bar' }).text], [100, '']);
});

test('what is written to an element of another file without anything hanging on it goes to its view', needsKit, async () => {
  const screen = await moving(PLAYER, {}, { 'ride.ts': RIDE, 'clock.ts': CLOCK, 'art.tsx': ART, 'player.css': '' });
  await screen.press({ testID: 'turn' });
  assert.equal(screen.at('spin', 'rotate'), '30deg');
  assert.equal(screen.at('b', 'rotate'), '30deg');
});

test('a variable whose name is put together when it runs reaches what asks for it by a name made the same way', needsKit, async () => {
  const source = (more = ''): string => `import { useRef } from 'react';
  export default function Rows() {
    const stage = useRef<HTMLDivElement>(null);
    const place = (row: number, x: number) => stage.current?.style.setProperty(\`--row-\${row}\`, String(x));
    return <main>
      <div ref={stage}>{[0, 1].map((row) => <div key={row} data-testid={'row' + row} style={{ '--sx': \`var(--row-\${row}, 0)\`, marginLeft: 'calc((var(--sx) + 1) * 2px)' } as React.CSSProperties}><hr /></div>)}</div>
      ${more}
      <button data-testid="go" onClick={() => { place(1, 7); }}>go</button>
      <button data-testid="back" onClick={() => stage.current?.style.removeProperty(\`--row-\${1}\`)}>back</button>
    </main>;
  }`;
  const screen = await moving(source());
  assert.deepEqual(errors(screen), []);
  const at = (): unknown[] => ['row0', 'row1'].map((id) => screen.at(id, 'marginLeft'));
  assert.deepEqual(at(), [2, 2]);
  await screen.press({ testID: 'go' });
  assert.deepEqual(at(), [2, 16]);
  await screen.press({ testID: 'back' });
  assert.deepEqual(at(), [2, 2]);
  // the code of an example, kept as a text to be shown, asks for nothing
  const shown = "<pre>{'.disc {\\n  left: var(--row-0);\\n}'}</pre>";
  assert.deepEqual(errors(await moving(source(shown))), []);
  assert.match(errors(await moving(source(`${shown}<b className="disc">x</b><style>{'.disc {\\n  left: var(--row-0);\\n}'}</style>`))).join(), /does nothing on a phone/);
  // one outside the element it is written to hears nothing of it on the web either, and is not told apart here
  assert.match(errors(await moving(source("<b style={{ width: `var(--row-${0}, 3px)` }}>x</b>"))).join(), /does nothing on a phone/);
});

test('a sound tells its length, its time and its end, and begins again with another address', async () => {
  type Status = Partial<Record<'isLoaded' | 'playing' | 'didJustFinish' | 'loop', boolean>> & { duration?: number; error?: string };
  const players: { source: unknown; tell: (status: Status) => void; isLoaded: boolean; currentTime: number; isGone: boolean; rate: number }[] = [];
  const createAudioPlayer = (source: unknown): unknown => {
    const player = { source, tell: (() => {}) as (status: Status) => void, isLoaded: false, currentTime: 0, isGone: false, rate: 1, play() {}, pause() {}, remove: () => void (player.isGone = true), seekTo: (at: number) => ((player.currentTime = at), Promise.resolve()), setPlaybackRate: (rate: number) => void (player.rate = rate), addListener: (_: string, heard: (status: Status) => void) => void (player.tell = heard) };
    players.push(player);
    return player;
  };
  interface Sound { src: string; preload: string; currentTime: number; playbackRate: number; defaultPlaybackRate: number; readonly duration: number; readonly paused: boolean; play(): Promise<void>; load(): void; removeAttribute(name: string): void; addEventListener(type: string, heard: (event: { type: string }) => void): void }
  const { Audio } = await loadNativeHelper<{ Audio: new (src?: string) => Sound }>('browser-audio.ts', { 'expo-audio': { createAudioPlayer } });
  const heard: string[] = [];
  const sound = new Audio();
  for (const type of ['loadedmetadata', 'timeupdate', 'play', 'pause', 'ended', 'emptied', 'error']) sound.addEventListener(type, (event) => heard.push(event.type));
  const said = async (): Promise<string[]> => (await new Promise((done) => setTimeout(done)), heard.splice(0));
  assert.equal(players.length, 0);
  sound.defaultPlaybackRate = 2;
  sound.src = 'a.mp3';
  const [first] = players;
  assert.ok(first && Number.isNaN(sound.duration));
  first.tell({ isLoaded: true, duration: 12 });
  // it is there, and nobody plays it: the player is let go of
  assert.deepEqual([await said(), sound.duration, first.isGone, sound.paused], [['loadedmetadata'], 12, true, true]);
  const isPlaying = sound.play();
  const second = players[1];
  assert.ok(second && second.rate === 2);
  second.tell({ isLoaded: true, playing: true, duration: 12 });
  await isPlaying;
  second.tell({ isLoaded: true, didJustFinish: true, duration: 12 });
  assert.deepEqual([await said(), sound.paused, second.isGone], [['play', 'timeupdate', 'timeupdate', 'pause', 'ended'], true, true]);
  sound.src = 'b.mp3';
  assert.deepEqual([await said(), players.length, players[2]?.source], [['emptied'], 3, 'b.mp3']);
  const fails = sound.play();
  players[2]?.tell({ error: 'no such file' });
  await assert.rejects(fails, /no such file/);
  assert.deepEqual(await said(), ['play', 'error']);
  sound.removeAttribute('src');
  sound.load();
  await assert.rejects(sound.play(), { name: 'NotSupportedError' });
});
