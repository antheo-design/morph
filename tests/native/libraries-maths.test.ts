import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadNativeHelper } from '../native-helpers.js';

test('content flips to the other side only when its own has no room and that one has more, and stays on the screen', async () => {
  const { place } = await loadNativeHelper<typeof import('../../native-runtime/lib-place.js')>('lib-place');
  const screen = { width: 400, height: 800 };
  const low = { x: 10, y: 760, width: 100, height: 30 };
  assert.deepEqual(place(low, { width: 200, height: 100 }, screen, { sideOffset: 4 }), { left: 8, top: 656, side: 'top' });
  const high = { x: 150, y: 100, width: 100, height: 30 };
  assert.deepEqual(place(high, { width: 200, height: 100 }, screen, { align: 'start' }), { left: 150, top: 130, side: 'bottom' });
});

test('a range is picked from two presses and a single day is let go by a second one', async () => {
  const { picked, monthGrid } = await loadNativeHelper<typeof import('../../native-runtime/lib-month.js')>('lib-month');
  const day = (n: number): Date => new Date(2026, 0, n);
  const first = picked('range', undefined, day(10)) as { from?: Date; to?: Date };
  assert.deepEqual([first.from, first.to], [day(10), undefined]);
  assert.deepEqual(picked('range', first, day(5)), { from: day(5), to: day(10) });
  assert.equal(picked('single', day(3), day(3)), undefined);
  assert.deepEqual(picked('single', day(3), day(3), { required: true }), day(3));
  // seven nights at most: a day further on starts again
  assert.deepEqual(picked('range', { from: day(10), to: day(12) }, day(17), { max: 7 }), { from: day(10), to: day(17) });
  assert.deepEqual(picked('range', { from: day(10), to: day(12) }, day(18), { max: 7 }), { from: day(18), to: undefined });
  // January 2026 starts on a Thursday and has 31 days: five weeks from Sunday 28 December
  const grid = monthGrid(day(1), 0);
  assert.equal(grid.length, 5);
  assert.deepEqual(grid[0]?.[0], new Date(2025, 11, 28));
});

test('the panels beside a line give and take within their limits', async () => {
  const { resized, sharesOf } = await loadNativeHelper<typeof import('../../native-runtime/lib-shares.js')>('lib-shares');
  assert.deepEqual(sharesOf([25, null, null]), [25, 37.5, 37.5]);
  const limits = [{ minSize: 20, maxSize: 60 }, { minSize: 10, maxSize: 100 }];
  assert.deepEqual(resized([50, 50], limits, 0, 30), [60, 40]);
  assert.deepEqual(resized([50, 50], limits, 0, -40), [20, 80]);
});

test('the value of a slider is on its steps and within its ends', async () => {
  const { snapped, valueAt } = await loadNativeHelper<typeof import('../../native-runtime/lib-steps.js')>('lib-steps');
  assert.equal(snapped(0.30000000000000004, 0, 1, 0.1), 0.3);
  assert.equal(snapped(104, 0, 100, 10), 100);
  assert.equal(valueAt(50, 200, 0, 100, false), 25);
  assert.equal(valueAt(50, 200, 0, 100, true), 75);
});

test('a week has the number it has in react-day-picker: the first is the one with the first of January in it', async () => {
  const { monthGrid, weekNumber } = await loadNativeHelper<typeof import('../../native-runtime/lib-month.js')>('lib-month');
  const numbers = (year: number, month: number, start: number): number[] => monthGrid(new Date(year, month, 1), start).map(weekNumber);
  // 1 January 2026 is a Thursday, so the last days of December are in week 1
  assert.deepEqual(numbers(2025, 11, 0).slice(0, 5), [49, 50, 51, 52, 1]);
  assert.equal(numbers(2026, 0, 1)[0], 1);
  // 5 July 2026, a Sunday
  assert.equal(numbers(2026, 6, 0)[1], 28);
});
