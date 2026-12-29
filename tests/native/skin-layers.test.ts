import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';
import { shown } from './shown.js';
import { loadDrawing, skiaPackages } from './skia.js';

/** Backgrounds that no style of a phone draws: what the compiler hands to the painter, and what the painter draws, in pixels. */

interface Room {
  width: number;
  height: number;
  border: number[];
  padding: number[];
  corners: number[][];
  isUnder?: boolean;
}

/** Draws a background on the CPU and tells the colour at a place. */
async function drawn(backdrop: Record<string, string>, given: Partial<Room> = {}, pictures?: ReadonlyMap<string, unknown>) {
  const { drawBackdrop } = await loadDrawing<{ drawBackdrop(canvas: unknown, backdrop: object, room: Room, pictures?: ReadonlyMap<string, unknown>): void }>('skin-gradients.ts');
  const { Skia } = (await skiaPackages())['@shopify/react-native-skia'] as { Skia: { Surface: { MakeOffscreen(w: number, h: number): { getCanvas(): unknown; makeImageSnapshot(): { readPixels(): Uint8Array } } } } };
  const room: Room = { width: 40, height: 40, border: [0, 0, 0, 0], padding: [0, 0, 0, 0], corners: [[0, 0], [0, 0], [0, 0], [0, 0]], ...given };
  const surface = Skia.Surface.MakeOffscreen(room.width, room.height);
  drawBackdrop(surface.getCanvas(), backdrop, room, pictures);
  const pixels = surface.makeImageSnapshot().readPixels();
  return (x: number, y: number): number[] => [...pixels.slice((y * room.width + x) * 4, (y * room.width + x) * 4 + 4)];
}

const near = (a: readonly number[], b: readonly number[], by = 6): void => assert.ok(a.length === b.length && a.every((one, i) => Math.abs(one - (b[i] ?? 0)) <= by), `${a.join()} is not ${b.join()}`);
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const NOTHING = [0, 0, 0, 0];

test('a conic gradient begins at the top and goes round with the clock, from the angle it names', needsKit, async () => {
  const quarters = 'conic-gradient(red 25%, blue 0 50%, lime 0 75%, black 0)';
  const at = await drawn({ image: quarters });
  near(at(30, 10), RED);
  near(at(30, 30), BLUE);
  near(at(10, 30), [0, 255, 0, 255]);
  near(at(10, 10), [0, 0, 0, 255]);
  const turned = await drawn({ image: quarters.replace('(red', '(from 90deg, red') });
  near(turned(30, 30), RED);
  near(turned(10, 10), [0, 255, 0, 255]);
});

test('a checkerboard: a repeating conic gradient in squares of its own size', needsKit, async () => {
  const at = await drawn({ image: 'repeating-conic-gradient(red 0% 25%, blue 0% 50%)', size: '20px 20px' });
  for (const [x, y] of [[0, 0], [20, 0], [0, 20], [20, 20]] as const) {
    near(at(x + 15, y + 5), RED);
    near(at(x + 5, y + 5), BLUE);
    near(at(x + 5, y + 15), RED);
    near(at(x + 15, y + 15), BLUE);
  }
});

test('stripes: a repeating linear gradient with places in points', needsKit, async () => {
  const at = await drawn({ image: 'repeating-linear-gradient(90deg, red 0 5px, blue 5px 10px)' });
  for (const x of [2, 12, 22, 32]) near(at(x, 20), RED);
  for (const x of [7, 17, 27, 37]) near(at(x, 20), BLUE);
});

test('the border of two gradients: the first is cut inside the border, the second shows only there', needsKit, async () => {
  const backdrop = { image: 'linear-gradient(red, red), conic-gradient(blue, blue)', origin: 'padding-box, border-box', clip: 'padding-box, border-box' };
  const at = await drawn(backdrop, { border: [4, 4, 4, 4], isUnder: true });
  near(at(20, 20), RED);
  near(at(20, 1), BLUE);
  near(at(38, 20), BLUE);
  const covered = await drawn(backdrop, { border: [4, 4, 4, 4], isUnder: false });
  near(covered(20, 1), NOTHING);
});

