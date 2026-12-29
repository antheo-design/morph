import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

/** `zoom`: what it is written as, and the box that has the room. */

const CARD = `export function App({ zoom = 1.5 }: { zoom?: number }) {
  return <main><section style={{ width: 200, maxWidth: '100%', zoom, margin: 4, padding: 10, background: '#ff0000' }}><p>Card</p></section><p>After</p></main>;
}`;

test('a zoomed box is drawn larger from its corner, in a box that has the room for it', needsKit, async () => {
  const app = await shown(CARD);
  assert.deepEqual(app.said, []);
  assert.match(app.code, /<Zoomed\b[^>]*by=\{zoom\}/);
  const box = app.around('Card');
  assert.deepEqual([box.width, box.transform, box.transformOrigin, box.padding], [`${100 / 1.5}%`, [{ scale: 1.5 }], [0, 0, 0], 10]);
  // the room is told in what is drawn: 200 and its margin of 4, both half as large again
  const room = roomOf(app, 'Card');
  assert.deepEqual([room.width, room.maxWidth, room.margin], [300, '100%', 6]);
  await app.screen.update({ zoom: 0.5 });
  assert.deepEqual([roomOf(app, 'Card').width, app.around('Card').transform], [100, [{ scale: 0.5 }]]);
  await app.screen.unmount();
});

const roomOf = (app: Awaited<ReturnType<typeof shown>>, words: string): Record<string, unknown> => {
  const found: Record<string, unknown>[] = [];
  const visit = (elements: ReturnType<typeof app.screen.tree>, above: Record<string, unknown>[]): void => {
    for (const one of elements) {
      if (one.type === 'Text' && one.text === words) found.push(...above.slice(-2, -1));
      visit(one.children.filter((c) => typeof c !== 'string'), [...above, one.style]);
    }
  };
  visit(app.screen.tree(), []);
  return found[0] ?? {};
};

test('a zoom in a style sheet, as a share, and one that changes nothing', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import './a.css';
export function App() { return <main><div className="big"><p>Big</p></div><div className="same"><p>Same</p></div></main>; }`,
    'a.css': '.big { zoom: 150%; height: 40px } .same { zoom: normal }',
  });
  assert.deepEqual(app.said, []);
  assert.deepEqual([roomOf(app, 'Big').height, app.around('Big').transform], [60, [{ scale: 1.5 }]]);
  assert.equal(app.around('Same').transform, undefined);
  await app.screen.unmount();
});

test('a zoomed box that is as wide as its words says that it is not zoomed', needsKit, async () => {
  const app = await shown(`export function App() { return <div style={{ display: 'flex' }}><div style={{ zoom: 2 }}><p>Words</p></div></div>; }`);
  assert.match(app.said.join(), /native-style: zoom: this element is as wide as what is in it/);
  assert.equal(app.around('Words').transform, undefined);
});
