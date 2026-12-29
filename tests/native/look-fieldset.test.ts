import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looked } from './looked.js';

/** The markup of the output on one line, without the styles. */
const markup = (code: string): string => code.slice(code.indexOf('return ')).split('const styles')[0]!.replace(/ style=\{[^}]*\}/g, '').replace(/\s*\n\s*/g, '');

test('the legend of a fieldset stands above what the fieldset lays out', async () => {
  const c = await looked(`export function Plan() {
  return <fieldset className="flex gap-4 border p-3"><legend className="text-sm">Plan</legend><span>Free</span><span>Pro</span></fieldset>;
}`);
  assert.match(markup(c.code), /<View role='group'><Text>Plan<\/Text><View><Text>Free<\/Text><Text>Pro<\/Text><\/View><\/View>/, c.code);
  assert.equal(c.style('plan').flexDirection, undefined);
  assert.equal(c.style('plan').padding, 12);
  assert.deepEqual(c.style('planFields'), { flexDirection: 'row', gap: 16 });
});

test('the rest is a grid of its own, and a legend taken out of the flow changes nothing', async () => {
  const grid = await looked(`export function Size() {
  return <fieldset className="grid grid-cols-2 gap-2"><legend>Size</legend><span>S</span><span>M</span></fieldset>;
}`);
  assert.match(markup(grid.code), /<Text>Size<\/Text><Grid[^>]*>/, grid.code);
  assert.deepEqual(grid.style('sizeGrid'), { gap: 8 });
  const floats = await looked(`export function Plan() {
  return <fieldset className="flex gap-4"><legend className="float-left">Plan</legend><span>Free</span></fieldset>;
}`);
  // what a flex box or a grid lays out does not float on the web either
  assert.deepEqual(floats.said('native-style'), []);
  const loose = await looked('export function Line() { return <div><span className="float-right">x</span>words</div>; }');
  assert.equal(loose.said('native-style').length, 1);
  assert.match(markup(floats.code), /<View role='group'><Text>Plan<\/Text><Text>Free<\/Text><\/View>/, floats.code);
});
