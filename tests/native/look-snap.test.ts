import assert from 'node:assert/strict';
import test from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { looked } from './looked.js';
import { moving } from './moving.js';

type Frame = { x: number; y: number; width: number; height: number };
/** Where everything is while nothing is scrolled, by its data-testid. */
const placed = (frames: Record<string, Frame>) => ({ layout: ({ props }: { props: Record<string, unknown> }) => frames[String(props['testID'])] ?? null });
const across = (x: number, width: number): Frame => ({ x, y: 0, width, height: 100 });

const ROW = (box: string, card: (i: string) => string): string => `
export function Row({ cards = ['a', 'b', 'c'] }: { cards?: string[] }) {
  return <div data-testid="row" className="flex overflow-x-auto ${box}">{cards.map((id, i) => <div key={id} data-testid={id} className={${card('i')}}><hr /></div>)}</div>;
}`;

test('children of different sizes are each a stop, and none is past the end', needsKit, async () => {
  const screen = await moving(ROW('snap-x snap-mandatory gap-3', () => `'shrink-0 snap-start ' + (i === 1 ? 'w-60' : 'w-40')`), placed({ row: across(0, 300), a: across(0, 160), b: across(172, 240), c: across(424, 160) }));
  assert.deepEqual(screen.diagnostics, [], screen.code);
  // what is there is 584 wide, and 300 of it are seen
  assert.deepEqual([screen.get({ testID: 'row' }).props['snapToOffsets'], screen.get({ testID: 'row' }).props['snapToInterval']], [[0, 172, 284], undefined]);
  await screen.update({ cards: ['a'] });
  assert.deepEqual(screen.get({ testID: 'row' }).props['snapToOffsets'], [0]);
});

test('a card in the middle of a padded row stops in the middle, where a ScrollView would count from the padding', needsKit, async () => {
  const screen = await moving(ROW('snap-x px-[70px] gap-4', () => `'w-40 shrink-0 snap-center'`), placed({ row: across(0, 300), a: across(70, 160), b: across(246, 160), c: across(422, 230) }));
  assert.deepEqual(screen.diagnostics, [], screen.code);
  assert.deepEqual(screen.get({ testID: 'row' }).props['snapToOffsets'], [0, 176, 352]);
});

test('the space a box keeps free where it stops, and that of its children', needsKit, async () => {
  const screen = await moving(ROW('snap-x scroll-pl-6 px-6 gap-4', () => `'w-40 shrink-0 snap-start scroll-ml-1'`), placed({ row: across(0, 200), a: across(24, 160), b: across(200, 160), c: across(376, 160) }));
  assert.deepEqual(screen.diagnostics, [], screen.code);
  assert.match(screen.code, /<SnapScroll[^>]*before=\{28\}/);
  assert.deepEqual(screen.get({ testID: 'row' }).props['snapToOffsets'], [0, 172, 336]);
});

test('a strip that keeps half of its own width free on either side, so that the first and the last can stand in the middle', needsKit, async () => {
  const source = ROW('snap-x px-[calc(50%-80px)] gap-4', () => `'w-40 shrink-0 snap-center'`);
  const screen = await moving(source, placed({ row: across(0, 300), a: across(70, 160), b: across(246, 160), c: across(422, 230) }));
  assert.deepEqual(screen.diagnostics, [], screen.code);
  assert.match(screen.code, /start=\{\[0\.5, -80\]\}\s+end=\{\[0\.5, -80\]\}/);
  assert.deepEqual(screen.get({ testID: 'row' }).props['snapToOffsets'], [0, 176, 352]);
  assert.deepEqual(checkNative((await toNative({ 'src.tsx': source })).files, { types: true }).findings, []);
});

test('stops that are there only on a wide screen, or that are asked by a ref as well', needsKit, async () => {
  const c = await looked(`import { useRef } from 'react';
export function Row() {
  const box = useRef<HTMLDivElement>(null);
  return <div ref={box} onScroll={() => console.log(box.current?.scrollLeft)} className="flex overflow-x-auto md:snap-x"><div className="w-1/2 shrink-0 snap-end"><hr/></div><div className="w-1/3 shrink-0 snap-end"><hr/></div></div>;
}`);
  assert.deepEqual(c.said('native-snap'), []);
  assert.match(c.code, /align=\{width >= 768 \? 'end' : undefined\}/);
  assert.match(c.code, /ref=\{box\}/);
});

test('even children at the very start need no helper, and a box that says it for the other axis stops nowhere', async () => {
  const even = await looked(ROW('snap-x gap-3', () => `'w-40 shrink-0 snap-start'`));
  assert.equal(even.attributes('ScrollView').snapToInterval, '172');
  assert.ok(!/SnapScroll/.test(even.code));
  const other = await looked(ROW('snap-y', () => `'w-40 shrink-0 snap-start'`));
  assert.ok(!/snapTo|SnapScroll/.test(other.code), other.code);
});

test('a child that is no stop among others that are is said to scroll freely', async () => {
  const c = await looked(`export function Row() {
  return <div className="flex overflow-x-auto snap-x"><p className="w-20 shrink-0">Head</p><div className="w-40 shrink-0 snap-start"><hr/></div></div>;
}`);
  assert.match(c.said('native-snap').join(), /^snap-x: it scrolls freely here, because not all that stands in it says where to stop/);
});

interface Snap {
  stopsOf: (places: { seen: number; all: number; children: { at: number; size: number }[] }, align: 'start' | 'center' | 'end', before: number, after: number) => number[];
  padOf: (side: readonly [number, number], seen: number) => number;
}

test('stops from what was measured', needsKit, async () => {
  const { stopsOf, padOf } = await loadNativeHelper<Snap>('look-snap', { 'react-native': { ScrollView: 'ScrollView' } });
  const children = [{ at: 0, size: 100 }, { at: 110, size: 300 }, { at: 420, size: 80 }];
  assert.deepEqual(stopsOf({ seen: 200, all: 500, children }, 'start', 0, 0), [0, 110, 300]);
  assert.deepEqual(stopsOf({ seen: 200, all: 500, children }, 'center', 0, 0), [0, 160, 300]);
  assert.deepEqual(stopsOf({ seen: 200, all: 500, children }, 'end', 0, 10), [0, 220, 300]);
  assert.deepEqual([padOf([0.5, -80], 300), padOf([0.5, -80], 100), padOf([0.5, 20], 0)], [70, 0, 0]);
  // before anything is laid out, and with less in it than fits
  assert.deepEqual(stopsOf({ seen: 0, all: 0, children }, 'start', 0, 0), []);
  assert.deepEqual(stopsOf({ seen: 900, all: 500, children }, 'center', 0, 0), [0]);
});
