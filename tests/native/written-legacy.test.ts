import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

const SOURCE = `import PropTypes from 'prop-types';
import React from 'react';
const Tag = ({ size, kind: tone = 'x', children }) => <b className={size}>{children} {size} {tone}</b>;
Tag.propTypes = { size: PropTypes.string };
Tag.defaultProps = { size: 'lg', kind: 'loud' };
const Rest = ({ label, ...rest }) => (
  <p {...rest}>{label}</p>
);
Rest.defaultProps = { label: 'none', 'data-testid': 'tip' };
function All(props) {
  return <p>{props.a} {props.b}</p>;
}
All.defaultProps = { a: 1, b: 'two' };
const Memo = React.memo(function Memo({ n }) { return <i>{n}</i>; });
Memo.defaultProps = { n: 9 };
class Old extends React.Component { static propTypes = { n: PropTypes.number }; static defaultProps = { n: 7 }; render() { return <p>old {this.props.n}</p>; } }
export function App() { return <div><Tag>Go</Tag><Rest /><All a={5} /><Memo /><Old /></div>; }`;

test('defaultProps of a function, which the React of an app has no more, are defaults of its props', needsKit, async () => {
  const out = await toNative({ 'App.jsx': SOURCE });
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.doesNotMatch(out.text('App.tsx'), /prop-?types/i);
  const screen = await render(out.files, { entry: 'App.tsx', component: 'App' });
  assert.equal(screen.text().replace(/\s+/g, ' '), 'Go lg loud none 5 two 9 old 7');
  assert.ok(screen.get({ testID: 'tip' }));
  await screen.unmount();
});

test('a project that has React 19 gets none of them there, and none here', needsKit, async () => {
  const out = await toNative({ 'App.jsx': SOURCE, 'node_modules/react/package.json': '{"name":"react","version":"19.2.0"}' });
  const screen = await render(out.files, { entry: 'App.tsx', component: 'App' });
  assert.equal(screen.text().replace(/\s+/g, ' ').trim(), 'Go x 5 old 7');
  await screen.unmount();
});
