import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

test('elements made with createElement are the ones JSX makes', needsKit, async () => {
  const out = await toNative({
    'App.tsx': `import * as React from 'react';
import { createElement as h, Fragment, useState, type ElementType, type ReactNode } from 'react';
const Row = ({ names, onPick }: { names: string[]; onPick: (name: string) => void }) => h('ul', { className: 'flex flex-col' }, names.map((n) => h('li', { key: n }, h('button', { type: 'button', 'aria-label': 'Pick ' + n, onClick: () => onPick(n) }, n))));
function Base({ as, href, children, ...props }: { as?: ElementType; href?: string; children?: ReactNode; onClick?: () => void; title?: string }) {
  const Comp = as || (href ? 'a' : 'button');
  return h(Comp, { href, 'aria-label': 'base', ...props }, children);
}
const Poly = ({ as = 'span', ...props }: { as?: ElementType; children?: ReactNode }) => React.createElement(as, props);
const Loud = ({ children }: { children?: ReactNode }) => <b>{children}!</b>;
export function App() {
  const [picked, setPicked] = useState('none');
  if (picked === 'gone') return h('p', null, 'Gone');
  return h(
    Fragment,
    null,
    h(Row, { names: ['Ada', 'Bo'], onPick: setPicked }),
    h('p', { children: 'not this' }, 'Picked ', picked, null, false),
    h('p', { children: 'said' }),
    <Base onClick={() => setPicked('gone')}>{h('i', {}, 'Leave')}</Base>,
    h(Poly, {}, 'plain'),
    h(Poly, { as: Loud }, 'loud'),
  );
}`,
  });
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.doesNotMatch(out.text('App.tsx'), /createElement/);
  const screen = await render(out.files, { entry: 'App.tsx', component: 'App' });
  assert.equal(flat(screen.text()), 'Ada Bo Picked none said Leave plain loud!');
  await screen.press({ role: 'button', name: 'Pick Bo' });
  assert.equal(flat(screen.text()), 'Ada Bo Picked Bo said Leave plain loud!');
  await screen.press({ role: 'button', name: 'base' });
  assert.equal(flat(screen.text()), 'Gone');
  await screen.unmount();
});

test('children that are only counted when it runs are shown in a web element; a component gets them as they were', needsKit, async () => {
  const out = await toNative({
    'App.tsx': `import { createElement } from 'react';
const Count = ({ children }: { children?: unknown }) => <b>{Array.isArray(children) ? children.length : 1}</b>;
const parts = ['a', 'b', 'c'];
export const App = () => <div>{createElement('p', null, ...parts)}{createElement(Count, null, ...parts)}</div>;`,
  });
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info'), []);
  const screen = await render(out.files, { entry: 'App.tsx', component: 'App' });
  assert.equal(flat(screen.text()), 'abc 3');
  await screen.unmount();
});

test('a tag made of words and a number is a heading, in JavaScript and by the type React 18 had for it', needsKit, async () => {
  const js = await toNative({ 'App.jsx': 'export function App({ level = 2 }) { const Tag = `h${level}`; return <Tag>Title</Tag>; }' });
  const ts = await toNative({ 'App.tsx': 'export function App({ level = 2 }: { level?: 1 | 2 | 3 }) { const Tag = `h${level}` as keyof JSX.IntrinsicElements; return <Tag className="text-xl">Title</Tag>; }' });
  for (const out of [js, ts]) {
    assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info'), []);
    assert.doesNotMatch(out.text('App.tsx'), /'pre'|WebPart/);
    const screen = await render(out.files, { entry: 'App.tsx', component: 'App' });
    assert.ok(screen.get({ role: 'heading', name: 'Title' }));
    await screen.unmount();
  }
});
