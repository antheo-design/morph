import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type NativeElement, type Screen } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** `perspective` and `preserve-3d`: a phone turns each view by itself, so the output works out how each one is seen. */

interface Box {
  id: string;
  style: Record<string, string | number>;
  inside?: Box[];
}
const at = (left: number, top: number, width: number, height: number) => ({ position: 'absolute', left, top, width, height });

const SCENES: Record<string, Box> = {
  flip: { id: 'eye', style: { ...at(40, 30, 200, 160), perspective: 600 }, inside: [
    { id: 'card', style: { ...at(20, 10, 120, 140), transformStyle: 'preserve-3d', transform: 'rotateY(40deg)' }, inside: [
      { id: 'front', style: at(0, 0, 120, 140) },
      { id: 'back', style: { ...at(0, 0, 120, 140), transform: 'rotateY(180deg) translateZ(12px)' } },
      { id: 'badge', style: { ...at(80, 100, 30, 20), transform: 'translateZ(40px)' } }] }] },
  tower: { id: 'eye', style: { ...at(100, 200, 180, 320), perspective: 1100, perspectiveOrigin: '50% -14%' }, inside: [
    { id: 'box', style: { ...at(0, 0, 180, 320), transformStyle: 'preserve-3d', transformOrigin: '50% 50% -60px', transform: 'rotateX(-10deg) rotateY(32deg)' }, inside: [
      { id: 'floor', style: { ...at(-81, 140, 342, 180), transformOrigin: '50% 100%', transform: 'translateZ(30px) rotateX(90deg)' } },
      { id: 'roof', style: { ...at(0, -120, 180, 120), transformOrigin: '50% 100%', transform: 'rotateX(90deg)' } },
      { id: 'side', style: { ...at(180, 0, 120, 320), transformOrigin: '0% 50%', transform: 'rotateY(90deg)' } }] }] },
  row: { id: 'eye', style: { ...at(10, 60, 400, 200), perspective: 500, perspectiveOrigin: '30% 80%' }, inside: [
    { id: 'first', style: { ...at(0, 20, 90, 120), transform: 'rotateY(50deg)' } },
    { id: 'last', style: { ...at(300, 40, 90, 120), transform: 'translateX(-50%) rotateY(-50deg) scale(1.2)' } },
    { id: 'far', style: { ...at(150, 40, 90, 120), transform: 'translate3d(10px, 20px, -200px) rotate(20deg)' } }] },
  nested: { id: 'eye', style: { ...at(50, 100, 300, 300), perspective: 800 }, inside: [
    { id: 'outer', style: { ...at(50, 50, 200, 200), transformStyle: 'preserve-3d', transform: 'rotateX(30deg)' }, inside: [
      { id: 'inner', style: { ...at(20, 30, 100, 100), transformStyle: 'preserve-3d', transformOrigin: '0% 0%', transform: 'translateZ(50px) rotateY(60deg)' }, inside: [
        { id: 'leaf', style: { ...at(10, 60, 50, 30), transform: 'rotateX(90deg) translateZ(20px)' } }] }] }] },
};

/** Where Chrome 159 draws each of them, from the corner of the scene: left, top, width and height of what is seen. */
const CHROME: Record<string, Record<string, number[]>> = {
  flip: { front: [29.51, 5.19, 94.89, 149.62], back: [22.53, 6.4, 94.37, 147.21], badge: [121.67, 109.93, 22.23, 21.6] },
  tower: { floor: [-90.61, 226.4, 356.98, 149.46], roof: [-14.75, -17.85, 210.09, 41.43], side: [128.12, -17.85, 67.21, 310.05] },
  row: { first: [8.38, 9.63, 68.52, 131.66], last: [254.19, 16.09, 99.89, 156.99], far: [135.85, 80.16, 89.72, 102.53] },
  nested: { leaf: [59.54, 110.89, 53.57, 31.01] },
};