test('a layer that lies once in a corner, and round corners', needsKit, async () => {
  const at = await drawn({ image: 'linear-gradient(red, red)', size: '10px 10px', position: 'right 5px bottom 5px', repeat: 'no-repeat' });
  near(at(29, 29), RED);
  near(at(20, 20), NOTHING);
  near(at(37, 37), NOTHING);
  const round = await drawn({ image: 'repeating-linear-gradient(red, red 10px)' }, { corners: [[20, 20], [20, 20], [20, 20], [20, 20]] });
  near(round(1, 1), NOTHING);
  near(round(20, 20), RED);
});

test('a colour that fades to nothing keeps its tone, as in CSS', needsKit, async () => {
  const at = await drawn({ image: 'repeating-linear-gradient(90deg, red, transparent 40px)' });
  const [r = 0, g = 0, b = 0, a = 0] = at(20, 20);
  assert.ok(a > 110 && a < 145 && r >= a - 6 && g < 6 && b < 6, [r, g, b, a].join());
});

/** A picture as a `data:` address, its left half red and its right half blue, and the picture as the painter gets it. */
async function halves(width: number, height: number): Promise<{ address: string; pictures: Map<string, unknown> }> {
  const { Skia } = (await skiaPackages())['@shopify/react-native-skia'] as { Skia: any };
  const surface = Skia.Surface.MakeOffscreen(width, height);
  const paint = Skia.Paint();
  for (const [i, colour] of ['red', 'blue'].entries()) {
    paint.setColor(Skia.Color(colour));
    surface.getCanvas().drawRect(Skia.XYWHRect((i * width) / 2, 0, width / 2, height), paint);
  }
  const address = `data:image/png;base64,${surface.makeImageSnapshot().encodeToBase64()}`;
  const { drawingAt } = await loadDrawing<{ drawingAt(address: string): Promise<unknown> }>('picture-data.ts');
  const drawing = await drawingAt(address);
  assert.ok(drawing, 'the picture is read');
  return { address, pictures: new Map([[address, drawing]]) };
}

test('a picture that covers its box keeps its shape, and lies where it is told to', needsKit, async () => {
  // 40 by 20 in a box of 40 by 40: twice as large, so that half of its width is outside
  const { address, pictures } = await halves(40, 20);
  const image = `url("${address}")`;
  const middle = await drawn({ image, size: 'cover', position: 'center' }, {}, pictures);
  near(middle(5, 5), RED);
  near(middle(35, 35), BLUE);
  const left = await drawn({ image, size: 'cover', position: 'left' }, {}, pictures);
  near(left(5, 20), RED);
  near(left(35, 20), RED);
});

test('a picture that is held whole leaves the rest of its box free, and one in its own size repeats', needsKit, async () => {
  const { address, pictures } = await halves(20, 10);
  const image = `url(${address})`;
  const whole = await drawn({ image, size: 'contain', position: 'center', repeat: 'no-repeat' }, {}, pictures);
  near(whole(20, 5), NOTHING);
  near(whole(5, 20), RED);
  near(whole(35, 20), BLUE);
  const own = await drawn({ image }, {}, pictures);
  for (const [x, y] of [[4, 4], [24, 4], [4, 34], [24, 34]] as const) near(own(x, y), RED);
  for (const [x, y] of [[14, 4], [34, 34]] as const) near(own(x, y), BLUE);
  // one length is the width, and the height goes with it
  const wide = await drawn({ image, size: '40px', repeat: 'no-repeat' }, {}, pictures);
  near(wide(10, 15), RED);
  near(wide(10, 25), NOTHING);
});

test('a gradient lies over the picture under it, also before that has come', needsKit, async () => {
  const { address, pictures } = await halves(40, 40);
  const backdrop = { image: `linear-gradient(90deg, lime 25%, transparent 0), url("${address}")` };
  const at = await drawn(backdrop, {}, pictures);
  near(at(4, 20), [0, 255, 0, 255]);
  near(at(15, 20), RED);
  near(at(30, 20), BLUE);
  const early = await drawn(backdrop, {}, new Map());
  near(early(4, 20), [0, 255, 0, 255]);
  near(early(30, 20), NOTHING);
});

