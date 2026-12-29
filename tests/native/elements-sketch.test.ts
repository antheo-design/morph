import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSvg } from '../../src/native-check/render/stand-ins/skia-svg.js';
import { needsKit } from '../native.js';
import { converted } from './converted.js';
import { shown } from './shown.js';

test('a drawing with noise is handed to Skia as the text it is on the web', needsKit, async () => {
  const { screen, code, said } = await shown(`
import { useId } from 'react';
export function App({ grain = 0.7, soft = true }: { grain?: number; soft?: boolean }) {
  const id = useId();
  return (
    <svg data-testid="noise" viewBox="0 0 90 60" width={90} style={{ position: 'absolute', opacity: 0.5 }} aria-label="Grain">
      <filter id={id}>
        <feTurbulence type="fractalNoise" baseFrequency={grain} numOctaves={3} stitchTiles="stitch" />
        {soft && <feGaussianBlur stdDeviation="1" />}
      </filter>
      <rect width="100%" height="100%" fillOpacity={0.5} filter={\`url(#\${id})\`} />
    </svg>
  );
}`, { layout: () => ({ x: 0, y: 0, width: 90, height: 60 }) });
  assert.deepEqual(said, []);
  assert.doesNotMatch(code, /react-native-svg/);
  assert.match(code, /<feTurbulence type="fractalNoise" baseFrequency="\$\{grain\}" numOctaves="3" stitchTiles="stitch"\/>\$\{soft \? '<feGaussianBlur stdDeviation="1"\/>' : ''\}<\/filter><rect width="100%" height="100%" fill-opacity="0.5" filter="url\(#\$\{id\}\)"\/><\/svg>/);
  const drawn = (): string => String((JSON.parse(JSON.stringify(screen.findAll({ type: 'ImageSVG' })[0]?.props ?? {})) as { svg?: { SVG?: string } }).svg?.SVG);
  assert.match(drawn(), /baseFrequency="0.7".*<feGaussianBlur stdDeviation="1"\/><\/filter>/);
  await screen.update({ grain: 0.2, soft: false });
  assert.match(drawn(), /baseFrequency="0.2".*stitchTiles="stitch"\/><\/filter>/);
  const box = screen.find({ testID: 'noise' });
  assert.deepEqual([box?.style['position'], box?.style['opacity'], box?.style['width'], box?.type], ['absolute', 0.5, 90, 'View']);
  assert.match(code, /accessibilityLabel=.Grain./);
  await screen.unmount();
});

test('the simulated phone reads an SVG as Skia does', () => {
  assert.deepEqual(readSvg('<svg xmlns="a"><g><rect width="1"/></g></svg>'), { strange: [] });
  assert.deepEqual(readSvg('<svg><filter id="a"><feTile/></filter></svg>'), { strange: ['feTile'] });
  for (const broken of ['', 'words', '<rect/>', '<svg><g></svg>', '<svg><rect width=1/></svg>', '<svg><rect x="1" x="2"/></svg>', '<svg/><svg/>', '<svg>a & b</svg>']) assert.equal(readSvg(broken), null, broken);
});

test('a drawing that is pressed, styled from outside or has words in it stays one of react-native-svg, and its loss is said', async () => {
  const noise = '<filter id="n"><feTurbulence baseFrequency="0.7" /></filter>';
  const c = async (inside: string, more = ''): Promise<string[]> => (await converted(`export function A({ go, ink }: { go: () => void; ink?: string }) { return <svg viewBox="0 0 9 9"${more}>${noise}${inside}</svg>; }`)).said('native-svg');
  assert.deepEqual(await c('<rect width="9" height="9" filter="url(#n)" />'), []);
  for (const inside of ['<rect width="9" height="9" onClick={go} />', '<text x="1">a</text>', '<rect width="9" height="9" fill="currentColor" />', '<rect width="9" height="9" fill={ink} />', '<path className="line" d="M0 0h9" />']) assert.deepEqual(await c(inside), ['warning 1'], inside);
  // nothing is drawn here: a box elsewhere asks for the filter
  assert.deepEqual(await c(''), ['warning 1']);
});