type Matrix = number[][];
const IDENTITY: Matrix = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
const times = (a: Matrix, b: Matrix): Matrix => a.map((row) => row.map((_, c) => row.reduce((sum, one, k) => sum + one * (b[k]?.[c] ?? 0), 0)));
const put = (cells: [number, number, number][]): Matrix => IDENTITY.map((row, r) => row.map((one, c) => cells.find(([y, x]) => y === r && x === c)?.[2] ?? one));

function matrixOf(step: Record<string, unknown>, width: number, height: number): Matrix {
  const [name = '', value] = Object.entries(step)[0] ?? [];
  const n = Number.parseFloat(String(value));
  const length = (size: number): number => (String(value).endsWith('%') ? (n / 100) * size : n);
  const [sin, cos] = [Math.sin((n * Math.PI) / 180), Math.cos((n * Math.PI) / 180)];
  if (name === 'translateX') return put([[0, 3, length(width)]]);
  if (name === 'translateY') return put([[1, 3, length(height)]]);
  if (name === 'scale') return put([[0, 0, n], [1, 1, n]]);
  if (name === 'perspective') return put([[3, 2, -1 / n]]);
  if (name === 'rotateX') return put([[1, 1, cos], [1, 2, -sin], [2, 1, sin], [2, 2, cos]]);
  if (name === 'rotateY') return put([[0, 0, cos], [0, 2, sin], [2, 0, -sin], [2, 2, cos]]);
  if (/^rotateZ?$/.test(name)) return put([[0, 0, cos], [0, 1, -sin], [1, 0, sin], [1, 1, cos]]);
  throw new Error(`no matrix for ${JSON.stringify(step)}`);
}

/** What is seen of a view of this size at this place, with the transform it has around its middle. */
function seen(steps: Record<string, unknown>[], [left, top, width, height]: readonly number[]): number[] {
  const [w = 0, h = 0] = [width, height];
  const all = steps.reduce((matrix, step) => times(matrix, matrixOf(step, w, h)), IDENTITY);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x = 0, y = 0]) => {
    const point = [(x * w) / 2, (y * h) / 2, 0, 1];
    const [px = 0, py = 0, , pw = 1] = all.map((row) => row.reduce((sum, one, k) => sum + one * (point[k] ?? 0), 0));
    return [px / pw + (left ?? 0) + w / 2, py / pw + (top ?? 0) + h / 2] as const;
  });
  const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
}

type Style = Record<string, unknown> & { transform?: Record<string, unknown>[] };
const styleOf = (screen: Screen, id: string): Style => screen.get({ testID: id }).style as Style;
const turnsOf = (screen: Screen, id: string): Record<string, unknown>[] => styleOf(screen, id).transform ?? [];

/** The places of boxes in the scene, from those they have in each other. */
function placesIn(box: Box, left = 0, top = 0, isFirst = true): Record<string, number[]> {
  const { left: x, top: y, width, height } = box.style as Record<string, number>;
  const own = isFirst ? [0, 0] : [left + (x ?? 0), top + (y ?? 0)];
  return Object.assign({ [box.id]: [...own, width ?? 0, height ?? 0] }, ...(box.inside ?? []).map((one) => placesIn(one, own[0], own[1], false)));
}

const laidOut = (places: Record<string, number[]>) => ({ props }: NativeElement) => {
  const [x = 0, y = 0, width = 0, height = 0] = places[String(props['testID'])] ?? [];
  return { x, y, width, height };
};

async function draw(source: string, places: Record<string, number[]>, props: Record<string, unknown> = {}, more: Record<string, string> = {}): Promise<{ screen: Screen; code: string }> {
  const { files, diagnostics, text } = await toNative({ 'src.tsx': source, ...more }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), [], text('src.tsx'));
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), [], text('src.tsx'));
  return { screen: await render(files, { entry: 'src.tsx', props, layout: laidOut(places) }), code: text('src.tsx') };
}

