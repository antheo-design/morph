import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Diagnostic } from '../../src/types.js';
import { looked } from './looked.js';
import { moving, near, type Moving } from './moving.js';

const said = (diagnostics: readonly Diagnostic[]): string[] => diagnostics.filter((d) => /^native-(?:style|state|still|class)$/.test(d.code) && d.severity !== 'info').map((d) => d.message);

/** Where a point of a shape is in the drawing, by the matrix the shape has now. */
const placed = (screen: Moving, shape: { type: string; at?: number }, [x, y]: readonly [number, number]): [number, number] => {
  const matrix = screen.at(shape, 'matrix') ?? screen.at(shape, 'transform');
  assert.ok(Array.isArray(matrix) && matrix.length === 6, `${shape.type} has no matrix: ${JSON.stringify(matrix)}`);
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = matrix as number[];
  return [a * x + c * y + e, b * x + d * y + f];
};
const isAt = (found: readonly [number, number], [x, y]: readonly [number, number], by: number, what: string): void => {
  near(found[0], x, by, `${what}, across,`);
  near(found[1], y, by, `${what}, down,`);
};

test('a shape turns around the middle of the drawing or its own, by the box CSS names', async () => {
  const screen = await moving(
    `import './dial.css';
    export default function Dial() {
      return (
        <svg viewBox="0 0 48 48" width={48} height={48}>
          <rect className="view" x="0" y="0" width="10" height="4" />
          <rect className="own" x="20" y="10" width="10" height="4" />
          <g className="corner"><path d="M0 0h4" /></g>
        </svg>
      );
    }`,
    {},
    { 'dial.css': '.view { transform: rotate(90deg); transform-origin: center; } .own { transform-box: fill-box; transform-origin: 100% 100%; transform: translate(50%, 0) rotate(180deg); } .corner { transform: translate(3px, 5px) scale(2); }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  // a quarter turn around 24, 24 takes the corner at 0, 0 to the right one
  isAt(placed(screen, { type: 'Rect', at: 0 }, [0, 0]), [48, 0], 1e-6, 'around the drawing');
  // around its own corner at 30, 14, and half of its width to the right
  isAt(placed(screen, { type: 'Rect', at: 1 }, [30, 14]), [35, 14], 1e-6, 'the origin');
  isAt(placed(screen, { type: 'Rect', at: 1 }, [20, 10]), [45, 18], 1e-6, 'the corner across');
  isAt(placed(screen, { type: 'G' }, [1, 1]), [5, 7], 1e-6, 'a group around the corner of the drawing');
});

test('@keyframes turn a shape around its own middle, in the time a variable from around says', async () => {
  const screen = await moving(
    `import './arc.css';
    import type { CSSProperties } from 'react';
    function Arc() {
      return <svg viewBox="0 0 48 48"><circle className="arc" cx="12" cy="24" r="6" /></svg>;
    }
    export default function Page({ speed = 1 }: { speed?: number }) { return <div style={{ '--speed': speed } as CSSProperties}><Arc /></div>; }`,
    {},
    { 'arc.css': '@keyframes turn { to { transform: rotate(360deg); } } .arc { transform-box: fill-box; transform-origin: center; animation: turn calc(2s / var(--speed, 1)) linear infinite; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  isAt(placed(screen, { type: 'Circle' }, [18, 24]), [18, 24], 0.7, 'the right end at first');
  await screen.advance(500);
  isAt(placed(screen, { type: 'Circle' }, [18, 24]), [12, 30], 0.7, 'the right end after a quarter');
  isAt(placed(screen, { type: 'Circle' }, [12, 24]), [12, 24], 1e-6, 'its middle');
  // in a browser the time that is past stays: half a second of two is a quarter, of one it is a half
  await screen.update({ speed: 2 });
  await screen.advance(20);
  isAt(placed(screen, { type: 'Circle' }, [18, 24]), [6, 24], 1.2, 'the right end once it takes half as long');
});

test('what @keyframes say of a shape between, before and after them is as in CSS', async () => {
  const screen = await moving(
    `import './beat.css';
    export default function Beat() {
      return (
        <svg viewBox="0 0 100 100">
          <circle className="beat" cx="50" cy="50" r="10" opacity="0.4" />
          <circle className="late" cx="50" cy="50" r="10" />
          <circle className="back" cx="50" cy="50" r="10" />
        </svg>
      );
    }`,
    {},
    {
      'beat.css': `@keyframes beat { 0%, 100% { transform: scale(1); opacity: 0; } 50% { transform: scale(3); opacity: 1; } }
        @keyframes move { from { transform: translateX(10px); } to { transform: translateX(30px); } }
        svg circle { transform-box: fill-box; transform-origin: 50% 50%; }
        .beat { animation: beat 400ms linear 1; }
        .late { transform: translateY(7px); animation: move 200ms linear 100ms both; }
        .back { animation: move 200ms steps(2, end) -100ms infinite alternate; }`,
    },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  isAt(placed(screen, { type: 'Circle', at: 1 }, [50, 50]), [60, 50], 0.1, 'held at the first point while it waits');
  await screen.advance(200);
  isAt(placed(screen, { type: 'Circle', at: 0 }, [60, 50]), [80, 50], 2.5, 'three times as large half way');
  // a phone starts to count with the first picture, one or two of them after the element is there
  near(screen.at({ type: 'Circle', at: 0 }, 'opacity'), 1, 0.17, 'and all there');
  isAt(placed(screen, { type: 'Circle', at: 1 }, [50, 50]), [70, 50], 3, 'half way after its delay');
  // 300 ms of 200 there and back, in two stairs: half of the way back, where it stands at the middle
  isAt(placed(screen, { type: 'Circle', at: 2 }, [50, 50]), [70, 50], 0.1, 'on its way back');
  await screen.advance(300);
  isAt(placed(screen, { type: 'Circle', at: 0 }, [60, 50]), [60, 50], 1e-6, 'as it was once it is over');
  near(screen.at({ type: 'Circle', at: 0 }, 'opacity'), 0.4, 1e-6, 'its own opacity');
  isAt(placed(screen, { type: 'Circle', at: 1 }, [50, 50]), [80, 50], 1e-6, 'kept at the last point');
});

test('animation-play-state stops an animation where it is, and it goes on from there', async () => {
  const screen = await moving(
    `import './run.css';
    export default function Run({ held = false }: { held?: boolean }) {
      return (
        <div className="frame" data-held={held || undefined}>
          <i data-testid="bar" className="bar" />
          <svg viewBox="0 0 10 10"><rect className="dot" x="0" y="0" width="1" height="1" /></svg>
        </div>
      );
    }`,
    {},
    { 'run.css': '@keyframes go { from { transform: translateX(0); } to { transform: translateX(100px); } } .bar, .dot { animation: go 1s linear infinite; } .bar { display: block; } .frame[data-held] * { animation-play-state: paused; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  await screen.advance(300);
  isAt(placed(screen, { type: 'Rect' }, [0, 0]), [30, 0], 3, 'the shape after 300 ms');
  await screen.update({ held: true });
  assert.equal(screen.at('bar', 'animationPlayState'), 'paused');
  const [x] = placed(screen, { type: 'Rect' }, [0, 0]);
  await screen.advance(400);
  isAt(placed(screen, { type: 'Rect' }, [0, 0]), [x, 0], 2, 'the shape while it is held');
  await screen.update({ held: false });
  assert.equal(screen.at('bar', 'animationPlayState'), 'running');
  await screen.advance(200);
  isAt(placed(screen, { type: 'Rect' }, [0, 0]), [x + 20, 0], 4, 'the shape once it goes on');
});

test('a transform of a shape that cannot be worked out is said, with its place', async () => {
  const { diagnostics } = await looked(
    `import './odd.css';
    export function Dial({ at }: { at: number[] }) {
      return (
        <svg>
          <g className="own">{at.map((x) => <path key={x} d={'M' + x + ' 0h4'} />)}</g>
          <circle className="view" r="4" />
          <circle className="matrix" r="4" />
        </svg>
      );
    }`,
    { 'odd.css': '.own { transform-box: fill-box; transform-origin: center; transform: rotate(9deg); } .view { transform-origin: center; transform: rotate(9deg); } .matrix { transform: matrix(1, 0, 0, 1, 4, 4); }' },
  );
  const found = diagnostics.filter((d) => d.code === 'native-style').map((d) => `${d.line} ${d.message}`);
  assert.ok(found.some((m) => /^5 own \(transform-box\): how large <g> is cannot be asked/.test(m)), JSON.stringify(found));
  assert.ok(found.some((m) => /^6 view \(transform\): the size of the drawing/.test(m)), JSON.stringify(found));
  assert.ok(found.some((m) => /^7 matrix \(transform\): matrix\(\) is not worked out/.test(m)), JSON.stringify(found));
});

test('a group turns around the box of all that stands in it', async () => {
  const screen = await moving(
    `import './bin.css';
    export default function Bin({ open = false, wide = 18 }: { open?: boolean; wide?: number }) {
      return (
        <svg viewBox="0 0 24 24" width={24} height={24}>
          <g className="lid" data-open={open}>
            <path d={'M3 6h' + wide} />
            <g><rect x="8" y="2" width="8" height="4" /></g>
          </g>
          <path d="M10 11v6" />
        </svg>
      );
    }`,
    {},
    { 'bin.css': '.lid { transform-box: fill-box; transform-origin: 50% 100%; transition: transform 200ms linear; } .lid[data-open="true"] { transform: rotate(90deg) translateY(-50%); }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  // together they fill 3 to 21 across and 2 to 6 down, so it turns around 12, 6
  isAt(placed(screen, { type: 'G' }, [21, 6]), [21, 6], 1e-6, 'its corner at first');
  await screen.update({ open: true });
  await screen.advance(400);
  isAt(placed(screen, { type: 'G' }, [12, 6]), [14, 6], 1e-3, 'the place it turns around, moved by half of its height');
  isAt(placed(screen, { type: 'G' }, [21, 6]), [14, 15], 1e-3, 'its corner once it is open');
});

test('a shape moves to its next transform where CSS has a transition for it, also back from half of the way', async () => {
  const screen = await moving(
    `import './hand.css';
    export default function Hand({ open = false, still = false }: { open?: boolean; still?: boolean }) {
      return <svg viewBox="0 0 40 40" width={40} height={40}><rect className="hand" data-open={open} style={still ? { transition: 'none' } : undefined} x="0" y="0" width="4" height="4" /></svg>;
    }`,
    {},
    { 'hand.css': '.hand { transition: transform 400ms linear; } .hand[data-open="true"] { transform: translateX(20px); }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const x = (): number => placed(screen, { type: 'Rect' }, [0, 0])[0];
  near(x(), 0, 1e-6, 'the shape at first');
  await screen.update({ open: true });
  await screen.advance(200);
  // half of the way, give or take the picture the clock starts with
  near(x(), 10, 1.7, 'the shape after half of the time');
  await screen.advance(300);
  near(x(), 20, 1e-6, 'the shape after all of the time');
  await screen.update({ open: false });
  await screen.advance(100);
  near(x(), 15, 1.7, 'the shape a quarter of the way back');
  // it turns round there, and takes no longer than it was under way
  await screen.update({ open: true });
  await screen.advance(140);
  near(x(), 20, 1e-6, 'the shape that turned round');
  await screen.update({ open: false, still: true });
  await screen.advance(20);
  near(x(), 0, 1e-6, 'the shape without a transition');
});

test('a shape that is turned under a condition: its turn is read out of every case', async () => {
  const { diagnostics, code } = await looked(
    `import './mark.css';
    export function Mark({ kind, on }: { kind: 'a' | 'b'; on: boolean }) {
      const isOn = kind === 'a' && on;
      return <svg viewBox="0 0 10 10" width="10" height="10"><path className={isOn ? 'mark on' : 'mark'} d="M1 1h8" /></svg>;
    }`,
    { 'mark.css': '.mark { transform-box: fill-box; transform-origin: center; } .mark.on { transform: rotate(45deg); }' },
  );
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), []);
  assert.match(code, /rotate/);
});

test('a shape with a transform attribute of its own keeps it while translate moves it, and gives it up to keyframes that say transform', async () => {
  const screen = await moving(
    `import './own.css';
    export default function Own() {
      return <svg viewBox="0 0 48 48" width={48} height={48}><g className="bob" transform="scale(2) translate(-1 -2)"><path d="M0 0h4" /></g><g className="turn" transform="rotate(90 4 0)"><path d="M0 0h4" /></g></svg>;
    }`,
    {},
    { 'own.css': '@keyframes bob { from { translate: 0 0; } to { translate: 0 10px; } } .bob { animation: bob 1000ms linear infinite; } @keyframes turn { from { transform: translateX(0); } to { transform: translateX(10px); } } .turn { animation: turn 1000ms linear 1000ms 1; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  await screen.advance(500);
  // twice as large, one to the left and two up of that, and half of the way down
  isAt(placed(screen, { type: 'G', at: 0 }, [1, 2]), [0, 5], 0.4, 'both together');
  isAt(placed(screen, { type: 'G', at: 1 }, [0, 0]), [4, -4], 1e-6, 'the attribute alone before its time');
  await screen.advance(1000);
  isAt(placed(screen, { type: 'G', at: 1 }, [0, 0]), [5, 0], 0.4, 'the keyframes alone');
});

test('a line keeps its width in a drawing that is stretched, said by a class or a style', async () => {
  const css = '.line { vector-effect: non-scaling-stroke; }';
  const source = `import './line.css';
export function Line() { return <svg viewBox="0 0 20 20" preserveAspectRatio="none"><path className="line" d="M1 4v4" /><path style={{ vectorEffect: 'non-scaling-stroke' }} d="M5 4v4" /></svg>; }`;
  const screen = await moving(source, {}, { 'line.css': css });
  assert.deepEqual(said(screen.diagnostics), []);
  for (const at of [0, 1]) assert.equal(screen.at({ type: 'Path', at }, 'vectorEffect'), 'non-scaling-stroke');
});

test('shapes of one kind each start at their own time, counted by :nth-of-type()', async () => {
  const css = '@keyframes rain { to { opacity: 0; } } .drop { animation: rain 900ms linear infinite; } .cloud .drop:nth-of-type(2) { animation-delay: 300ms; } .cloud .drop:nth-of-type(3) { animation-delay: 600ms; }';
  const source = `import './rain.css';
export function Rain() { return <svg viewBox="0 0 20 20"><g className="cloud"><path d="M0 0h17z" /><path className="drop" d="M1 4v4" /><path className="drop" d="M5 4v4" /></g></svg>; }`;
  const screen = await moving(source, {}, { 'rain.css': css });
  const drops = (): number[] => [1, 2].map((at) => Number(screen.at({ type: 'Path', at }, 'opacity') ?? 1));
  assert.deepEqual(drops(), [1, 1]);
  await screen.advance(450);
  const [second, third] = drops();
  assert.ok(second !== undefined && third !== undefined && second < 1 && second > 0.4 && third === 1, `${second} ${third}`);
});

test('a line that is said as a style goes over the attribute, and moves to its next shape', async () => {
  const screen = await moving(
    `import './plot.css';
    export default function Plot({ line = 'M0 0L10 10' }: { line?: string }) {
      return (
        <svg viewBox="0 0 10 10" width={10} height={10}>
          <path className="line" d={line} style={{ d: \`path('\${line}')\` }} />
          <path className="own" d="M0 0h1" />
        </svg>
      );
    }`,
    {},
    { 'plot.css': '.line { transition: d 400ms linear; } .own { d: path("M0 0h9"); }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.equal(screen.at({ type: 'Path', at: 1 }, 'd'), 'M0 0h9');
  assert.equal(screen.at({ type: 'Path', at: 0 }, 'd'), 'M0 0L10 10');
  assert.match(screen.code, /transitionProperty: '?"?d/);
  await screen.update({ line: 'M0 10L10 0' });
  await screen.advance(500);
  assert.equal(screen.at({ type: 'Path', at: 0 }, 'd'), 'M0 10L10 0');
});

test('a shape fades by its transition while its @keyframes move it', async () => {
  const css = '@keyframes drop { from { translate: 0 0; } to { translate: 0 8px; } } .arrow { animation: drop 1000ms linear infinite; transition: opacity 400ms linear; } .arrow[data-state="done"] { opacity: 0; }';
  const source = `import './arrow.css';
export default function Arrow({ state = 'idle' }: { state?: string }) { return <svg viewBox="0 0 20 20" width={20} height={20}><g className="arrow" data-state={state}><path d="M1 4v4" /></g></svg>; }`;
  const screen = await moving(source, {}, { 'arrow.css': css });
  assert.deepEqual(said(screen.diagnostics), []);
  const opacity = (): number => Number(screen.at({ type: 'G' }, 'opacity') ?? 1);
  assert.equal(opacity(), 1);
  await screen.update({ state: 'done' });
  await screen.advance(200);
  const half = opacity();
  assert.ok(half > 0.2 && half < 0.8, `${half}`);
  await screen.advance(500);
  assert.equal(opacity(), 0);
});

test('what cannot go along with @keyframes is still said', async () => {
  const css = '@keyframes drop { to { translate: 0 8px; } } .arrow { animation: drop 1000ms linear infinite; transition: fill 400ms linear; fill: red; } .arrow[data-state="done"] { fill: blue; }';
  const source = `import './arrow.css';
export default function Arrow({ state = 'idle' }: { state?: string }) { return <svg viewBox="0 0 20 20"><g className="arrow" data-state={state}><path d="M1 4v4" /></g></svg>; }`;
  const screen = await moving(source, {}, { 'arrow.css': css });
  assert.match(said(screen.diagnostics).join('\n'), /do not run beside a transition/);
});

test('attributes made in a list and spread on shapes are read for their classes', async () => {
  const source = `const CELLS = Array.from({ length: 3 }, (_, at) => ({ x: at * 6, y: 0, width: 4, height: 4, className: 'cell' }));
export default function Cells() { return <svg viewBox="0 0 20 20">{CELLS.map((attrs) => <rect key={attrs.x} {...attrs} />)}</svg>; }`;
  const screen = await moving(`import './cells.css';\n${source}`, {}, { 'cells.css': '.cell { opacity: 0.5; }' });
  assert.deepEqual(said(screen.diagnostics), []);
  for (const at of [0, 1, 2]) assert.equal(Number(screen.at({ type: 'Rect', at }, 'opacity')), 0.5);
});

test('a rule on a data attribute is not asked of a Fragment', async () => {
  const source = `import { Fragment } from 'react';
import './rows.css';
export default function Rows() { return <svg viewBox="0 0 20 20">{[1, 2].map((id) => <Fragment key={id}><path data-num="" d="M1 4v4" /></Fragment>)}</svg>; }`;
  const screen = await moving(source, {}, { 'rows.css': '[data-num] { opacity: 0.5; }' });
  assert.deepEqual(said(screen.diagnostics), []);
  assert.equal(Number(screen.at({ type: 'Path', at: 1 }, 'opacity')), 0.5);
});

test('a ring turned about its middle is as large as its props say, and a screen reader is told how full it is', async () => {
  const source = `export default function Ring({ size = 64, value = 30 }: { size?: number; value?: number }) {
  return <svg width={size} height={size} role="progressbar" aria-label="Upload" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}><circle cx={size / 2} cy={size / 2} r={20} style={{ transform: 'rotate(-90deg)', transformOrigin: '50% 50%' }} /></svg>;
}`;
  const screen = await moving(source, {});
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual(screen.get({ role: 'progressbar' }).props['accessibilityValue'], { min: 0, max: 100, now: 30 });
});