test('the address of a picture may have commas, brackets and quotes in it', needsKit, async () => {
  const { addressesIn } = await loadDrawing<{ addressesIn(image: string): string[] }>('skin-gradients.ts');
  assert.deepEqual(addressesIn('linear-gradient(red, blue), url("https://x.test/a,b(1).png"), url(https://x.test/c.png)'), ['https://x.test/a,b(1).png', 'https://x.test/c.png']);
  const svg = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'><path d="M0 0,4 4)"/></svg>`;
  assert.deepEqual(addressesIn(`url(${JSON.stringify(svg)}), none`), [svg]);
  assert.deepEqual(addressesIn(`url("it's here.png")`), ["it's here.png"]);
  assert.deepEqual(addressesIn('url("")'), []);
});

test('an SVG tells its size, or only its shape', needsKit, async () => {
  const { sizeOfSvg } = await loadDrawing<{ sizeOfSvg(text: string): object }>('picture-data.ts');
  assert.deepEqual(sizeOfSvg('<svg xmlns="a" width="24" height="12px">'), { width: 24, height: 12, ratio: 2 });
  assert.deepEqual(sizeOfSvg("<svg viewBox='0 0 30 10'><rect width='5'/></svg>"), { width: null, height: null, ratio: 3 });
  assert.deepEqual(sizeOfSvg('<svg viewBox="0,0,30,10" height="20">'), { width: 60, height: 20, ratio: 3 });
  assert.deepEqual(sizeOfSvg('<svg width="100%" height="100%">'), { width: null, height: null, ratio: null });
});

/** The code for a phone, with nothing lost and nothing that does not type check. */
async function code(source: string): Promise<string> {
  const { files, text, diagnostics } = await toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  // on one line, however long the formatter leaves it
  return text('src.tsx').replace(/\s+/g, ' ');
}

test('the gradients of a border and what is inside it go to the painter together', needsKit, async () => {
  const out = await code(`export function A() { return <div style={{ width: 80, height: 80, border: '2px solid transparent', background: 'linear-gradient(#111, #222) padding-box, conic-gradient(from 45deg, #f00, #00f, #f00) border-box' }}><b>x</b></div>; }`);
  assert.match(out, /<Skin of=\{View\} whole under=\{ ?<Layers image="linear-gradient\([^"]*\), conic-gradient\([^"]*\)" origin="padding-box, border-box" clip="padding-box, border-box" \/> ?\}/);
  assert.doesNotMatch(out, /backgroundImage: ['"]linear/);
});

test('straight gradients in boxes of their own need the painter too, and those all over the element do not', needsKit, async () => {
  const boxed = await code(`export function A() { return <div style={{ width: 80, height: 80, border: '2px solid transparent', background: 'linear-gradient(#111, #222) padding-box, linear-gradient(#f00, #00f) border-box' }}><b>x</b></div>; }`);
  assert.match(boxed, /<Layers image="linear-gradient/);
  const plain = await code(`export function A() { return <div style={{ width: 80, height: 80, background: 'linear-gradient(#111, #222), linear-gradient(#f00, #00f)' }}><b>x</b></div>; }`);
  assert.doesNotMatch(plain, /Layers|Skin/);
});

test('a conic gradient with colours and angles that are known when the app runs', needsKit, async () => {
  const out = await code(`export function A({ tone, turn }: { tone: string; turn: number }) {
  const soft = turn / 2;
  return <div style={{ width: 80, height: 80, backgroundImage: \`conic-gradient(from \${turn}deg, \${tone}, #000 \${soft}%, \${tone})\` }}><b>x</b></div>;
}`);
  assert.match(out, /<Layers image=\{`conic-gradient\(from \$\{(?:props\.)?turn\}deg, ?\$\{(?:props\.)?tone\}, ?#000(?:000)? \$\{soft\}%, ?\$\{(?:props\.)?tone\}\)`\} \/>/);
});

test('a checkerboard behind a colour that can be seen through', needsKit, async () => {
  const out = await code(`export function A() { return <div style={{ width: 80, height: 20, backgroundImage: 'repeating-conic-gradient(#ccc 0% 25%, #fff 0% 50%)', backgroundSize: '8px 8px' }} />; }`);
  assert.match(out, /<Layers image="repeating-conic-gradient\([^"]*\)" size="8px(?: 8px)?" \/>/);
});

test('a picture behind a box, with the words of the shorthand and an address that is known when the app runs', needsKit, async () => {
  const cover = await code(`export function A({ on, cover }: { on: boolean; cover: string }) {
  return <div style={{ width: 80, height: 80, background: on ? \`center / cover no-repeat url(\${JSON.stringify(cover)})\` : 'red' }}><b>x</b></div>;
}`);
  assert.match(cover, /on \? ?\(? ?<Layers image=\{`url\(\$\{JSON\.stringify\(cover\)\}\)`\} size="cover" position="center" repeat="no-repeat" \/> ?\)? ?: null/);
  const plain = await code(`export function A({ cover }: { cover: string }) { return <div style={{ width: 80, height: 80, backgroundImage: \`url(\${cover})\`, backgroundSize: 'cover' }} />; }`);
  assert.match(plain, /<Layers image=\{`url\("\$\{cover\}"\)`\} size="cover" \/>/);
  const gradient = await code(`export function A() { return <div style={{ width: 80, height: 80, background: 'center / cover no-repeat linear-gradient(red, blue)' }} />; }`);
  assert.match(gradient, /backgroundImage: ['"]linear-gradient\(/);
});

test('a picture that is a file of the website is told', needsKit, async () => {
  const told = async (source: string): Promise<string[]> => (await toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false })).diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message);
  const [fixed = ''] = await told(`export function A() { return <div style={{ width: 80, height: 80, backgroundImage: 'url(/art/a.png)' }} />; }`);
  assert.match(fixed, /"\/art\/a\.png" is a file of the website/);
  const [listed = ''] = await told(`const ART = [{ id: 'a', image: '/art/a.png' }];
export function A() { return <div>{ART.map((one) => <div key={one.id} style={{ height: 20, backgroundImage: \`url("\${one.image}")\` }} />)}</div>; }`);
  assert.match(listed, /"\/art\/a\.png" is a file of the website/);
});

test('a gradient as wide as the box less some points is painted, for no style of a phone says such a size', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'src.tsx': `export function A() { return <div style={{ width: 80, height: 20, background: 'linear-gradient(red, red) 6px 100% / calc(100% - 12px) 1px no-repeat' }} />; }` }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message), []);
  assert.match(files.map((file) => file.contents).join('\n'), /<Layers [^>]*size="calc\(100% - 12px\) 1px"/);
  const at = await drawn({ image: 'linear-gradient(red, red)', size: 'calc(100% - 12px) 1px', position: '6px 100%', repeat: 'no-repeat' });
  near(at(20, 39), RED);
  near(at(3, 39), NOTHING);
  near(at(36, 39), NOTHING);
  near(at(20, 37), NOTHING);
});