function isNear(mine: number[], real: number[], what: string): void {
  assert.ok(mine.every((n, i) => Math.abs(n - (real[i] ?? NaN)) < 0.6), `${what}\n${mine.map((n) => n.toFixed(2)).join(' ')}\n${real.join(' ')}`);
}

const jsx = ({ id, style, inside = [] }: Box): string => `<div data-testid="${id}" style={${JSON.stringify(style)}}>${inside.map(jsx).join('')}</div>`;

test('every face of a scene stands where Chrome draws it', needsKit, async () => {
  for (const [name, scene] of Object.entries(SCENES)) {
    const places = placesIn(scene);
    const { screen } = await draw(`export const Scene = () => ${jsx(scene)};`, places);
    for (const [id, real] of Object.entries(CHROME[name] ?? {})) {
      assert.equal(styleOf(screen, id)['transformOrigin'], 'center');
      isNear(seen(turnsOf(screen, id), places[id] ?? []), real, `${name}: ${id}`);
    }
  }
});

const FLIP = `import { useState } from 'react';
export function Flip() {
  const [open, setOpen] = useState(false);
  return <button data-testid="eye" onClick={() => setOpen(!open)} className="h-40 w-[200px] [perspective:600px]">
    <div data-testid="card" className="relative h-[140px] w-[120px] transition-transform duration-500 [transform-style:preserve-3d]" style={{ transform: open ? 'rotateY(180deg)' : undefined }}>
      <div data-testid="front" className="absolute inset-0 bg-white [backface-visibility:hidden]">Front</div>
      <div data-testid="back" className="absolute inset-0 bg-black [backface-visibility:hidden] [transform:rotateY(180deg)]">Back</div>
    </div>
  </button>;
}`;

test('a card turns over: both faces move, by the time the card itself has', needsKit, async () => {
  const places = { eye: [0, 0, 200, 160], card: [20, 10, 120, 140], front: [20, 10, 120, 140], back: [20, 10, 120, 140] };
  const { screen, code } = await draw(FLIP, places);
  const turn = (id: string): number => turnsOf(screen, id).reduce((sum, step) => sum + (Number.parseFloat(String(step['rotateY'] ?? 0)) || 0), 0);
  assert.deepEqual([turn('front'), turn('back')], [0, 180], code);
  assert.deepEqual(turnsOf(screen, 'card'), []);
  const names = turnsOf(screen, 'front').map((step) => Object.keys(step)[0]);
  await screen.press({ testID: 'eye' });
  await screen.advance(1000);
  assert.deepEqual([turn('front'), turn('back')], [180, 360]);
  // one list can only turn into another step by step when both have the same ones
  assert.deepEqual(turnsOf(screen, 'front').map((step) => Object.keys(step)[0]), names);
  for (const id of ['front', 'back']) assert.equal([styleOf(screen, id)['transitionDuration']].flat()[0], 500, id);
});

