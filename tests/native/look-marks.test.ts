import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Diagnostic } from '../../src/types.js';
import { looked } from './looked.js';
import { moving, near } from './moving.js';

const said = (diagnostics: readonly Diagnostic[]): string[] => diagnostics.filter((d) => /^native-(?:style|state|still|class)$/.test(d.code) && d.severity !== 'info').map((d) => d.message);

test('a style that asks an element of another component for an attribute, a class or a variable follows it', async () => {
  const screen = await moving(
    `import './frame.css';
    import type { CSSProperties, ReactNode } from 'react';
    function Frame({ tone, open, speed, children }: { tone: string; open: boolean; speed?: number; children: ReactNode }) {
      return <section data-tone={tone} className={open ? 'frame is-open' : 'frame'} style={speed === undefined ? undefined : ({ '--speed': speed } as CSSProperties)}>{children}</section>;
    }
    function Bar() { return <i data-testid="bar" className="bar" />; }
    export default function Page({ tone = 'warm', open = false, speed }: { tone?: string; open?: boolean; speed?: number }) { return <Frame tone={tone} open={open} speed={speed}><Bar /></Frame>; }`,
    {},
    { 'frame.css': '.bar { display: block; width: 1px; height: 1px; opacity: 0.5; } .frame[data-tone="warm"] .bar { width: 2px; } .is-open .bar { height: 3px; } [style*="--speed"] .bar { opacity: 0.8; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const now = (): unknown[] => ['width', 'height', 'opacity'].map((name) => screen.at('bar', name));
  assert.deepEqual(now(), [2, 1, 0.5]);
  await screen.update({ tone: 'cold', open: true });
  assert.deepEqual(now(), [1, 3, 0.5]);
  await screen.update({ tone: 'warm', open: false, speed: 2 });
  assert.deepEqual(now(), [2, 1, 0.8]);
});

test('a rule for everything in an element reaches the elements of the components in it, and stops their animations', async () => {
  const screen = await moving(
    `import './hold.css';
    import type { ReactNode } from 'react';
    function Frame({ held, children }: { held?: boolean; children: ReactNode }) { return <div className="hold" data-held={held ? '' : undefined}>{children}<Dot /></div>; }
    function Dot() { return <b data-testid="dot" className="dot" />; }
    function Bar() { return <svg viewBox="0 0 10 10"><rect className="dot" x="0" y="0" width="1" height="1" /></svg>; }
    export default function Page({ held }: { held?: boolean }) { return <Frame held={held}><Bar /></Frame>; }`,
    {},
    { 'hold.css': '@keyframes go { from { transform: translateX(0); } to { transform: translateX(100px); } } .dot { display: block; animation: go 1s linear infinite; } .hold[data-held] * { animation-play-state: paused !important; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const across = (): number => (screen.at({ type: 'Rect' }, 'matrix') as number[])[4] ?? NaN;
  await screen.advance(300);
  near(across(), 30, 3, 'the shape after 300 ms');
  assert.equal(screen.at('dot', 'animationPlayState'), 'running');
  await screen.update({ held: true });
  const at = across();
  await screen.advance(300);
  near(across(), at, 2, 'the shape while it is held');
  assert.equal(screen.at('dot', 'animationPlayState'), 'paused');
});

test('a style for what stands right in a box counts in the one that shows the children, and in no other', async () => {
  const screen = await moving(
    `import './stage.css';
    import type { ReactNode } from 'react';
    function Stage({ children }: { children: ReactNode }) { return <div className="stage">{children}</div>; }
    function Frame({ children }: { children: ReactNode }) { return <div className="frame"><p>a</p><Stage>{children}</Stage></div>; }
    function Bar() { return <i data-testid="bar" className="bar" />; }
    export default function Page() { return <Frame><Bar /></Frame>; }`,
    {},
    { 'stage.css': '.bar { display: block; width: 1px; height: 1px; } .stage > .bar { width: 5px; } .frame > .bar { height: 9px; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual([screen.at('bar', 'width'), screen.at('bar', 'height')], [5, 1]);
});

test('classes that come with {...props} are those the component itself is handed', async () => {
  const { diagnostics } = await looked(
    `import './rest.css';
    interface Props { className?: string; title: string }
    function Line({ className, title }: Props) { return <p className={className}>{title}</p>; }
    export function Card(props: Props) { return <Line {...props} />; }
    export function Page() { return <section className="wide"><Card title="a" className="plain" /><b className="late">b</b></section>; }`,
    { 'rest.css': '.plain { padding: 1px; } .wide .late { color: #ff0000; }' },
  );
  assert.deepEqual(said(diagnostics), []);
});

test('what nobody in the project writes is not there, and nothing is said or written for it', async () => {
  const { code, diagnostics } = await looked(
    `import './plain.css';
    import type { ReactNode } from 'react';
    function Frame({ children }: { children: ReactNode }) { return <div className="frame">{children}</div>; }
    function Bar() { return <i className="bar">a</i>; }
    export function Page() { return <Frame><Bar /></Frame>; }`,
    { 'plain.css': '.bar { color: #ff0000; } [data-surface="paper"] .bar { color: #00ff00; } .frame[data-on] .bar { color: #0000ff; } .nowhere .bar { color: #ffffff; }' },
  );
  assert.deepEqual(said(diagnostics), []);
  assert.doesNotMatch(code, /look-group|GroupScope|#00ff00|#0000ff|#ffffff/i);
});

test('a style that slows an animation for people who ask for less motion reaches it through its variable', async () => {
  const { code, diagnostics } = await looked(
    `import './calm.css';
    import type { CSSProperties } from 'react';
    function Dot() { return <b className="dot" />; }
    export function Page({ speed }: { speed: number }) { return <div style={{ '--speed': speed } as CSSProperties}><Dot /></div>; }`,
    { 'calm.css': '@keyframes go { to { opacity: 0; } } .dot { display: block; animation: go calc(1s / var(--speed, 1)) infinite; } @media (prefers-reduced-motion: reduce) { [style*="--speed"] { --speed: 0.3 !important; } }' },
  );
  assert.deepEqual(said(diagnostics), []);
  assert.match(code, /'--speed': reduceMotion \? 0\.3 : speed/);
});

test('what a component puts around an element of the same markup only at times counts while it does', async () => {
  const screen = await moving(
    `import './once.css';
    import type { ReactNode } from 'react';
    function Box({ on, children }: { on: boolean; children: ReactNode }) { return <div className="box" data-on={on ? '' : undefined}>{children}</div>; }
    export default function Page({ on = false }: { on?: boolean }) { return <Box on={on}><i data-testid="bar" className="bar" /></Box>; }`,
    {},
    { 'once.css': '.bar { display: block; width: 1px; height: 1px; } .box[data-on] .bar { width: 5px; } .box[data-on] > .bar { height: 6px; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const now = (): unknown[] => [screen.at('bar', 'width'), screen.at('bar', 'height')];
  assert.deepEqual(now(), [1, 1]);
  await screen.update({ on: true });
  assert.deepEqual(now(), [5, 6]);
});

test('a class that a component is handed counts for what stands in it, while it has it', async () => {
  const screen = await moving(
    `import './given.css';
    import type { ReactNode } from 'react';
    function Frame({ className, children }: { className: string; children: ReactNode }) { return <div className={className}>{children}</div>; }
    function Bar() { return <i data-testid="bar" className="bar" />; }
    function Own({ className = '' }: { className?: string }) { return <div className={\`own \${className}\`}><b data-testid="b" className="b" /></div>; }
    function Other() { return <p className="lit">b</p>; }
    export default function Page({ on = false }: { on?: boolean }) { return <><Frame className={on ? 'lit' : ''}><Bar /></Frame><Own className={on ? 'lit' : 'unlit'} /><Other /></>; }`,
    {},
    { 'given.css': '.bar, .b { display: block; width: 1px; height: 1px; } .lit .bar { width: 6px; } .own.lit > .b { height: 8px; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const now = (): unknown[] => [screen.at('bar', 'width'), screen.at('b', 'height')];
  assert.deepEqual(now(), [1, 1]);
  await screen.update({ on: true });
  assert.deepEqual(now(), [6, 8]);
  await screen.update({ on: false });
  assert.deepEqual(now(), [1, 1]);
});

test(':has() asks what stands in the element, also what a component in it always draws', async () => {
  const screen = await moving(
    `import './box.css';
    function Icon() { return <b className="icon">i</b>; }
    export default function Page({ busy = false, note }: { busy?: boolean; note?: string }) {
      return (
        <div>
          <div data-testid="always" className="box"><Icon /></div>
          <div data-testid="times" className="box">{busy && <Icon />}<i /></div>
          <div data-testid="direct" className="line"><p><Icon /></p>{note && <em className="note">{note}</em>}</div>
          <div data-testid="states" className="form"><button disabled={busy}>Go</button></div>
        </div>
      );
    }`,
    {},
    { 'box.css': '.box, .line, .form { padding: 1px; } .box:has(.icon) { padding: 2px; } .line:has(> .icon) { padding: 3px; } .line:has(> .note) { padding: 4px; } .form:has(:disabled) { padding: 5px; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const now = (): unknown[] => ['always', 'times', 'direct', 'states'].map((name) => screen.at(name, 'padding'));
  assert.deepEqual(now(), [2, 1, 1, 1]);
  await screen.update({ busy: true, note: 'seen' });
  assert.deepEqual(now(), [2, 2, 4, 5]);
});

test(':has() is told by a component in the element that draws what it asks for only at times', async () => {
  const screen = await moving(
    `import './box.css';
    import { useState } from 'react';
    function Icon() { const [on, setOn] = useState(false); return <button onClick={() => setOn(!on)}>go{on && <b className="icon">i</b>}</button>; }
    export default function Page() { return <div data-testid="box" className="box"><Icon /></div>; }`,
    {},
    { 'box.css': '.box { padding: 1px; } .box:has(.icon) { padding: 2px; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.equal(screen.at('box', 'padding'), 1);
  await screen.press({ role: 'button' });
  assert.equal(screen.at('box', 'padding'), 2);
  await screen.press({ role: 'button' });
  assert.equal(screen.at('box', 'padding'), 1);
});
