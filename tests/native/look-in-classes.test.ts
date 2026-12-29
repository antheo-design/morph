import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

/** Styles that ask what is around or beside an element, where no hook can ask it: in a class, and in markup that a constant holds. */

test('the root of a class asks what it stands in and which of the others it is, and gets the classes it is handed', needsKit, async () => {
  const { screen, look, said } = await shown({
    'src.tsx': `import { Component, type ReactNode } from 'react';
import './app.css';
class Row extends Component<{ name: string; className?: string }> {
  render() { const { name, className = '' } = this.props; return <li data-testid={name} className={\`row \${className}\`}><b>{name}</b></li>; }
}
class Box extends Component<{ children: ReactNode; tone?: 'a' | 'b' }> {
  static defaultProps = { tone: 'b' };
  render() { return <div className={this.props.tone === 'a' ? 'list' : 'form'}>{this.props.children}</div>; }
}
export class App extends Component<object, { n: number }> {
  state = { n: 3 };
  rows() { return Array.from({ length: this.state.n }, (_, i) => <Row key={i} name={\`r\${i}\`} className={i === 1 ? 'wide' : ''} />); }
  render() { return <div><ul className="list">{this.rows()}</ul><Box><Row name="x" /></Box><p>y</p><button onClick={() => this.setState({ n: 2 })}>less</button></div>; }
}`,
    'app.css': '* { margin: 0 } li { font-size: 10px } .list > .row { padding-top: 4px; } .row:last-child { opacity: 0.5; } .list .row b { color: #ff0000; } .wide { padding-left: 20px; } .form .row { padding-top: 9px; } .list > * { padding-right: 3px; }',
  });
  assert.deepEqual(said, []);
  const box = (id: string): unknown[] => ['paddingTop', 'paddingLeft', 'paddingRight', 'opacity'].map((name) => (screen.get({ testID: id }).style as Record<string, unknown>)[name] ?? 0);
  const seen = (words: string): unknown[] => [...box(words), look(words)['color']];
  assert.deepEqual(['r0', 'r1', 'r2', 'x'].map((one) => seen(one)), [
    [4, 0, 3, 0, '#ff0000'],
    [4, 20, 3, 0, '#ff0000'],
    [4, 0, 3, 0.5, '#ff0000'],
    [9, 0, 0, 0.5, '#000000'],
  ]);
  await screen.press('less');
  assert.deepEqual(box('r1'), [4, 20, 3, 0.5]);
  await screen.unmount();
});

test('markup that a constant holds asks the screen as well, and does not fail', needsKit, async () => {
  const { screen, look, said } = await shown({
    'src.tsx': `import { useState } from 'react';
import './app.css';
const tabs = { About: <><p>Bakes</p><p>Runs</p></>, More: <button className="go">Write</button> };
export function App() { const [tab, setTab] = useState<keyof typeof tabs>('About'); return <div className="panel"><h2 onClick={() => setTab('More')}>Tab</h2>{tabs[tab]}</div>; }`,
    'app.css': '* { margin: 0 } .panel p + p { margin-top: 12px; } .go { opacity: 1 } .go:active { opacity: 0.25; }',
  });
  assert.deepEqual(said, []);
  assert.deepEqual(['Bakes', 'Runs'].map((one) => look(one)['marginTop'] ?? 0), [0, 12]);
  await screen.press('Tab');
  assert.match(screen.text(), /Write/);
  await screen.unmount();
});