test('code turns a whole box, or one of what stands in it, and what it paints itself is turned too', needsKit, async () => {
  const places = { eye: [0, 0, 200, 200], cube: [50, 50, 100, 100], left: [50, 50, 100, 100], lid: [50, 50, 100, 100] };
  const { screen } = await draw(`import { useRef } from 'react';
export function Cube() {
  const cube = useRef<HTMLDivElement>(null);
  const lid = useRef<HTMLDivElement>(null);
  const turn = (by: number) => { if (cube.current) cube.current.style.transform = \`rotateY(\${by}deg)\`; };
  const raise = (by: number) => { if (lid.current) lid.current.style.transform = \`translateZ(\${by}px)\`; };
  return <div>
    <button data-testid="turn" onClick={() => turn(90)}>Turn</button><button data-testid="raise" onClick={() => raise(100)}>Raise</button>
    <div data-testid="eye" style={{ width: 200, height: 200, perspective: 400 }}>
      <div ref={cube} data-testid="cube" style={{ position: 'absolute', left: 50, top: 50, width: 100, height: 100, transformStyle: 'preserve-3d', background: '#ff0000', border: '2px solid #00ff00' }}>
        <div data-testid="left" style={{ position: 'absolute', inset: 0, transform: 'rotateY(-90deg) translateZ(50px)' }} />
        <div ref={lid} data-testid="lid" style={{ position: 'absolute', inset: 0 }} />
      </div>
    </div>
  </div>;
}`, places);
  const width = (id: 'left' | 'lid'): number => Math.round(seen(turnsOf(screen, id), places[id])[2] ?? 0);
  assert.deepEqual([width('left'), width('lid')], [13, 100]);
  // the box has its colour on a face of its own, over its border too
  assert.deepEqual([styleOf(screen, 'cube')['backgroundColor'], styleOf(screen, 'cube')['borderColor']], ['transparent', 'transparent']);
  await screen.press({ testID: 'turn' });
  // the left side comes to the front: 50 points nearer to an eye 400 away
  assert.deepEqual([width('left'), width('lid')], [114, 0]);
  assert.ok(Number(styleOf(screen, 'left')['zIndex']) === 50);
  await screen.press({ testID: 'raise' });
  // its plane is 100 to the right of the middle now, from 50 before it to 50 behind it
  isNear(seen(turnsOf(screen, 'lid'), places.lid).slice(0, 1), [100 + (100 * 400) / 450], 'the lid');
});

test('the root of a component stands in the scene it is used in, and its keyframes are seen from there', needsKit, async () => {
  const places = { eye: [0, 0, 300, 200], a: [0, 50, 80, 100], b: [220, 50, 80, 100] };
  const { screen, code } = await draw(`import { Card } from './card';
import './card.css';
export const Row = () => <div data-testid="eye" className="relative h-[200px] w-[300px]" style={{ perspective: 500, perspectiveOrigin: '50% 50%' }}><Card id="a" left={0} /><Card id="b" left={220} /></div>;`, places, {}, {
    'card.tsx': `export const Card = ({ id, left }: { id: string; left: number }) => <div data-testid={id} className="swing" style={{ position: 'absolute', left, top: 50, width: 80, height: 100 }} />;`,
    'card.css': `@keyframes swing { from { transform: rotateY(0deg); } to { transform: rotateY(60deg); } } .swing { animation: swing 1s linear infinite; }`,
  });
  assert.match(code, /perspective=\{500\}/);
  const [run] = [styleOf(screen, 'b')['animationName']].flat() as Record<string, Style>[];
  const [first, last] = [run?.['from']?.transform ?? [], run?.['to']?.transform ?? []];
  assert.ok(last.some((step) => step['perspective'] === 500), JSON.stringify(run));
  assert.deepEqual([first, last].map((list) => list.filter((step) => 'rotateY' in step)), [[{ rotateY: '0deg' }], [{ rotateY: '60deg' }]]);
});

test('what cannot be turned with its box is said, and a box that only calls itself deep is as it is', async () => {
  const said = async (inside: string, box = "transformStyle: 'preserve-3d', transform: 'rotateY(20deg)'"): Promise<string[]> =>
    (await toNative({ 'src.tsx': `export function A({ children }: { children?: React.ReactNode }) { return <div style={{ perspective: 500 }}><div style={{ ${box} }}>${inside}<i style={{ display: 'block', transform: 'translateZ(9px)' }} /></div></div>; }` }, 'src.tsx', { webViews: false })).diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);
  assert.deepEqual(await said(''), []);
  assert.match((await said('Words')).join(), /words right in this box are not turned/);
  assert.match((await said('{children}')).join(), /lies flat here, because it cannot be seen/);
  const { diagnostics, text } = await toNative({ 'src.tsx': `export const A = () => <div style={{ transformStyle: 'preserve-3d' }}><p>Flat</p></div>;` });
  assert.deepEqual([diagnostics.filter((d) => d.severity !== 'info'), /Deep/.test(text('src.tsx'))], [[], false]);
});

