import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { lines } from './library-app.js';

/** Code written against the types of React 18, which React Native's React 19 has other ones than. */
test('what the types of React 18 let through is typed for those of React 19, and does the same', needsKit, async () => {
  const { files, diagnostics } = await toNative({
    'App.tsx': `import React, { Children, cloneElement, isValidElement, useRef, useState, type ReactElement, type ReactNode, type ReactText, type VFC } from 'react';
const Item: VFC<{ name: string; size?: number; last?: boolean }> = ({ name, size, last }) => <i>{name}{size}{last ? '.' : ','}</i>;
function Group({ children, size }: { children: ReactNode; size: number }) { return <p>{Children.map(children, (one, i) => (isValidElement(one) ? cloneElement(one, { size, last: i === 1 }) : one))}</p>; }
function Named({ children, more }: { children: ReactElement; more: ReactText }) { return <p>{children.props.name} and {more}</p>; }
const names = (some: ReactNode): string => Children.toArray(some).map((one) => (React.isValidElement(one) ? one.props.name : '')).join('+');
const kinds = (some: ReactNode): string => Children.toArray(some).filter(isValidElement).map((one) => String(one.props.name)).join('/');
export function App() {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const last = React.useRef<string>();
  const [said, setSaid] = useState<string>();
  const items = [<Item key="1" name="a" />, <Item key="2" name="b" />];
  return <div><Group size={2}>{items}</Group><Named more={3}><Item name="c" /></Named><p>{names(items)} {kinds(items)}</p><button onClick={() => { clearTimeout(timer.current); last.current = 'later'; timer.current = setTimeout(() => setSaid(last.current), 10); }}>Say {said}</button></div>;
}`,
  }, 'App.tsx', { webViews: false });
  assert.deepEqual(lines(diagnostics).filter((one) => !one.startsWith('info ')), []);
  const screen = await render(files, { entry: 'App.tsx', component: 'App' });
  assert.match(screen.text().replace(/\s+/g, ' '), /a2,\s?b2\. c and 3 a\+b a\/b Say/);
  await screen.press('Say');
  await screen.advance(20);
  assert.match(screen.text(), /Say later/);
  await screen.unmount();
});
