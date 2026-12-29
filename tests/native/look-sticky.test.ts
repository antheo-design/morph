import assert from 'node:assert/strict';
import test from 'node:test';
import { needsKit } from '../native.js';
import { moving } from './moving.js';

type Frame = { x: number; y: number; width: number; height: number };
/** Where everything is while nothing is scrolled, by its data-testid. */
const placed = (frames: Record<string, Frame>) => ({ layout: ({ props }: { props: Record<string, unknown> }) => frames[String(props['testID'])] ?? null });

test('a heading stays in sight while its own section scrolls by, and leaves with it', needsKit, async () => {
  const screen = await moving(`
import { useState } from 'react';
export function Days({ days }: { days: { id: string; rows: string[] }[] }) {
  const [far, setFar] = useState(0);
  return <div data-testid="box" className="h-64 overflow-y-auto" onScroll={(e) => { e.stopPropagation(); setFar(e.currentTarget.scrollTop); }}>
    <p data-testid="far">{far}</p>
    {days.map((day) => <section key={day.id} data-testid={day.id}><h2 data-testid={day.id + '-head'} className="sticky top-2 z-20 h-8">{day.id}</h2>{day.rows.map((row) => <p key={row}>{row}</p>)}</section>)}
  </div>;
}`, {
    props: { days: [{ id: 'mon', rows: ['a'] }, { id: 'tue', rows: ['b'] }] },
    ...placed({ box: { x: 0, y: 0, width: 300, height: 256 }, mon: { x: 0, y: 100, width: 300, height: 400 }, 'mon-head': { x: 0, y: 100, width: 300, height: 32 }, tue: { x: 0, y: 500, width: 300, height: 400 }, 'tue-head': { x: 0, y: 500, width: 300, height: 32 } }),
  });
  assert.deepEqual(screen.diagnostics, [], screen.code);
  const heads = (): unknown[] => ['mon-head', 'tue-head'].map((id) => screen.at(id, 'translateY'));
  const scroll = async (y: number): Promise<void> => {
    await screen.scroll({ testID: 'box' }, { y });
    await screen.advance(32);
  };
  assert.deepEqual([heads(), screen.at('mon-head', 'zIndex')], [[0, 0], 20]);
  await scroll(90);
  assert.deepEqual(heads(), [0, 0]);
  await scroll(200); // 8 points under the top of what is seen
  assert.deepEqual(heads(), [108, 0]);
  await scroll(480); // it cannot leave its section
  assert.deepEqual(heads(), [368, 0]);
  await scroll(600);
  assert.deepEqual(heads(), [368, 108]);
  await scroll(0);
  assert.deepEqual(heads(), [0, 0]);
  // what the author listens for is still told
  await scroll(120);
  assert.match(screen.get({ testID: 'far' }).text, /120/);
});

const TABLE = `
export function Table({ pinned = true }: { pinned?: boolean }) {
  return <div data-testid="box" className="h-40 overflow-auto"><table data-testid="table" className="w-[800px]">
    <thead data-testid="head"><tr><th data-testid="corner" className={pinned ? 'sticky left-0 top-0 z-30' : 'sticky top-0 z-20'}>Name</th><th data-testid="sum" className="sticky top-0 z-20">Sum</th></tr></thead>
    <tbody><tr><td data-testid="ann" className={pinned ? 'sticky left-0' : ''}>Ann</td><td data-testid="one">1</td></tr></tbody>
    <tfoot><tr><td data-testid="all" className="sticky bottom-0">All</td><td>1</td></tr></tfoot>
  </table></div>;
}`;