/** The same scenes with Motion turning what is in them. */
const MOVED: Record<string, { source: string; asked: string[] }> = {
  flip: { asked: ['front', 'back', 'badge'], source: `<div data-testid="eye" style={{ position: 'absolute', left: 40, top: 30, width: 200, height: 160, perspective: 600 }}>
    <motion.div data-testid="card" initial={{ rotateY: 0 }} animate={{ rotateY: 40 }} transition={{ duration: 0.4 }} style={{ position: 'absolute', left: 20, top: 10, width: 120, height: 140, transformStyle: 'preserve-3d' }}>
      <div data-testid="front" style={{ position: 'absolute', inset: 0, width: 120, height: 140 }} />
      <div data-testid="back" style={{ position: 'absolute', inset: 0, width: 120, height: 140, transform: 'rotateY(180deg) translateZ(12px)' }} />
      <motion.div data-testid="badge" animate={{ z: 40 }} style={{ position: 'absolute', left: 80, top: 100, width: 30, height: 20 }} />
    </motion.div>
  </div>` },
  row: { asked: ['first', 'far'], source: `<div data-testid="eye" style={{ position: 'absolute', left: 10, top: 60, width: 400, height: 200, perspective: 500, perspectiveOrigin: '30% 80%' }}>
    <motion.div data-testid="first" animate={{ rotateY: 50 }} style={{ position: 'absolute', left: 0, top: 20, width: 90, height: 120 }} />
    <motion.div data-testid="far" animate={{ x: 10, y: 20, z: -200, rotate: 20 }} style={{ position: 'absolute', left: 150, top: 40, width: 90, height: 120 }} />
  </div>` },
  nested: { asked: ['leaf'], source: `<div data-testid="eye" style={{ position: 'absolute', left: 50, top: 100, width: 300, height: 300, perspective: 800 }}>
    <motion.div data-testid="outer" animate={{ rotateX: 30 }} style={{ position: 'absolute', left: 50, top: 50, width: 200, height: 200, transformStyle: 'preserve-3d' }}>
      <motion.div data-testid="inner" animate={{ z: 50, rotateY: 60 }} style={{ originX: 0, originY: 0, position: 'absolute', left: 20, top: 30, width: 100, height: 100, transformStyle: 'preserve-3d' }}>
        <div data-testid="leaf" style={{ position: 'absolute', left: 10, top: 60, width: 50, height: 30, transform: 'rotateX(90deg) translateZ(20px)' }} />
      </motion.div>
    </motion.div>
  </div>` },
};

test('Motion turns a scene: what stands in it follows, and comes to stand where Chrome draws it', needsKit, async () => {
  for (const [name, { source, asked }] of Object.entries(MOVED)) {
    const places = placesIn(SCENES[name] as Box);
    const { screen } = await draw(`import { motion } from 'motion/react';\nexport const Scene = () => ${source};`, places);
    const start = asked.map((id) => seen(turnsOf(screen, id), places[id] ?? []));
    await screen.advance(150);
    const half = asked.map((id) => seen(turnsOf(screen, id), places[id] ?? []));
    await screen.advance(4000);
    for (const [i, id] of asked.entries()) {
      const end = seen(turnsOf(screen, id), places[id] ?? []);
      isNear(end, CHROME[name]?.[id] ?? [], `${name}: ${id}`);
      assert.notDeepEqual(half[i], start[i], `${name}: ${id} moves`);
      assert.notDeepEqual(half[i], end, `${name}: ${id} is on its way`);
    }
  }
});

test('Motion moves a box towards the eye that stands in no scene: with its own perspective, and not at all without', needsKit, async () => {
  const { screen } = await draw(`import { motion } from 'motion/react';
export const Alone = () => <motion.div data-testid="box" animate={{ z: 100 }} style={{ transformPerspective: 500, width: 100, height: 100 }} />;`, { box: [0, 0, 100, 100] });
  await screen.advance(4000);
  isNear(seen(turnsOf(screen, 'box'), [0, 0, 100, 100]), [-12.5, -12.5, 125, 125], 'a fifth of the way to the eye');
});

