import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { needsKit } from '../native.js';
import { loadNativeHelper } from '../native-helpers.js';
import { looked } from './looked.js';
import { shown } from './shown.js';
import { phone, rendered } from './rendered.js';

/* A mask, and words that are cut out of a gradient: a style of a phone has neither, a masked view around the element does both. */

const RED_TO_BLUE = 'bg-[linear-gradient(90deg,#ff0000,#0000ff)] bg-clip-text text-transparent';

test('clear words over a gradient are cut out of it', async () => {
  const c = await looked(`export function Title() { return <h1 className="${RED_TO_BLUE}">Fast</h1>; }`);
  assert.equal(c.attributes('GradientText').gradient, "'linear-gradient(90deg, #ff0000, #0000ff)'");
  // the style keeps a colour of the gradient, for words that end up inside another Text
  assert.equal(c.style('title').color, '#ff0000');
  assert.match(c.code, /<GradientText [^>]*>\s*<(?:Scoped)?Text/);
  assert.deepEqual(c.said('native-still'), []);
});

test('words in a colour of their own are not cut, and a gradient that is only there at times is only cut at times', async () => {
  const solid = await looked('export function Title() { return <h1 className="bg-[linear-gradient(90deg,#ff0000,#0000ff)] bg-clip-text text-white">Fast</h1>; }');
  assert.doesNotMatch(solid.code, /GradientText/);
  const { code } = await looked(`export function Title({ on }: { on: boolean }) { return <h1 className={on ? '${RED_TO_BLUE}' : 'text-black'}>Fast</h1>; }`);
  assert.match(code, /<GradientText gradient=\{on \? ["']linear-gradient\(90deg, #ff0000, #0000ff\)["'] : undefined\}>/);
});

test('the size and the place of the gradient go with it', async () => {
  const c = await looked("export function Title() { return <h1 style={{ backgroundImage: 'linear-gradient(90deg, #f00, #00f)', backgroundSize: '200% 100%', backgroundPosition: '50% 0%', WebkitBackgroundClip: 'text', color: 'transparent' }}>Fast</h1>; }");
  const { size, position } = c.attributes('GradientText');
  assert.deepEqual([size, position], ["'200% 100%'", "'50% 0px'"]);
});

test('words in the middle of a sentence cannot be cut: they keep one colour, and it is said', async () => {
  for (const around of ['p', 'div']) {
    const c = await looked(`export function Line() { return <${around}>Ship <span className="${RED_TO_BLUE}">fast</span> now</${around}>; }`);
    assert.doesNotMatch(c.code, /GradientText/);
    assert.equal(c.said('native-still').length, 1);
  }
});

test('a side that is named by a prop is each of the sides it can be, and the rest of the style stays readable', async () => {
  const c = await looked(`export function Edge({ side }: { side: 'left' | 'right' }) { return <div className="absolute" style={{ [side]: -60, width: 66, maskImage: 'linear-gradient(#000, transparent)' }}><p>x</p></div>; }`);
  assert.match(c.code, /side === 'left' \? styles\.\w+ : styles\.\w+/);
  assert.match(c.code, /<Faded/);
  const open = await looked(`export function Edge({ side }: { side: string }) { return <div className="absolute" style={{ [side]: -60 }}><p>x</p></div>; }`);
  assert.match(open.code, /\[side\]: -60/, 'one that can be anything is asked when it runs');
});

test('an element fades out along its mask, on itself and where it scrolls', async () => {
  const c = await looked(`export function List() { return <div className="h-40 overflow-y-auto" style={{ maskImage: 'linear-gradient(to bottom, transparent, #000 24px, #000 80%, transparent)' }}><p>x</p></div>; }`);
  assert.equal(c.attributes('Faded').mask, "'linear-gradient(to bottom, transparent, #000000 24px, #000000 80%, transparent)'", 'a phone puts points and shares in one order itself');
  const d = await looked(`export function List() { return <div className="h-40 overflow-y-auto" style={{ maskImage: 'linear-gradient(to bottom, #000 80%, transparent)', WebkitMaskImage: 'linear-gradient(to bottom, #000 80%, transparent)' }}><p>x</p></div>; }`);
  assert.equal(d.attributes('Faded').mask, "'linear-gradient(to bottom, #000000 80%, transparent)'");
  assert.match(d.code, /<Faded [^>]*>\s*<ScrollView/);
  assert.deepEqual(d.said('native-still'), []);
});

test('of masks that hold together, the ones that cover everything are left out', async () => {
  const one = await looked("export function Row() { return <div style={{ maskImage: 'linear-gradient(#fff, #fff), linear-gradient(90deg, transparent, #000)', maskComposite: 'intersect' }}><p>x</p></div>; }");
  assert.equal(one.attributes('Faded').mask, "'linear-gradient(90deg, transparent, #000000)'");
  assert.deepEqual(one.diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('a mask that a gradient alone does not make is not drawn, and it is said', async () => {
  const masks = [
    "maskImage: 'url(#edge)'",
    "maskImage: 'linear-gradient(#000, #000), linear-gradient(#000, #000)', maskComposite: 'exclude'",
  ];
  for (const mask of masks) {
    const c = await looked(`export function Row({ on }: { on: boolean }) { return <div style={{ ${mask} }}><p>x</p></div>; }`);
    assert.doesNotMatch(c.code, /<Faded/, mask);
    assert.equal(c.said('native-still').length, 1, mask);
  }
});

test('masks that hold together are one inside the other, also when they are put together as the app runs', async () => {
  const still = await looked("export function Row() { return <div style={{ maskImage: 'linear-gradient(#000, transparent), linear-gradient(90deg, #000, transparent)', maskComposite: 'intersect' }}><p>x</p></div>; }");
  assert.deepEqual(still.attributes('Faded'), { mask: "'linear-gradient(#000000, transparent), linear-gradient(90deg, #000000, transparent)'", all: 'true' });
  // as a picture's soft edge is written: by a function, which gives nothing for no edge
  const soft = await looked("import type { CSSProperties } from 'react';\nfunction soft(n: number): CSSProperties { if (!n) return {}; const mask = `linear-gradient(to right, transparent, #000 ${n}%), linear-gradient(transparent, #000 ${n}%)`; return { maskImage: mask, WebkitMaskImage: mask, maskComposite: 'intersect', WebkitMaskComposite: 'source-in' }; }\nexport function Pic({ edge }: { edge: number }) { return <img src=\"https://a.co/a.png\" alt=\"\" style={{ width: 90, height: 90, ...soft(edge) }} />; }");
  const { mask, all } = soft.attributes('Faded');
  assert.equal(mask, 'edge?`linear-gradient(to right, transparent, #000 ${edge}%), linear-gradient(transparent, #000 ${edge}%)`:undefined');
  assert.equal(all, '!!edge');
  assert.deepEqual([...still.diagnostics, ...soft.diagnostics].filter((d) => d.severity !== 'info'), []);

  const { Faded, View } = await helper();
  const h = React.createElement;
  const cover = (gradient: string): string => `<Cut><View look={"position":"absolute","inset":0,"backgroundImage":"${gradient}"}></View></Cut>`;
  assert.equal(
    rendered(h(Faded, { mask: 'linear-gradient(rgba(0, 0, 0, 1), transparent), linear-gradient(90deg, #000, transparent)', all: true }, h(View, null, 'x'))),
    `<View native="mask">${cover('linear-gradient(rgba(0, 0, 0, 1), transparent)')}<View native="mask" look={"flexGrow":1,"flexShrink":1}>${cover('linear-gradient(90deg, #000, transparent)')}<View look={"flexGrow":1,"flexShrink":1}>x</View></View></View>`,
  );
});

test('a mask that is put together when the app runs is read then', async () => {
  const { code, diagnostics } = await looked("export function Bar({ end }: { end: number }) { return <div style={{ maskImage: `linear-gradient(90deg, #000 ${end}%, transparent)` }}><p>x</p></div>; }");
  assert.match(code, /<Faded mask=\{`linear-gradient\(90deg, #000 \$\{end\}%, transparent\)`\}/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});

type Element = React.ReactElement<Record<string, unknown>>;

type Drawn = React.ComponentType<Record<string, unknown>>;

async function helper(): Promise<Record<'GradientText' | 'Faded' | 'MaskLayers' | 'Text' | 'View', Drawn>> {
  const native = phone();
  // as the package draws it: the mask first, over the whole view, then what is drawn through it
  const Mask = ({ maskElement, children, style, ...props }: { maskElement?: React.ReactNode; children?: React.ReactNode }  & Record<string, unknown>): Element => React.createElement(native.View, { ...props, style, native: 'mask' }, React.createElement('Cut', null, maskElement), children);
  const SvgXml = ({ xml, preserveAspectRatio: fit }: { xml: string; preserveAspectRatio?: string }): Element => React.createElement('Drawing', { ...(fit && { fit: `preserveAspectRatio ${fit}` }), dangerouslySetInnerHTML: { __html: xml } });
  // what its values are is the matter of look-running.test.ts
  const processColor = (css: string): number | null => (/^#0{3}(?:0{3})?$/.test(css) ? 0xff000000 : css === 'transparent' ? 0 : null);
  const packages = { 'react-native': { ...native, processColor }, '@react-native-masked-view/masked-view': Mask, 'react-native-svg': { SvgXml } };
  const { GradientText, Faded } = await loadNativeHelper<Record<'GradientText' | 'Faded', Drawn>>('look-mask.tsx', packages);
  const { MaskLayers } = await loadNativeHelper<Record<'MaskLayers', Drawn>>('look-mask-layers.tsx', packages);
  return { GradientText, Faded, MaskLayers, Text: native.Text, View: native.View };
}

test('the mask stands where the element stood, and the element fills it', async () => {
  const { Faded, View } = await helper();
  const h = React.createElement;
  const style = { position: 'absolute', top: 8, width: 200, marginLeft: 4, padding: 12, backgroundColor: 'red', opacity: 0.5, pointerEvents: 'none' };
  assert.equal(
    rendered(h(Faded, { mask: 'linear-gradient(#000, transparent)' }, h(View, { style }, 'x'))),
    '<View native="mask" look={"position":"absolute","top":8,"width":200,"marginLeft":4,"pointerEvents":"none"}><Cut><View look={"position":"absolute","inset":0,"backgroundImage":"linear-gradient(#000, transparent)"}></View></Cut>' +
      '<View look={"padding":12,"backgroundColor":"red","opacity":0.5,"pointerEvents":"none","flexGrow":1,"flexShrink":1}>x</View></View>',
  );
  // without a mask everything shows, and the same view stays around it
  assert.match(rendered(h(Faded, { mask: undefined }, h(View, { style }, 'x'))), /^<View native="mask"[^>]*><Cut><View look=\{"position":"absolute","inset":0,"backgroundColor":"black"\}>/);
  // a width without the padding stays with the padding
  assert.match(rendered(h(Faded, { mask: 'linear-gradient(#000, #000)' }, h(View, { style: { width: 200, padding: 12, boxSizing: 'content-box' } }))), /look=\{"alignSelf":"flex-start"\}>.*look=\{"width":200,"padding":12,"boxSizing":"content-box"\}/);
});

test('gradient words are there twice, once to cut with and hidden from readers, and once clear', async () => {
  const { GradientText, Text } = await helper();
  const h = React.createElement;
  const words = h(Text, { style: { color: 'red', fontSize: 40, marginTop: 8 }, id: 'title' }, 'Fast');
  assert.equal(
    rendered(h(GradientText, { gradient: 'linear-gradient(red, blue)', size: '200% 100%' }, words)),
    '<View native="mask" look={"marginTop":8}><Cut><View aria-hidden="true" look={"flexGrow":1,"flexShrink":1}><Text look={"color":"black","fontSize":40,"flexGrow":1,"flexShrink":1}>Fast</Text></View></Cut>' +
      '<View look={"flexGrow":1,"flexShrink":1,"backgroundImage":"linear-gradient(red, blue)","backgroundSize":"200% 100%"}><Text id="title" look={"color":"transparent","fontSize":40,"flexGrow":1,"flexShrink":1}>Fast</Text></View></View>',
  );
  // no gradient at the moment, and inside another Text, where no view can stand: the words as they are
  const plain = '<Text id="title" look={"color":"red","fontSize":40,"marginTop":8}>Fast</Text>';
  assert.equal(rendered(h(GradientText, { gradient: undefined }, words)), plain);
  assert.equal(rendered(h(Text, null, h(GradientText, { gradient: 'linear-gradient(red, blue)' }, words))), `<Text>${plain}</Text>`);
});

test('words over a gradient from props can be read where nothing cuts them', async () => {
  const title = (style: string): string => `export function Title({ a, b, g }: { a: string; b: string; g: string }) { return <h1 style={{ ${style}, WebkitBackgroundClip: 'text', color: 'transparent', padding: 8 }}>Hi</h1>; }`;
  const stops = await looked(title('backgroundImage: `linear-gradient(90deg, ${a}, ${b})`'));
  assert.doesNotMatch(stops.code, /GradientText/);
  assert.match(stops.code, /color: a\b/);
  assert.doesNotMatch(stops.code, /'transparent'/);
  // a clear stop is no colour to read words in
  const clear = await looked(title('backgroundImage: `linear-gradient(90deg, transparent, ${b})`'));
  assert.match(clear.code, /color: b\b/);
  const whole = await looked(title('backgroundImage: g'));
  assert.match(whole.code, /color: cssFirstColour\(g\)/);
});

test('a picture whose style may change from outside fades out too, and fills the view that has its size', async () => {
  const c = await looked("import type { CSSProperties } from 'react';\nexport function A({ blur, style }: { blur: number; style?: CSSProperties }) { const edge = `linear-gradient(to right, #000 ${blur}%, transparent), linear-gradient(to bottom, #000 ${blur}%, transparent)`; return <img src=\"https://a.b/c.png\" alt=\"\" className=\"h-full w-full\" style={{ maskImage: edge, maskComposite: 'intersect', ...style }} />; }");
  assert.match(c.code, /<Faded[^>]*\bsized\b[^>]*>\s*<Picture/);
  assert.equal(c.attributes('Faded').all, 'true');
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info'), []);
  const { Faded, View } = await helper();
  const h = React.createElement;
  const drawn = rendered(h(Faded, { mask: 'linear-gradient(#000, transparent)', sized: true }, h(View, { style: { width: 90, height: '100%', opacity: 0.5 } }, 'x')));
  assert.match(drawn, /look=\{"width":90,"height":"100%"\}/);
  assert.match(drawn, /look=\{"opacity":0\.5,"flexGrow":1,"flexShrink":1,"width":"100%","height":"100%"\}/);
});

test('tiles, places and outlines of a mask are layers, also when a function picks one as the app runs', async () => {
  const tiles = await looked("export function Dots() { return <div style={{ maskImage: 'radial-gradient(circle, #000 40%, transparent 45%)', maskSize: '7px 7px', maskPosition: 'center' }}><p>x</p></div>; }");
  assert.deepEqual(tiles.attributes('MaskLayers'), { image: "'radial-gradient(circle, #000 40%, transparent 45%)'", size: "'7px 7px'", position: "'center'" });
  const edges = await looked(`import type { CSSProperties } from 'react';
    const of = (image: string, size?: string): CSSProperties => ({ maskImage: image, ...(size ? { maskSize: size } : {}) });
    function edge(kind: string, sides: 'x' | 'all', band: number): CSSProperties {
      if (kind === 'torn') return of(\`url("data:image/svg+xml,\${encodeURIComponent(\`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'><path d='M0,0 L\${band},0 L9,9 Z'/></svg>\`)}")\`);
      if (kind === 'dots') return of('linear-gradient(#000, #000), radial-gradient(circle, #000 42%, transparent 46%)', \`\${band}% \${sides === 'x' ? '100%' : \`\${band}%\`}, 7px 7px\`);
      return {};
    }
    export function Card({ kind, band }: { kind: string; band: number }) { return <div style={{ width: 80, ...edge(kind, 'all', band) }}><p>x</p></div>; }`);
  assert.deepEqual(edges.diagnostics.filter((d) => d.severity !== 'info'), []);
  const { image, size } = edges.attributes('MaskLayers');
  assert.match(image ?? '', /encodeURIComponent/);
  // what the call settles is settled in the output
  assert.doesNotMatch(size ?? '', /=== 'x'/);

  const { MaskLayers, View } = await helper();
  const h = React.createElement;
  const drawn = (props: Record<string, unknown>): string => rendered(h(MaskLayers, props, h(View, { style: { width: 9, opacity: 1 } }, 'x')));
  // a phone repeats no gradient: stripes are one length of them, as a tile
  assert.match(drawn({ image: 'repeating-linear-gradient(to bottom, #000 0 2px, transparent 2px 6px)' }), /"backgroundSize":"100% 6px","backgroundPosition":"0% 0%","backgroundRepeat":"repeat"/);
  assert.match(drawn({ image: 'repeating-linear-gradient(to left, #000 0, transparent 8px)' }), /"backgroundSize":"8px 100%","backgroundPosition":"100% 0%"/);
  assert.match(drawn({ image: 'linear-gradient(#000, #000), radial-gradient(circle, #000 42%, transparent 46%)', size: '50% 50%, 7px 7px', position: 'center, 0 0', repeat: 'no-repeat, repeat' }), /"backgroundSize":"50% 50%","backgroundPosition":"center","backgroundRepeat":"no-repeat"[^]*"backgroundSize":"7px 7px","backgroundPosition":"0 0","backgroundRepeat":"repeat"/);
  assert.match(drawn({ image: `url("data:image/svg+xml,${encodeURIComponent("<svg viewBox='0 0 9 9'><path d='M0,0'/></svg>")}")` }), /<svg viewBox='0 0 9 9'><path d='M0,0'\/><\/svg>/);
  assert.match(drawn({ image: undefined }), /"backgroundColor":"black"/);
  assert.equal(drawn({ image: 'linear-gradient(#000, transparent), linear-gradient(90deg, #000, transparent)', all: true }).match(/native="mask"/g)?.length, 2);
});

test('a mask that goes round a point, or repeats round one, is drawn with Skia', needsKit, async () => {
  const mask = "maskImage: 'conic-gradient(from 70deg, #000, transparent 40deg 140deg, #000), radial-gradient(circle closest-side, transparent 35%, #000 36%)', maskComposite: 'intersect'";
  const { said, code, screen } = await shown(`export function App() { return <div><div style={{ width: 80, height: 80, ${mask} }}><p>round</p></div><div style={{ width: 80, height: 80, maskImage: 'repeating-radial-gradient(circle, #000 0, transparent 4px)' }}><p>rings</p></div></div>; }`);
  assert.deepEqual(said, []);
  assert.match(code, /<MaskLayers image=["']conic-gradient\(from 70deg, [^"']*, radial-gradient\([^"']*["'] all draws=\{Layers\}>/);
  assert.match(code, /<MaskLayers image=["']repeating-radial-gradient\([^"']*["'] draws=\{Layers\}>/);
  assert.match(screen.text(), /round[^]*rings/);
  // the layer that Skia draws has all of the element, and the other stays a style
  const { MaskLayers, View } = await helper();
  const h = React.createElement;
  const Layers = (given: object): React.ReactElement => h(View, { style: given });
  const html = rendered(h(MaskLayers, { image: 'conic-gradient(#000, transparent), linear-gradient(#000, transparent)', size: '8px 8px, auto', draws: Layers }, h(View, null, 'x')));
  assert.match(html, /<View look=\{"image":"conic-gradient\(#000, transparent\)","size":"8px 8px"\}><\/View><\/View><View look=\{"position":"absolute","inset":0,"backgroundImage":"linear-gradient\(#000000, transparent\)"/);
});

test('a mask that hangs on the size of a container stands in what tells that size', needsKit, async () => {
  const { said, code } = await shown({
    'src.tsx': `import './a.css';\nexport function App() { return <div className="box"><section>{[1, 2].map((n) => <div key={n} className="glare"><p>{n}</p></div>)}</section></div>; }`,
    'a.css': '.box { container-type: size; width: 200px; height: 90px; } @container (min-width: 96px) { .glare { mask: linear-gradient(#000, transparent); } }',
  });
  assert.deepEqual(said, []);
  assert.match(code, /<VarScope key=\{n\}>\{\(?vars\)? => <Faded mask=\{holds\(vars/);
});

const RINGS: Record<string, string> = {
  'its own properties': 'mask-image: linear-gradient(#000 0 0), linear-gradient(#000 0 0); mask-clip: content-box, border-box; mask-composite: exclude;',
  'the short forms for two browsers': '-webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0); -webkit-mask-composite: xor; mask-composite: exclude;',
  'all in one': 'mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);',
};

test('the content box cut out of the whole box is an edge and nothing inside it, however it is written', async () => {
  for (const [how, mask] of Object.entries(RINGS)) {
    const c = await looked("import './a.css';\nexport function Box() { return <div className=\"edge\"><hr/></div>; }", { 'a.css': `.edge { padding: 2px; border-radius: 12px; background: linear-gradient(#f00, #00f); ${mask} }` });
    assert.deepEqual(c.attributes('Faded'), { ring: 'true' }, how);
    assert.deepEqual(c.said('native-still'), [], how);
  }
  // both boxes the same: nothing is left, and that is no edge
  const same = await looked("import './a.css';\nexport function Box() { return <div className=\"edge\"><hr/></div>; }", { 'a.css': '.edge { padding: 2px; mask: linear-gradient(#000 0 0) exclude, linear-gradient(#000 0 0); }' });
  assert.equal(same.said('native-still').length, 1);
  // the content alone, which is what is inside the edge
  const inside = await looked("import './a.css';\nexport function Box() { return <div className=\"edge\"><hr/></div>; }", { 'a.css': '.edge { padding: 2px; mask: linear-gradient(#000 0 0) content-box intersect, linear-gradient(#000 0 0); }' });
  assert.doesNotMatch(inside.code, /ring/);
});

test('what stands before or after the words of an element is masked too', async () => {
  const box = '.b { position: relative; border-radius: 10px; } ';
  const over = 'content: ""; position: absolute; inset: 0; background: linear-gradient(#f00, #00f);';
  const of = (css: string, body = '<button className="b">Save</button>') => looked(`import './a.css';\nexport function B() { return ${body}; }`, { 'a.css': box + css });
  for (const [how, mask] of Object.entries(RINGS)) {
    const c = await of(`.b::before { ${over} border-radius: inherit; padding: 1px; ${mask} }`);
    // around the empty box alone: the words of the button are not cut
    assert.match(c.code, /<Text [^>]*>Save<\/Text>\s*<Faded ring>\s*<View style=\{styles\.bBefore\} \/>\s*<\/Faded>/, how);
    assert.equal(c.style('bBefore').padding, 1);
    assert.deepEqual(c.said('native-still'), [], how);
  }
  // the element and the box after it, each with its own
  const both = await of(`.b { mask-image: linear-gradient(90deg, #000, transparent); } .b::after { ${over} mask-image: linear-gradient(#000, transparent); }`, '<div className="b"><hr/></div>');
  assert.deepEqual([...both.code.matchAll(/<Faded mask=["']([^"']*)["']>/g)].map(([, mask]) => mask), ['linear-gradient(90deg, #000000, transparent)', 'linear-gradient(#000000, transparent)']);
  const icon = await of(`.b::after { content: ""; display: block; width: 12px; height: 12px; background: currentColor; mask: url("data:image/svg+xml,%3Csvg/%3E") center / contain no-repeat; }`);
  assert.match(icon.code, /<MaskLayers[^]*size=["']contain["'][^]*<View style=\{styles\.bAfter\} \/>\s*<\/MaskLayers>/);
  // one that no view draws is still said
  const none = await of(`.b::after { ${over} mask-image: url(#edge); }`);
  assert.equal(none.said('native-still').length, 1);
  assert.doesNotMatch(none.code, /Faded|MaskLayers/);
});

test('a drawing that masks has the size and the place the mask says', async () => {
  const { MaskLayers, View } = await helper();
  const drawn = (size?: string, position?: string): string => rendered(React.createElement(MaskLayers, { image: 'url("data:image/svg+xml,%3Csvg/%3E")', size, position }, React.createElement(View, { style: { width: 40 } })));
  assert.doesNotMatch(drawn(), /preserveAspectRatio/);
  assert.match(drawn('contain', 'center'), /xMidYMid meet/);
  assert.match(drawn('cover', '0% 100%'), /xMinYMax slice/);
  const grows = (text: string): number[] => [...text.matchAll(/"flexGrow":(\d+)/g)].map(([, n]) => Number(n)).slice(0, 4);
  const small = drawn('12px 8px', 'right 25%');
  assert.match(small, /"width":12[^]*"height":8/);
  assert.deepEqual(grows(small), [100, 25, 75, 0]);
  assert.match(drawn('12px', 'center'), /"width":12[^]*"height":12/);
});

test('the short form of a mask says all of it', async () => {
  const c = await looked("import './a.css';\nexport function Box() { return <div className=\"m\"><hr/></div>; }", { 'a.css': '.m { width: 40px; mask: radial-gradient(circle, #000 50%, transparent 51%) 0 0 / 8px 8px repeat; }' });
  const { size, image } = c.attributes('MaskLayers');
  assert.equal(size, "'8px 8px'");
  assert.match(image ?? '', /^'radial-gradient\(circle, #000/);
  const plain = await looked("import './a.css';\nexport function Box() { return <div className=\"m\"><hr/></div>; }", { 'a.css': '.m { width: 40px; mask: linear-gradient(#000, transparent); }' });
  assert.deepEqual(Object.keys(plain.attributes('Faded')), ['mask']);
});

test('the edge is as thick as the padding and as round as the corners', async () => {
  const { Faded, View } = await helper();
  const edge = (style: object): string => /<Cut><View look=([^>]*)>/.exec(rendered(React.createElement(Faded, { ring: true }, React.createElement(View, { style }))))?.[1] ?? '';
  assert.deepEqual(JSON.parse(edge({ padding: 2, borderRadius: 12, backgroundColor: 'red' })), { position: 'absolute', inset: 0, borderColor: 'black', borderTopWidth: 2, borderBottomWidth: 2, borderStartWidth: 2, borderEndWidth: 2, borderRadius: 12 });
  assert.deepEqual(JSON.parse(edge({ paddingVertical: 1, paddingHorizontal: 3, paddingTop: 5, borderTopLeftRadius: 4 })), { position: 'absolute', inset: 0, borderColor: 'black', borderTopWidth: 5, borderBottomWidth: 1, borderStartWidth: 3, borderEndWidth: 3, borderTopLeftRadius: 4 });
});
