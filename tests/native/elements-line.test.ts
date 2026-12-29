import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving } from './moving.js';

test('inline boxes stand in a line that wraps, whether written out or made by a list', needsKit, async () => {
  const screen = await moving(`
import { Fragment } from 'react';
export function Page({ tags = ['a', 'b'] }: { tags?: string[] }) {
  return <section data-testid="page">
    <div data-testid="two"><button>One</button> <button>Two</button></div>
    <div data-testid="list">{tags.map((tag) => <button key={tag}>{tag}</button>)}</div>
    <div data-testid="maybe"><Fragment>{tags.length > 0 && <button>Clear</button>}<button>Add</button></Fragment></div>
    <div data-testid="blocks">{tags.map((tag) => <button key={tag} className="block">{tag}</button>)}</div>
    <div data-testid="column" className="flex flex-col">{tags.map((tag) => <button key={tag}>{tag}</button>)}</div>
    <div data-testid="one"><button>One</button></div>
  </section>;
}`);
  const stands = (name: string): unknown[] => [screen.at(name, 'flexDirection'), screen.at(name, 'flexWrap')];
  assert.deepEqual(stands('two'), ['row', 'wrap']);
  assert.deepEqual(stands('list'), ['row', 'wrap']);
  assert.deepEqual(stands('maybe'), ['row', 'wrap']);
  for (const name of ['page', 'blocks', 'column', 'one']) assert.deepEqual(stands(name), [undefined, undefined], name);
  // a space was written between the two buttons, none between those of the list
  assert.equal(screen.at('two', 'columnGap'), 4);
  assert.equal(screen.at('list', 'columnGap'), undefined);
});
