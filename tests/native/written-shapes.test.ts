import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { converted } from './converted.js';
import { moving } from './moving.js';

/** Shapes of an SVG that code moves, a frame at a time, by their attributes and styles. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

const PEN = `import { useEffect, useRef } from 'react';
export default function Pen({ tone = 'red' }: { tone?: string }) {
  const paths = useRef<(SVGPathElement | null)[]>([]);
  useEffect(() => {
    let at = 0;
    const id = setInterval(() => {
      at += 10;
      paths.current.forEach((el, i) => {
        if (!el) return;
        el.setAttribute('d', \`M0 0L\${at} \${i}\`);
        if (i === 1) el.style.opacity = String(at / 100);
        el.setAttribute('stroke-dashoffset', String(at));
      });
    }, 100);
    return () => clearInterval(id);
  }, []);
  return <svg viewBox="0 0 100 100" width={100} height={100}>
    {[0, 1].map((i) => <path key={i} data-testid={'p' + i} ref={(el) => void (paths.current[i] = el)} d="" stroke={tone} strokeDasharray="4" style={i ? { opacity: 0 } : undefined} />)}
  </svg>;
}`;

test('a path that code draws a piece longer each time is told its new form, without a render', needsKit, async () => {
  const screen = await moving(PEN);
  assert.deepEqual(errors(screen), []);
  assert.match(screen.code, /writeShape\(el, \{\s+d: /);
  const paths = (): Record<string, unknown>[] => screen.findAll({ type: 'Path' }).map((e) => ({ d: e.props['d'], opacity: e.props['opacity'] ?? e.style['opacity'], offset: e.props['strokeDashoffset'], stroke: e.props['stroke'] }));
  assert.deepEqual(paths().map((p) => p['d']), ['', '']);
  await screen.advance(250);
  assert.deepEqual(paths(), [
    { d: 'M0 0L20 0', opacity: undefined, offset: 20, stroke: 'red' },
    { d: 'M0 0L20 1', opacity: 0.2, offset: 20, stroke: 'red' },
  ]);
  // React draws it again with another colour, and leaves what it did not change
  await screen.update({ tone: 'blue' });
  assert.deepEqual(paths()[1], { d: 'M0 0L20 1', opacity: 0.2, offset: 20, stroke: 'blue' });
  await screen.unmount();
});

test('the children of an svg are its shapes, written only when a value is new', needsKit, async () => {
  const screen = await moving(`import { useLayoutEffect, useRef } from 'react';
  export default function Dots({ at = 5 }: { at?: number }) {
    const ref = useRef<SVGSVGElement>(null);
    useLayoutEffect(() => {
      const svg = ref.current;
      if (!svg) return;
      const attrs: Record<string, string | number> = { cx: at, r: 3, transform: 'translate(10 0)' };
      const nodes = svg.children;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        for (const name in attrs) {
          const value = String(attrs[name]);
          if (node.getAttribute(name) !== value) node.setAttribute(name, value);
        }
      }
    });
    return <svg ref={ref} viewBox="0 0 10 10" width={10} height={10}><circle cx={1} cy={1} r={1} /><circle cx={2} cy={2} r={1} /></svg>;
  }`);
  assert.deepEqual(errors(screen), []);
  const circles = (): unknown[] => screen.findAll({ type: 'Circle' }).map((e) => [e.props['cx'], e.props['cy'], e.props['r'], e.props['matrix']]);
  assert.deepEqual(circles(), [['5', 1, '3', [1, 0, 0, 1, 10, 0]], ['5', 2, '3', [1, 0, 0, 1, 10, 0]]]);
  await screen.update({ at: 7 });
  assert.deepEqual(circles().map((c) => (c as unknown[])[0]), ['7', '7']);
});

test('what no shape of a phone has is not written, and is said', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A() {
  const line = useRef<SVGPathElement>(null);
  const run = () => {
    line.current!.setAttribute('data-on', '1');
    line.current!.style.transform = 'rotate(4deg)';
    line.current!.style.opacity = '';
    if (line.current!.getAttribute('d') === 'M0 0') run();
    line.current!.setAttribute('d', 'M1 1');
  };
  return <svg onClick={run}><path ref={line} d="M0 0" /></svg>;
}`);
  // nothing looks at the attribute of line 6, so nothing is lost with it
  assert.deepEqual(c.said('native-node').sort(), ['error 7', 'error 8', 'error 9', 'info 6']);
});

test('a transform of an attribute is the matrix SVG means by it, and a component lists what it says itself', async () => {
  const { matrixOf, writeShape } = await loadNativeHelper<{ matrixOf: (transform: string) => number[]; writeShape: (shape: object, attributes: object) => void }>('element-shape', { 'react-native': { processColor: (c: string) => `colour ${c}` } });
  const near = (transform: string, wanted: number[]): void => matrixOf(transform).forEach((n, i) => assert.ok(Math.abs(n - (wanted[i] ?? NaN)) < 1e-9, `${transform}: ${matrixOf(transform).join(' ')}`));
  near('translate(10, 20) scale(2)', [2, 0, 0, 2, 10, 20]);
  // a quarter turn around (50, 50) takes (50, 0) to (100, 50)
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = matrixOf('rotate(90 50 50)');
  near('rotate(90 50 50)', [0, 1, -1, 0, 100, 0]);
  assert.deepEqual([a * 50 + c * 0 + e, b * 50 + d * 0 + f].map(Math.round), [100, 50]);
  const told: object[] = [];
  const view = { setNativeProps: (props: object) => void told.push(props) };
  writeShape({ root: view, setNativeProps: () => assert.fail('the view itself is told'), props: { strokeWidth: 2, style: { fillOpacity: 1 } } }, { fill: 'red', opacity: '150%' });
  assert.deepEqual(told, [{ fill: { type: 0, payload: 'colour red' }, opacity: 1, propList: ['fill', 'fillOpacity', 'strokeWidth'] }]);
});

test('the output holds up against the types of the packages', needsKit, async () => {
  const { files } = await toNative({ 'src.tsx': PEN });
  assert.deepEqual(checkNative(files, { types: true }).findings, []);
});
