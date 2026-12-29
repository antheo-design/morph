import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving } from './moving.js';

/** `onScroll` of a box that scrolls: how far it stands is read from the box, as in a browser. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

for (const [way, handler, props] of [
  ['written on the box', '(e) => read(e.currentTarget)', ''],
  ['in a file that has names of its own for it', '(e) => scroll(e.currentTarget)', 'const scroll = read;'],
  ['with a name and a type', 'onBox', 'const onBox = (e: React.UIEvent<HTMLDivElement>) => read(e.currentTarget);'],
  ['typed as a whole', 'onBox', 'const onBox: React.UIEventHandler<HTMLDivElement> = ({ target }) => read(target as HTMLDivElement);'],
] as const) {
  test(`a scroll handler ${way} reads how far its box is`, needsKit, async () => {
    const screen = await moving(`import * as React from 'react';
  export default function Feed() {
    const [at, setAt] = React.useState('top');
    const read = (box: HTMLDivElement) => setAt(box.scrollTop > 100 ? \`down \${box.scrollTop}\` : 'top');
    ${props}
    return <div><div data-testid="box" onScroll={${handler}} className="h-40 overflow-y-auto"><div className="h-[900px]"><hr /></div></div><p data-testid="at">{at}</p></div>;
  }`);
    assert.deepEqual(errors(screen), []);
    const at = (): string => screen.get({ testID: 'at' }).text;
    assert.equal(at(), 'top');
    await screen.scroll({ testID: 'box' }, { y: 240 });
    assert.equal(at(), 'down 240');
    await screen.scroll({ testID: 'box' }, { y: 20 });
    assert.equal(at(), 'top');
  });
}

test('a scroll handler that asks nothing of its event is the handler itself', needsKit, async () => {
  const screen = await moving(`import { useState } from 'react';
  export default function Feed() {
    const [count, setCount] = useState(0);
    return <div><div data-testid="box" onScroll={() => setCount(count + 1)} className="h-40 overflow-y-auto"><div className="h-[900px]"><hr /></div></div><p data-testid="at">{count}</p></div>;
  }`);
  assert.deepEqual(errors(screen), []);
  assert.doesNotMatch(screen.code, /whenScrolled/);
  await screen.scroll({ testID: 'box' }, { y: 240 });
  assert.equal(screen.get({ testID: 'at' }).text, '1');
});
