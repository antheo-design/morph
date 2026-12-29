import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { moving } from './moving.js';

/** Where a finger is in a drawing, and on which of its shapes: the questions a browser answers about an SVG. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

const HIT = `import { useRef, useState, type PointerEvent } from 'react';
export default function Hit() {
  const svg = useRef<SVGSVGElement>(null);
  const cut = useRef<SVGGElement>(null);
  const [said, say] = useState('');
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const box = svg.current;
    const m = box?.getScreenCTM();
    if (!box || !m) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const shapes = Array.from(cut.current?.children ?? []).filter((el): el is SVGGeometryElement => el instanceof SVGGeometryElement);
    const pt = box.createSVGPoint();
    pt.x = p.x;
    pt.y = p.y;
    say(Math.round(p.x) + ',' + Math.round(p.y) + ' of ' + shapes.length + ': ' + shapes.map((el) => (el.isPointInFill(pt) ? 'fill' : el.isPointInStroke(pt) ? 'stroke' : '-')).join(' '));
  };
  return <div data-testid="box" onPointerDown={at}>
    <svg ref={svg} viewBox="-10 0 100 50" width={200} height={200}>
      <g ref={cut} strokeWidth={6}>
        <circle cx={20} cy={20} r={10} stroke="red" />
        <path d="M40 0H60V40H40ZM45 10H55V30H45Z" fillRule="evenodd" />
        <g><rect x={0} y={0} width={5} height={5} /></g>
      </g>
    </svg>
    <p data-testid="said">{said}</p>
  </div>;
}`;

test('a finger is found in the units of the drawing, on the shape it is on', needsKit, async () => {
  // twice as large as its viewBox, and in the middle of what is left: 50 points from the top
  const layout = ({ props }: { props: Record<string, unknown> }) => (props['viewBox'] ? { x: 30, y: 40, width: 200, height: 200 } : null);
  const screen = await moving(HIT, { layout });
  assert.deepEqual(errors(screen), []);
  const down = async (x: number, y: number): Promise<string> => {
    await screen.fire({ testID: 'box' }, 'onTouchStart', { touches: [{ pageX: x, pageY: y, identifier: 1 }], changedTouches: [{ pageX: x, pageY: y, identifier: 1 }], pageX: x, pageY: y });
    return screen.get({ testID: 'said' }).text;
  };
  // (20, 20) of the drawing: 30 + (20 + 10) * 2, 40 + 50 + 20 * 2
  assert.equal(await down(90, 130), '20,20 of 2: fill -');
  // 12 from the middle of the circle, whose stroke reaches to 13
  assert.equal(await down(114, 130), '32,20 of 2: stroke -');
  assert.equal(await down(134, 130), '42,20 of 2: - fill');
  // the hole of the path
  assert.equal(await down(150, 130), '50,20 of 2: - -');
});

const PAINTED = `export default function Painted({ on = false }: { on?: boolean }) {
  return <svg viewBox="0 0 10 10" width={10} height={10}>
    <defs><linearGradient id="g" x1="0" y1="0" x2="0.5" y2="0" spreadMethod="reflect"><stop offset="0" stopColor="red" /><stop offset="0.25" stopColor="blue" /></linearGradient></defs>
    <rect width={10} height={10} fill="url(#g)" visibility={on ? 'visible' : 'hidden'} />
  </svg>;
}`;

test('a gradient goes on past its end, and a shape that is not visible is not drawn', needsKit, async () => {
  const screen = await moving(PAINTED);
  assert.deepEqual(errors(screen), []);
  const [line] = screen.findAll({ type: 'LinearGradient' });
  assert.deepEqual([line?.props['x1'], line?.props['x2']], [-4, 4.5]);
  const stops = screen.findAll({ type: 'Stop' }).map((e) => [Number(e.props['offset']) * 8.5 - 4, e.props['stopColor']] as const);
  const near = (x: number, colour: string): boolean => stops.some(([at, is]) => is === colour && Math.abs(at - x) < 1e-6);
  // from 0 to 0.5, and back again to 1
  for (const [x, colour] of [[0, 'red'], [0.125, 'blue'], [0.875, 'blue'], [1, 'red']] as const) assert.ok(near(x, colour), `${colour} at ${x} in ${JSON.stringify(stops)}`);
  const rect = (): unknown => screen.findAll({ type: 'Rect' })[0]?.props['opacity'];
  assert.equal(rect(), 0);
  await screen.update({ on: true });
  assert.equal(rect(), undefined);
});

const ORDERED = `export default function Ordered({ ink = 'black' }: { ink?: string }) {
  return <svg viewBox="0 0 10 10" width={10} height={10}>{['M0 0H5', 'M0 5H5'].map((d) => <path key={d} d={d} fill="red" stroke={ink} strokeWidth={2} opacity={0.5} paintOrder="stroke" />)}</svg>;
}`;

test('a stroke that is painted first is under the fill', needsKit, async () => {
  const screen = await moving(ORDERED);
  assert.deepEqual(errors(screen), []);
  assert.deepEqual(screen.findAll({ type: 'Path' }).map((e) => [e.props['d'], e.props['fill'], e.props['stroke'], e.props['opacity']]), [['M0 0H5', 'none', 'black', 1], ['M0 0H5', 'red', 'none', 1], ['M0 5H5', 'none', 'black', 1], ['M0 5H5', 'red', 'none', 1]]);
  assert.deepEqual(screen.findAll({ type: 'G' }).map((e) => e.props['opacity']), [0.5, 0.5]);
});

test('what asks and draws so has the types of a phone', needsKit, async () => {
  for (const code of [HIT, PAINTED, ORDERED]) {
    const { files } = await toNative({ 'src.tsx': code }, 'src.tsx', { webViews: false });
    assert.deepEqual(checkNative(files, { types: true }).findings, []);
  }
});