test('the background of something that scrolls lies behind it, and stays while it goes', needsKit, async () => {
  const { screen, said, code } = await shown(
    {
      'src.tsx': `import './tabs.css';
export function App({ more }: { more?: boolean }) { return <div data-testid="tabs" className="tabs" data-more={more ? '' : undefined}><b>One</b><b>Two</b></div>; }`,
      'tabs.css': `.tabs { display: flex; gap: 12px; margin: 0 8px; padding: 4px; overflow-x: auto; background: linear-gradient(red, red) 6px 100% / calc(100% - 12px) 1px no-repeat white; }
.tabs[data-more] { mask-image: linear-gradient(to left, transparent, #000 48px); }`,
    },
    { component: 'App' },
  );
  assert.deepEqual(said, []);
  assert.match(code, /<Faded mask=[^>]*><Backed scroll=\{ScrollView\} behind=\{<Layers/);
  const scroll = screen.get({ testID: 'tabs' });
  // its place is that of the box around it, and the colour is under the line
  assert.equal(scroll.style['marginHorizontal'], undefined);
  assert.equal(scroll.style['backgroundColor'], undefined);
});

test('layers that mix with each other and with the colour under them, and not with what is behind the element', needsKit, async () => {
  const flat = (colour: string): string => `linear-gradient(${colour}, ${colour})`;
  near((await drawn({ image: flat('rgb(128 128 128)'), blend: 'multiply', color: '#ff0000' }))(20, 20), [128, 0, 0, 255]);
  // the first mixes with the second, which lies plain on the colour
  near((await drawn({ image: `${flat('rgb(0 255 0)')}, ${flat('rgb(200 100 0)')}`, blend: 'screen, normal', color: '#0000ff' }))(20, 20), [200, 255, 0, 255]);
  near((await drawn({ image: `${flat('rgb(0 0 0)')}, ${flat('rgb(120 40 0)')}`, blend: 'color-dodge' }))(20, 20), [120, 40, 0, 255]);
  // with nothing under it a layer is as it is, cut in the round corners
  const round = await drawn({ image: flat('rgb(9 99 199)'), blend: 'multiply' }, { corners: [[20, 20], [20, 20], [20, 20], [20, 20]] });
  near(round(20, 20), [9, 99, 199, 255]);
  near(round(1, 1), NOTHING);
  const page = await shown("export function App() { return <div data-testid=\"a\" style={{ width: 40, height: 40, backgroundColor: '#ff0000', backgroundImage: 'linear-gradient(#000, #fff), linear-gradient(90deg, #00f, #0f0)', backgroundBlendMode: 'color-dodge, normal' }} />; }");
  assert.deepEqual(page.said, []);
  assert.match(page.code, /blend=['"]color-dodge, normal['"]\s+color=['"]#ff0000['"]/);
  assert.doesNotMatch(page.code, /backgroundColor/);
  await page.screen.unmount();
});

test('a layer of a background that is only its colour has no picture, and the others are drawn', needsKit, async () => {
  const out = await code(`export function A() { return <div style={{ width: 80, height: 80, background: 'conic-gradient(red, blue), #0c0c0e' }}><b>x</b></div>; }`);
  assert.match(out, /<Layers image="conic-gradient\([^"]*\), none" \/>/);
  assert.match(out, /backgroundColor: ['"]#0c0c0e/);
  near((await drawn({ image: 'linear-gradient(red, red), none', size: '20px 40px, auto', repeat: 'no-repeat' }))(10, 10), RED);
  near((await drawn({ image: 'linear-gradient(red, red), none', size: '20px 40px, auto', repeat: 'no-repeat' }))(30, 10), NOTHING);
});

test('what stands before and after an element is painted as the element is: a round gradient under it, a glow, a mask around both', needsKit, async () => {
  const { said, code: out, screen } = await shown({
    'src.tsx': `import './a.css';\nexport function App({ lit }: { lit?: boolean }) { return <div className="disc" data-lit={lit ? '' : undefined}><b>disc</b></div>; }`,
    'a.css': `.disc { position: relative; width: 90px; height: 90px; }
.disc::before { content: ''; position: absolute; inset: -8px; background: linear-gradient(90deg, red, blue); filter: blur(12px); }
.disc::after { content: ''; position: absolute; inset: 30%; border-radius: 50%; }
.disc[data-lit]::after { background: conic-gradient(from 20deg, #fff, #999 50%, #fff); mask: radial-gradient(circle closest-side, transparent 73%, #000 74%); }`,
  }, { component: 'App', props: { lit: true } });
  assert.deepEqual(said, []);
  assert.match(out, /<Glow of=\{View\} blur=\{12\} gradient=\{/);
  assert.match(out, /<Skin of=\{View\} under=\{[^}]*<Sweep from=\{20\}/);
  assert.match(out, /<Faded mask=[^]*<Skin of=\{View\}/);
  assert.match(screen.text(), /disc/);
});

test('words are cut out of a picture, and out of gradients that repeat', needsKit, async () => {
  const { said, code: out, screen } = await shown(`export function App({ metal }: { metal: string }) {
  const cut = { WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' };
  return <div>
    <h1 style={{ ...cut, backgroundImage: 'url(https://a.co/noise.png), linear-gradient(90deg, rgba(255, 0, 0, 0.5), #aa7722)', backgroundSize: '64px 64px, 220% 100%' }}>leaf</h1>
    <h2 style={{ ...cut, backgroundImage: \`repeating-linear-gradient(45deg, \${metal} 0 4px, #000 4px 8px)\` }}>stripes</h2>
  </div>;
}`, { props: { metal: 'gold' } });
  assert.deepEqual(said, []);
  assert.match(out, /cutOf=\{\s*<Layers image=\{?'url\("https:\/\/a\.co\/noise\.png"\), linear-gradient\([^']*'\}? size=['"]64px 64px, 220% 100%['"] \/>\s*\}/);
  assert.match(out, /cutOf=\{\s*<Layers image=\{`repeating-linear-gradient/);
  assert.match(screen.text(), /leaf[^]*stripes/);
});
