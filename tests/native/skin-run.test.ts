import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { looked } from './looked.js';
import { shown } from './shown.js';
import { loadDrawing } from './skia.js';

/** `@keyframes` that turn the angle, or move the stops, of a gradient: `to { --angle: 360deg }`. */

const TYPED = `@property --angle { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
@property --stop { syntax: '<percentage>'; initial-value: 10%; inherits: false; }`;
const CARD = `${TYPED}
.card { width: 80px; height: 40px; border: 2px solid transparent; background: linear-gradient(#000, #000) padding-box, conic-gradient(from calc(var(--angle) - 20deg), transparent, #00f var(--stop), #fff calc(var(--stop) * 2), transparent) border-box; animation: turn 3s linear infinite; }
@keyframes turn { to { --angle: 360deg; } }`;

interface Runs {
  textBetween(from: string, to: string): (along: number) => string;
  imageOf(run: object, rest: string): (clock: number) => string;
}

test('a gradient whose angle @keyframes turn is played by the painter, with its text at both ends', needsKit, async () => {
  const { code, diagnostics } = await looked(`import './card.css';\nexport const Card = () => <div className="card"><b>a</b></div>;\n`, { 'card.css': CARD });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const run = code.slice(code.indexOf('run={'), code.indexOf('/>', code.indexOf('run={'))).replace(/\s+/g, ' ');
  assert.match(run, /name: 'turn'/);
  assert.match(run, /at: 0, image: '[^']*from -20deg/);
  assert.match(run, /at: 1, image: '[^']*from 340deg/);
  assert.match(run, /duration: 3000, ease: 'linear', times: 'infinite'/);
});

test('one variable that has no type has nothing between two values, and that is said', needsKit, async () => {
  const { code, diagnostics } = await looked(`import './card.css';\nexport const Card = () => <div className="card"><b>a</b></div>;\n`, { 'card.css': CARD.replace(TYPED, '.card { --angle: 0deg; --stop: 10%; }') });
  assert.doesNotMatch(code, /run=\{/);
  assert.match(diagnostics.map((d) => d.message).join('\n'), /its @keyframes turn are not run/);
});

test('two animations by state: each has its own steps, and what else a step says is played as a style', needsKit, async () => {
  const css = `${TYPED}
.rim { width: 40px; height: 40px; opacity: 0; background-image: conic-gradient(from var(--angle), #f00, #00f var(--stop), #f00); }
.rim[data-on='pulse'] { animation: pulse 1600ms ease-out both; }
.rim[data-on='loop'] { opacity: 1; animation: turn var(--time, 2s) linear infinite; }
@keyframes pulse { 0% { opacity: 0; --angle: 180deg; --stop: 5%; } 10% { opacity: 1; } 100% { opacity: 0; --angle: 30deg; --stop: 60%; } }
@keyframes turn { from { --angle: 360deg; } to { --angle: 0deg; } }`;
  const { code, diagnostics } = await looked(`import './rim.css';\nexport const Rim = ({ on }: { on: 'pulse' | 'loop' | 'off' }) => <span className="rim" data-on={on} />;\n`, { 'rim.css': css });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.equal(code.split('run={').length - 1, 2, code);
  assert.match(code, /animationName: \{/);
});

test('numbers and colours go from one text to the other; two that are made differently change half way', needsKit, async () => {
  const { textBetween, imageOf } = await loadDrawing<Runs>('skin-run.ts');
  const way = textBetween('conic-gradient(from 0deg, #ff0000, rgba(0, 0, 0, 0) 10%)', 'conic-gradient(from 360deg, #0000ff, rgba(0, 0, 0, 0) 30%)');
  assert.equal(way(0.5), 'conic-gradient(from 180deg, rgba(128, 0, 128, 1), rgba(0, 0, 0, 0) 20%)');
  const jump = textBetween('linear-gradient(#000, #fff)', 'conic-gradient(#000, #fff)');
  assert.deepEqual([jump(0.4), jump(0.6)], ['linear-gradient(#000, #fff)', 'conic-gradient(#000, #fff)']);

  const steps = [{ at: 0, image: 'x(0deg)' }, { at: 0.5, image: 'x(100deg)' }, { at: 1, image: 'x(120deg)' }];
  const once = imageOf({ name: 'a', steps, duration: 1000, delay: 200, ease: 'linear' }, 'x(7deg)');
  assert.deepEqual([0, 450, 700, 950, 1300].map(once), ['x(7deg)', 'x(50deg)', 'x(100deg)', 'x(110deg)', 'x(7deg)']);
  const back = imageOf({ name: 'a', steps, duration: 1000, ease: 'linear', times: 'infinite', direction: 'alternate' }, 'x(7deg)');
  assert.deepEqual([500, 1250].map(back), ['x(100deg)', 'x(110deg)']);
});

test('it runs on the phone: the canvas gets another picture without a render, and stands still when it leaves', needsKit, async () => {
  const { screen, said } = await shown({
    'src.tsx': `import './card.css';\nlet drawn = 0;\nexport function App() { drawn++; return <div className="card" data-testid="card"><b data-testid="count">{drawn}</b></div>; }\n`,
    'card.css': CARD,
  });
  assert.deepEqual(said, []);
  const picture = (): unknown => screen.get({ type: 'Picture' }).props['picture'];
  const first = picture();
  await screen.advance(100);
  const second = picture();
  assert.ok(first && second && first !== second);
  assert.equal(screen.get({ testID: 'count' }).text, '1');
  await screen.unmount();
});

test('a gradient that goes round with the sine of an angle is where it should be all along the way', needsKit, async () => {
  const { screen, said, code } = await shown({
    'src.tsx': `import './glow.css';\nexport const App = ({ tone }: { tone: string }) => <div className="glow" style={{ '--tone': tone } as React.CSSProperties} />;\n`,
    'glow.css': `@property --drift { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
.glow { width: 100px; height: 100px; background: radial-gradient(50% 40% at calc(50% + 30% * cos(var(--drift))) calc(40% + 20% * sin(2 * var(--drift))), var(--tone), transparent), radial-gradient(60% 60% at 50% 20%, #ff0000, transparent); animation: drift 48s linear infinite; }
@keyframes drift { to { --drift: 360deg; } }`,
  }, { props: { tone: '#00ff00' } });
  assert.deepEqual(said, []);
  assert.match(code, /steps: bent\(`radial-gradient\(50% 40% at §% §%, \$\{tone\}/);
  assert.ok(screen.get({ type: 'Picture' }).props['picture']);
  const { bent, imageOf } = await loadDrawing<Runs & { bent(image: string, numbers: number[][]): { at: number; image: string }[] }>('skin-run.ts');
  const numbers = JSON.parse(`[${/§[^]*?`, \[([^]*?)\]\s*\)/.exec(code)?.[1]?.replace(/,(\s*)$/, '$1').replace(/,(\s*\])/g, '$1') ?? ''}]`) as number[][];
  const run = { name: 'drift', steps: bent('at §% §%', numbers), duration: 48000, ease: 'linear', times: 'infinite' };
  for (const share of [0, 0.1, 0.25, 0.4, 0.8]) {
    const [x = 0, y = 0] = (imageOf(run, '')(share * 48000).match(/-?[\d.]+/g) ?? []).map(Number);
    const turn = share * 2 * Math.PI;
    assert.ok(Math.abs(x - (50 + 30 * Math.cos(turn))) < 0.3 && Math.abs(y - (40 + 20 * Math.sin(2 * turn))) < 0.3, `${share}: ${x} ${y}`);
  }
});
