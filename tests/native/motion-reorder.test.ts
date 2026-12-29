import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving, near } from './moving.js';

const TRACKS = `
import { useState } from 'react';
import { Reorder } from 'motion/react';
export function Tracks({ first, say }: { first: string[]; say: (order: string[]) => void }) {
  const [items, setItems] = useState(first);
  return <Reorder.Group axis="y" values={items} onReorder={(next) => { say(next); setItems(next); }} data-testid="list" className="flex flex-col">
    {items.map((item) => <Reorder.Item key={item} value={item} data-testid={item} className="border p-3">{item}</Reorder.Item>)}
  </Reorder.Group>;
}`;

test('an item that is dragged past the middle of the next one takes its place, and stays under the finger', needsKit, async () => {
  const orders: string[] = [];
  let order = ['a', 'b', 'c'];
  const screen = await moving(TRACKS, {
    props: { first: order, say: (next: string[]) => orders.push((order = next).join('')) },
    // three rows of 40 points, wherever each item is in the order
    layout: ({ props }) => {
      const at = order.indexOf(String(props['testID']));
      return at < 0 ? null : { x: 0, y: at * 40, width: 300, height: 40 };
    },
  });
  const texts = (): string[] => screen.findAll({ type: 'View' }).map((e) => String(e.props['testID'])).filter((id) => id.length === 1);
  await screen.pan({ testID: 'a' }, { dy: 30, steps: 6, ms: 120 });
  // its lower edge passed 60, the middle of b, when it had gone 20
  assert.deepEqual(orders, ['bac']);
  assert.deepEqual(texts(), ['b', 'a', 'c']);
  // the finger is 30 below where it came down; the item stands 40 lower in the list now, and is drawn 10 above that
  near(screen.at('a', 'translateY'), -10, 0.01);
  assert.equal(screen.at('a', 'zIndex'), 1);
  await screen.advance(2500);
  near(screen.at('a', 'translateY'), 0, 0.01);
  assert.equal(screen.at('a', 'zIndex'), 0);
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['native-root']);
  assert.ok(!screen.diagnostics.some((d) => d.code === 'native-attribute'), 'nothing of it is called unknown');
});

test('a long way takes it past several, one at a time, and back', needsKit, async () => {
  const orders: string[] = [];
  let order = ['a', 'b', 'c'];
  const screen = await moving(TRACKS, {
    props: { first: order, say: (next: string[]) => orders.push((order = next).join('')) },
    layout: ({ props }) => {
      const at = order.indexOf(String(props['testID']));
      return at < 0 ? null : { x: 0, y: at * 40, width: 300, height: 40 };
    },
  });
  await screen.pan({ testID: 'a' }, { dy: 85, steps: 17, ms: 340 });
  assert.deepEqual(orders, ['bac', 'bca']);
  await screen.advance(2500);
  await screen.pan({ testID: 'a' }, { dy: -85, steps: 17, ms: 340 });
  assert.deepEqual(orders, ['bac', 'bca', 'bac', 'abc']);
});
