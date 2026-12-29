import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { shown } from './shown.js';

const PAGE = `
import { useState } from 'react';
export function App() {
  const [at, setAt] = useState(-1);
  return (
    <div data-testid="page" onScroll={(e) => setAt(e.currentTarget.scrollTop)} style={{ height: 200, overflowY: 'auto' }}>
      <p>at {at}</p>
      <a data-testid="link" href="#caf%C3%A9">Prices</a>
      <a data-testid="gone" href="#nothing">Nothing</a>
      <a data-testid="top" href="#top">Up</a>
      <section style={{ height: 600 }}>Intro</section>
      <section id="caf\u00e9" style={{ height: 600 }}>What it costs</section>
    </div>
  );
}`;

test('a link to a part of the page scrolls to it, and #top back up', needsKit, async () => {
  const { screen, said } = await shown(PAGE, {
    // the simulated phone lays nothing out: the page shows 200 of its 1300, and the part starts at 700
    layout: ({ props }) => (props['testID'] === 'page' ? { x: 0, y: 0, width: 300, height: 200 } : props['id'] === 'caf\u00e9' || props['nativeID'] === 'caf\u00e9' ? { x: 0, y: 700, width: 300, height: 600 } : { x: 0, y: 0, width: 300, height: 1300 }),
  });
  assert.deepEqual(said, []);
  const press = async (id: string): Promise<void> => void (await screen.press(screen.find({ testID: id }) ?? assert.fail(id)));
  await press('gone');
  assert.match(screen.text(), /at -1/);
  await press('link');
  assert.match(screen.text(), /at 700/);
  await press('top');
  assert.match(screen.text(), /at 0/);
  await screen.unmount();
});
