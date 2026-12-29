import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shown } from './shown.js';
import { looked } from './looked.js';
import { needsKit } from '../native.js';

const sides = ({ width, height, aspectRatio }: Record<string, unknown>): unknown[] => [width, height, aspectRatio];

test('a side that a style takes back from a picture follows from the other one', async () => {
  const { code, style, diagnostics } = await looked(`export function App({ w, h }: { w: number; h: number }) {
  return <div>
    <img src="https://img.test/a.jpg" alt="a" width={320} height={200} className="w-full" />
    <img src="https://img.test/b.jpg" alt="b" width="320" height="200" className="h-8 w-auto" />
    <img src="https://img.test/c.jpg" alt="c" width={320} height={200} className="h-40 w-full object-cover" />
    <img src="https://img.test/d.jpg" alt="d" width={1200} height={600} />
    <img src="https://img.test/e.jpg" alt="e" width={24} height={24} />
    <img src="https://img.test/f.jpg" alt="f" width={w} height={h} className="w-full" />
  </div>;
}`);
  assert.deepEqual(diagnostics.map((d) => d.message), []);
  assert.deepEqual(sides(style('image')), ['100%', 'auto', 1.6]);
  assert.deepEqual(sides(style('image2')), ['auto', 32, 1.6]);
  assert.deepEqual(sides(style('image3')), ['100%', 160, undefined]);
  assert.deepEqual(sides(style('image4')), [undefined, 'auto', 2]);
  assert.deepEqual(sides(style('image5')), [undefined, undefined, undefined]);
  assert.match(code, /aspectRatio: w \/ h/);
});

test('without a style that says so, the sizes a picture has as attributes stay', async () => {
  const { style } = await looked(`import './app.css';
export function App() { return <img src="https://img.test/a.jpg" alt="a" width={320} height={200} className="wide" />; }`, { 'app.css': '.wide { width: 100% }' });
  assert.deepEqual(sides(style('app')), ['100%', undefined, undefined]);
});

test('a picture of Next keeps its shape when one side is left open', needsKit, async () => {
  const { screen, said } = await shown({
    'src.tsx': `import Image from 'next/image';
const at = 'https://img.test/a.jpg';
export function App() {
  return <div>
    <Image data-testid="wide" src={at} alt="1" width={320} height={200} className="w-full" />
    <Image data-testid="logo" src={at} alt="2" width={320} height={200} className="h-8 w-auto" />
    <Image data-testid="said" src={at} alt="3" width={320} height={200} style={{ width: '100%', height: 'auto' }} />
    <Image data-testid="own" src={at} alt="4" width={320} height={200} className="h-10 w-20" />
    <Image data-testid="plain" src={at} alt="5" width={320} height={200} />
  </div>;
}`,
  });
  assert.deepEqual(said, []);
  const found = ['1', '2', '3', '4', '5'].map((label) => sides(screen.get({ type: 'Image', name: label }).style as Record<string, unknown>));
  assert.deepEqual(found, [['100%', undefined, 1.6], ['auto', 32, 1.6], ['100%', 'auto', 1.6], [80, 40, undefined], [320, 200, undefined]]);
});

test('a picture of Next that is cut shows the part it is told to, under any name', needsKit, async () => {
  const { screen, said } = await shown({
    'src.tsx': `import Picture from 'next/image';
const at = 'https://img.test/a.jpg';
export function App() {
  return <div className="relative h-40">
    <Picture src={at} alt="top" fill className="object-cover object-top" />
    <Picture src={at} alt="share" fill className="object-cover object-[25%_75%]" />
    <Picture src={at} alt="edge" fill style={{ objectFit: 'cover', objectPosition: 'right 12px bottom 0px' }} />
    <Picture src={at} alt="logo" width={320} height={200} className="h-8 w-auto" />
  </div>;
}`,
  });
  assert.deepEqual(said, []);
  const picture = (label: string) => screen.get({ type: 'Image', name: label });
  assert.deepEqual(['top', 'share', 'edge'].map((label) => picture(label).props.contentPosition), [{ left: '50%', top: 0 }, { left: '25%', top: '75%' }, { right: 12, top: '100%' }]);
  assert.deepEqual(sides(picture('logo').style), ['auto', 32, 1.6]);
});

test('a picture that is cut stands in the middle anyway, so asking for that loses nothing', async () => {
  const lost = async (at: string): Promise<number> => (await looked(`import { place } from 'far-away';
function Box({ className }: { className?: string }) { return <div className={place('p-2', className)}><hr /></div>; }
export function App() { return <Box className="${at}" />; }`)).diagnostics.filter((d) => /object-position/.test(d.message)).length;
  assert.deepEqual([await lost('object-center'), await lost('object-[50%_50%]'), await lost('object-top')], [0, 0, 1]);
});
