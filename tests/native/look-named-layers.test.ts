import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type Screen } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** Backgrounds, masks and places that are put together from pieces: none of the pieces is left out without a word. */

async function draw(source: string, props: Record<string, unknown> = {}): Promise<{ screen: Screen; code: string }> {
  const { files, text, diagnostics } = await toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), [], text('src.tsx'));
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), [], text('src.tsx'));
  return { screen: await render(files, { entry: 'src.tsx', component: 'A', props }), code: text('src.tsx') };
}
const styleOf = (screen: Screen, id: string): Record<string, unknown> => screen.get({ testID: id }).style as Record<string, unknown>;

test('a background made of named pieces has all of them, a drawing with code in its address too', needsKit, async () => {
  const { code } = await draw(`const GRAIN = \`url("data:image/svg+xml,\${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='90' height='90'><rect width='100%' height='100%'/></svg>")}") 0 0 / 90px 90px\`;
const KEY = 'linear-gradient(90deg, #ffffff 0%, transparent 100%)';
const brushed = (deg: number) => \`repeating-linear-gradient(\${deg}deg, #111111 0 1px, #222222 1px 3px)\`;
const KINDS = { plastic: { front: \`\${GRAIN}, \${KEY}\` }, metal: { front: \`\${brushed(90)}, \${KEY}\` }, plain: { front: KEY } };
export const A = ({ kind }: { kind: 'plastic' | 'metal' | 'plain' }) => <div data-testid="box" style={{ width: 90, height: 90, background: KINDS[kind].front }} />;`, { kind: 'plain' });
  assert.match(code, /encodeURIComponent\(/);
  assert.match(code, /size="90px 90px, auto"/);
  assert.match(code, /repeating-linear-gradient\(/);
});

test('a layer that is only known when it runs is drawn with the others', needsKit, async () => {
  const { screen } = await draw(`export const A = ({ tint }: { tint: string }) => <div data-testid="box" style={{ width: 90, height: 90, background: \`\${tint}, linear-gradient(90deg, #ffffff 0%, #000000 100%)\` }} />;`, { tint: 'linear-gradient(0deg, #ff0000 0%, #00ff00 100%)' });
  assert.equal(String(styleOf(screen, 'box')['backgroundImage']).match(/linear-gradient/g)?.length, 2);
});

test('stripes in a mask are cut out together with its other layers', needsKit, async () => {
  const { screen, code } = await draw(`const look = (side: 'left' | 'right', width: number): React.CSSProperties => ({ width, height: 40, background: '#ff0000', maskImage: \`linear-gradient(to \${side}, #000, transparent), repeating-linear-gradient(to bottom, #000 0 2px, rgba(0,0,0,.35) 2px 6px)\`, maskComposite: 'intersect', maskRepeat: 'no-repeat' });
export const A = ({ side, width }: { side: 'left' | 'right'; width: number }) => <div data-testid="box" style={look(side, width)}><b>x</b></div>;`, { side: 'left', width: 80 });
  assert.equal(screen.findAll({ type: 'MaskedView' }).length, 2);
  assert.match(code, /repeating-linear-gradient\(to bottom, #000 0 2px/);
});

test('a share and points together say where a box goes, also from a component and beside a number', needsKit, async () => {
  const { screen } = await draw(`function Bay({ style }: { style: React.CSSProperties }) { return <div data-testid="bay" className="absolute" style={{ color: 'red', ...style }} />; }
export const A = ({ gap, cover }: { gap: number; cover: number }) => <div className="relative h-40 w-40">
  <Bay style={{ left: 4, top: 'calc(75% + 4px)', bottom: 4 }} />
  <div data-testid="page" className="absolute" style={{ top: gap, bottom: gap, left: gap, width: \`calc(100% - \${cover + gap * 0.5}px)\` }} />
</div>;`, { gap: 10, cover: 30 });
  const bay = styleOf(screen, 'bay');
  assert.deepEqual([bay['top'], bay['marginTop'], bay['bottom'], bay['position']], ['75%', 4, 4, 'absolute']);
  const page: { [name: string]: unknown } = styleOf(screen, 'page');
  // 160 - 10 on the left, and as wide as 160 - 35: 25 are left over on the right
  assert.deepEqual([page['left'], page['right'], page['marginRight']], [10, '0%', 25]);
});