test('the head and the first column of a table stay while it scrolls both ways', needsKit, async () => {
  const wide = { x: 0, width: 800 };
  const screen = await moving(TABLE, placed({
    box: { x: 0, y: 0, width: 300, height: 160 }, table: { ...wide, y: 0, height: 600 }, head: { ...wide, y: 0, height: 40 },
    corner: { x: 0, y: 0, width: 100, height: 40 }, sum: { x: 100, y: 0, width: 700, height: 40 }, ann: { x: 0, y: 40, width: 100, height: 40 }, one: { x: 100, y: 40, width: 700, height: 40 }, all: { x: 0, y: 560, width: 100, height: 40 },
  }));
  assert.deepEqual(screen.diagnostics.filter((d) => d.code === 'native-sticky'), [], screen.code);
  const at = (id: string): unknown[] => ['translateX', 'translateY'].map((name) => screen.at(id, name));
  // the row at the end is in sight from the start
  assert.deepEqual([at('corner'), at('sum'), at('ann'), at('all')], [[0, 0], [0, 0], [0, 0], [0, -440]]);
  assert.deepEqual([screen.at('head', 'zIndex'), screen.at('corner', 'zIndex'), screen.at('ann', 'zIndex')], [1, 30, 1]);
  const [down, across] = [screen.get({ testID: 'box' }), screen.get({ testID: 'table' })];
  assert.ok(down && across);
  await screen.scroll({ testID: 'box' }, { y: 120 });
  await screen.advance(32);
  assert.deepEqual([at('corner'), at('sum'), at('ann'), at('all')], [[0, 120], [0, 120], [0, 0], [0, -320]]);
  await screen.scroll({ testID: 'table' }, { x: 70 });
  await screen.advance(32);
  assert.deepEqual([at('corner'), at('sum'), at('ann'), at('all')], [[70, 120], [0, 120], [70, 0], [0, -320]]);
  await screen.update({ pinned: false });
  await screen.advance(32);
  assert.deepEqual([at('corner'), screen.at('ann', 'translateX') ?? 0], [[0, 120], 0]);
});

test('what moves in a way of its own keeps that, in a box that follows', needsKit, async () => {
  const screen = await moving(`
import { AnimatePresence, motion } from 'framer-motion';
export function Feed({ days }: { days: string[] }) {
  return <div data-testid="box" className="h-64 overflow-y-auto"><p>First</p><AnimatePresence initial={false}>{days.map((day) => <motion.h2 key={day} data-testid={day} className="sticky top-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.1 }}>{day}</motion.h2>)}</AnimatePresence></div>;
}`, { props: { days: ['mon', 'tue'] } });
  assert.deepEqual(screen.diagnostics, [], screen.code);
  assert.match(screen.code, /<Sticky key=\{day\} top=\{0\}>\s*<Motion\w+/);
  assert.equal(screen.at('mon', 'opacity'), 1);
  await screen.update({ days: ['tue'] });
  assert.ok(screen.find({ testID: 'mon' }));
  await screen.advance(200);
  assert.equal(screen.find({ testID: 'mon' }), null);
});

test('what does not stick on the web does not here, and a first child at the very top is left to the ScrollView', needsKit, async () => {
  const none = await moving(`export function Wide() { return <div className="overflow-x-auto"><div className="w-[900px]"><p className="sticky top-0">Never</p></div></div>; }`);
  assert.deepEqual([none.diagnostics, /Sticky/.test(none.code)], [[], false], none.code);
  const cut = await moving(`export function Cut() { return <div className="h-40 overflow-y-auto"><div className="overflow-hidden"><p className="sticky top-0">Never</p></div></div>; }`);
  assert.deepEqual([cut.diagnostics, /Sticky/.test(cut.code)], [[], false], cut.code);
  const first = await moving(`export function List() { return <div className="h-40 overflow-y-auto"><p className="sticky top-0">Head</p><p>Row</p></div>; }`);
  assert.deepEqual(first.diagnostics, []);
  assert.match(first.code, /stickyHeaderIndices=\{\[0\]\}/);
  const page = await moving(`export function Bar() { return <header className="sticky top-0">Bar</header>; }`);
  assert.deepEqual(page.diagnostics.map((d) => [d.code, d.severity]), [['native-sticky', 'warning']]);
});