test('a side of a card Motion turns is pressed, and code turns one of them', needsKit, async () => {
  const places = { eye: [0, 0, 200, 200], card: [50, 50, 100, 100], front: [50, 50, 100, 100], lid: [50, 50, 100, 100] };
  const { screen } = await draw(`import { useRef, useState } from 'react';
import { motion } from 'motion/react';
export function Card() {
  const [open, setOpen] = useState(false);
  const lid = useRef<HTMLDivElement>(null);
  return <div data-testid="eye" style={{ perspective: 600, width: 200, height: 200 }}>
    <motion.div data-testid="card" animate={{ rotateY: open ? 180 : 0 }} transition={{ duration: 0.2 }} style={{ transformStyle: 'preserve-3d', width: 100, height: 100 }}>
      <button data-testid="front" className="absolute inset-0 bg-white active:bg-black" onClick={() => { setOpen(true); if (lid.current) lid.current.style.transform = 'rotateX(45deg)'; }} />
      <div data-testid="lid" ref={lid} className="absolute inset-0" />
    </motion.div>
  </div>;
}`, places);
  const turn = (id: string, name: string): number => turnsOf(screen, id).reduce((sum, step) => sum + (Number.parseFloat(String(step[name] ?? 0)) || 0), 0);
  assert.deepEqual([turn('front', 'rotateY'), turn('lid', 'rotateX')], [0, 0]);
  await screen.press({ testID: 'front' });
  await screen.advance(1000);
  assert.deepEqual([turn('front', 'rotateY'), turn('lid', 'rotateY'), turn('lid', 'rotateX')], [180, 180, 45]);
});

test('what does not move in a box that Motion turns is said, and only that', needsKit, async () => {
  const { diagnostics } = await toNative({
    'src.tsx': `import { motion } from 'motion/react';
import './src.css';
export const A = ({ on }: { on: boolean }) => <div style={{ perspective: 900 }}>
  <motion.div animate={{ rotateY: on ? 20 : 0, backgroundColor: on ? '#ff0000' : '#ffffff' }} style={{ transformStyle: 'preserve-3d', width: 90, height: 90 }}>
    <div className="spin" />
    <div className="slide" style={{ transform: on ? 'translateZ(30px)' : 'none' }} />
    <div className="fine" />
  </motion.div>
</div>;`,
    'src.css': '@keyframes go { to { transform: rotateZ(360deg) } } .spin { height: 9px; animation: go 1s infinite } .slide { height: 9px; transition: transform .2s } .fine { height: 9px; transform: translateZ(4px); transition: opacity .2s }',
  }, 'src.tsx', { webViews: false });
  const said = diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.line} ${d.message.replace(/.*(?:Motion turns, and|the colours).*/, (all) => (all.includes('colours') ? 'colours' : 'its own'))}`);
  assert.deepEqual(said, ['4 colours', '5 its own', '6 its own']);
});

test('markup in a constant is turned where a scene shows it, and stands as it is where another place does', needsKit, async () => {
  const flip = SCENES['flip'] as Box;
  const [card] = flip.inside ?? [];
  const [front] = card?.inside ?? [];
  const inside = jsx(flip).replace(jsx(front as Box), '{front}');
  const source = `export function Scene({ flat = false }: { flat?: boolean }) { const front = ${jsx(front as Box)}; return flat ? <section>{front}</section> : ${inside}; }`;
  const { screen } = await draw(source, placesIn(flip));
  for (const [id, real] of Object.entries(CHROME['flip'] ?? {})) isNear(seen(turnsOf(screen, id), placesIn(flip)[id] ?? []), real, id);
  const { screen: other } = await draw(source, placesIn(flip), { flat: true });
  assert.deepEqual(turnsOf(other, 'front'), []);
});
