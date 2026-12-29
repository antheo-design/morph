import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { printColour, colour } from '../../src/targets/native/look/css/colour.js';
import { parseValue } from '../../src/targets/native/look/css/value.js';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { render } from '../../src/native-check/render/index.js';
import { looked } from './looked.js';
import { moving } from './moving.js';
import { shown } from './shown.js';

/*
 * Values that are only put together when the app runs. The helper has to come to what the compiler comes to for the same
 * value written out, so the two are held against each other, and both against numbers worked out from CSS.
 */

const KIT = process.env.MORPH_NATIVE_KIT;
const needsKit = { skip: KIT ? false : 'needs MORPH_NATIVE_KIT' };

interface Css {
  cssColor: (value: unknown) => string | undefined;
  cssShadow: (value: unknown) => string | undefined;
  cssGradient: (value: unknown) => string | undefined;
  cssBackground: (value: unknown) => string | undefined;
  cssFilter: (value: unknown) => string | undefined;
  cssTransform: (value: unknown) => unknown[] | undefined;
  cssLength: (value: unknown) => number | string | undefined;
}

let loaded: Promise<Css> | null = null;

/** The helper with the colours of the real React Native: names and hex are read by its own parser. */
function helper(): Promise<Css> {
  Reflect.set(globalThis, '__DEV__', false);
  const normalize = createRequire(join(KIT ?? '', 'package.json'))('@react-native/normalize-colors') as ((colour: string) => number | null) | { default: (colour: string) => number | null };
  const read = typeof normalize === 'function' ? normalize : normalize.default;
  const processColor = (value: string): number | undefined => {
    const made = read(value);
    // rgba to argb, as React Native does; on Android the number has a sign
    return made === null ? undefined : ((made << 24) | (made >>> 8)) >> 0;
  };
  return (loaded ??= loadNativeHelper<Css>('look-css.ts', { 'react-native': { processColor, Dimensions: { get: () => ({ width: 400, height: 800 }) } } }));
}

test('a colour that is mixed when the app runs is the one the compiler mixes', needsKit, async () => {
  const { cssColor } = await helper();
  const colours = [
    '#123', '#11223380', 'rebeccapurple', 'transparent', 'rgb(10 20 30 / 40%)', 'rgba(10, 20, 30, 0.4)', 'rgb(50% 0% 100%)', 'hsl(210deg 40% 50%)', 'hsl(0.5turn 40% 50% / 0.3)', 'hwb(120 20% 30%)',
    'oklch(63.7% 0.237 25.331)', 'oklch(0.7 0.1 200 / 50%)', 'oklab(60% 0.1 -0.1)', 'color(srgb 1 0.5 0)', 'color-mix(in srgb, red 25%, blue)', 'color-mix(in srgb, #ff0000 40%, transparent)', 'color-mix(in oklab, red, blue 30%)',
    'color-mix(in oklch, red 60%, lime)', 'color-mix(in oklch longer hue, red, lime)', 'color-mix(in hsl, red, blue)', 'color-mix(in srgb, red 20%, blue 20%)', 'color-mix(red, blue)', 'rgb(from red r g b / 0.5)', 'rgb(from #102030 calc(r * 2) g b)', 'oklch(from #3366cc calc(l + 0.1) c h)', 'hsl(from red h s 25%)',
    'color-mix(in oklab, color-mix(in srgb, red, blue) 50%, white)',
    'oklch(from black clamp(0, (0.62 - l) * 1000, 1) 0 0)', 'oklch(from white clamp(0, (0.62 - l) * 1000, 1) 0 0)', 'oklch(from black calc((0.62 - l) * infinity) 0 0)',
    'oklch(from white round(1.21 - l) 0 0)', 'oklch(from #336699 calc(0.17 + 0.83 * clamp(0, (0.66 - l) * 1000, 1)) 0 0)',
  ];
  for (const text of colours) {
    const made = colour(parseValue(text), { current: null });
    assert.ok(made, text);
    assert.equal(cssColor(text), printColour(made), text);
  }
  // by hand: a quarter of 255 is 63.75 and three quarters 191.25
  assert.equal(cssColor('color-mix(in srgb, red 25%, blue)'), '#4000bf');
  // red at 40% over nothing is red that lets 60% through
  assert.equal(cssColor('color-mix(in srgb, red 40%, transparent)'), 'rgba(255, 0, 0, 0.4)');
});

test('what is no colour is left out, and nothing given is nothing', needsKit, async () => {
  const { cssColor, cssShadow, cssFilter } = await helper();
  assert.deepEqual([cssColor('nonsense'), cssColor(undefined), cssColor(''), cssColor('rgb(1 2)'), cssShadow('4px red'), cssShadow('0 0 4px nonsense'), cssFilter('blur(x)')], Array(7).fill(undefined));
});

test('shadows, filters, lengths and transforms are read by the rules of CSS', needsKit, async () => {
  const { cssShadow, cssFilter, cssLength, cssTransform } = await helper();
  assert.equal(cssShadow('0 4px 0.5rem -1px rgb(0 0 0 / 40%), inset 0 0 0 1px color-mix(in srgb, white 50%, transparent)'), '0px 4px 8px -1px rgba(0, 0, 0, 0.4), inset 0px 0px 0px 1px rgba(255, 255, 255, 0.5)');
  assert.equal(cssShadow('0 0 calc(2px * 3) red, 0 0 0 0 blue'), '0px 0px 6px #ff0000');
  assert.equal(cssShadow('0 0 4px transparent'), 'none');
  assert.equal(cssFilter('blur(0.25rem) brightness(120%) saturate(1) drop-shadow(0 1px 2px red)'), 'blur(4px) brightness(1.2) drop-shadow(0px 1px 2px #ff0000)');
  assert.deepEqual([cssLength('12px'), cssLength(12), cssLength('1.5rem'), cssLength('50%'), cssLength('10vw'), cssLength('calc(1rem + 4px)'), cssLength('clamp(10px, 20px, 15px)'), cssLength('calc(100% - 4px)')], [12, 12, 24, '50%', 40, 20, 15, undefined]);
  assert.deepEqual(cssTransform('translateX(calc(1rem * 2)) skewy(10deg)'), [{ translateX: 32 }, { skewY: '10deg' }]);
  assert.deepEqual(cssTransform('translate(-50%, 1rem) rotate(0.25turn) scale(1.2)'), [{ translateX: '-50%' }, { translateY: 16 }, { rotate: '90deg' }, { scale: 1.2 }]);
});

test('a gradient has stops React Native reads: each with a unit, mixed as the space says', needsKit, async () => {
  const { cssGradient, cssBackground } = await helper();
  assert.equal(cssGradient('linear-gradient(180deg, color-mix(in srgb, red 50%, transparent), blue 0.5rem)'), 'linear-gradient(180deg, rgba(255, 0, 0, 0.5), #0000ff 8px)');
  assert.equal(cssGradient('radial-gradient(circle at 50% 0, red 0, blue 100%)'), 'radial-gradient(circle at 50% 0px, #ff0000 0px, #0000ff 100%)');
  // halfway from red to blue in oklab is no plain purple of the same numbers
  const mixed = String(cssGradient('linear-gradient(in oklab, red, blue)'));
  const halfway = colour(parseValue('color-mix(in oklab, red, blue)'), { current: null });
  assert.ok(halfway && mixed.includes(`${printColour(halfway)} 50%`), mixed);
  assert.deepEqual([cssGradient('red'), cssBackground('red'), cssBackground('linear-gradient(red, blue)'), cssBackground('linear-gradient(red, blue) blue')], ['none', '#ff0000', 'transparent', '#0000ff']);
});

test('what is known is settled while converting, and the rest is a template React Native reads by itself where it can', async () => {
  const c = await looked(`export function Box({ blur, alpha, n }: { blur: number; alpha: number; n: number }) {
  return <div style={{ width: 10, boxShadow: \`0 0.25rem \${blur}px rgba(0, 0, 0, \${alpha})\`, backgroundImage: \`linear-gradient(90deg, red \${n}%, oklch(0 0 0) 100%)\` }}><hr/></div>;
}`);
  assert.match(c.code, /boxShadow: `0 4px \$\{blur\}px rgba\(0, 0, 0, \$\{alpha\}\)`/);
  assert.match(c.code, /backgroundImage: `linear-gradient\(90deg, red \$\{n\}%, #000000 100%\)`/);
  assert.ok(!c.code.includes('look-css'), c.code);
  assert.deepEqual(c.said('native-style'), []);
});

test('a colour in a variable, or a mix of one, goes through the helper', async () => {
  const c = await looked(`export function Box({ tint, tone }: { tint: string; tone: string }) {
  return <div style={{ width: 10, border: \`1px solid color-mix(in srgb, \${tint} 40%, transparent)\`, boxShadow: \`0 0 8px \${tint}\`, background: tone, color: 'red' }}><hr/></div>;
}`);
  assert.match(c.code, /borderColor: cssColor\(`color-mix\(in srgb, \$\{tint\} 40%, transparent\)`\)/);
  assert.match(c.code, /boxShadow: cssShadow\(`0 0 8px \$\{tint\}`\)/);
  assert.match(c.code, /import \{[^}]*cssShadow[^}]*\} from '[^']*look-css'/);
  assert.deepEqual(c.said('native-style'), []);
});

test('a project that writes no such colours has none of it', async () => {
  const c = await looked(`export function Box({ tint }: { tint: string }) { return <div style={{ width: 10, backgroundColor: tint }}><hr/></div>; }`);
  assert.match(c.code, /backgroundColor: tint/);
});

test('an angle without its unit is read when the app runs, and one with it is written as it is', async () => {
  const c = await looked(`export function Box({ angle, x, deg }: { angle: string; x: number; deg: number }) {
  return <div style={{ width: 10, transform: \`translateX(\${x}px) rotate(\${angle})\` }}><hr style={{ transform: \`rotate(\${deg}deg)\` }}/></div>;
}`);
  assert.match(c.code, /transform: cssTransform\(`translateX\(\$\{x\}px\) rotate\(\$\{angle\}\)`\)/);
  assert.match(c.code, /transform: \[\{\s*rotate: `\$\{deg\}deg`\s*\}\]/);
});

test('a line of a drawing without a unit is in points, and dashes are all there', async () => {
  const c = await looked(`import './a.css';\nexport function Mark({ gap }: { gap: number }) { return <svg><path className="a" d="M0 0"/><circle className="b" r={2}/><rect style={{ strokeDasharray: \`\${gap} 3\` }}/></svg>; }`, { 'a.css': '.a { stroke-width: 1.5; stroke-dasharray: 4 2; stroke-dashoffset: 3 } .b { stroke-width: 2px; stroke-dasharray: 5px 1px }' });
  assert.equal(c.attributes('Path').strokeWidth, '1.5');
  assert.equal(c.attributes('Path').strokeDasharray, "'4 2'");
  assert.equal(c.attributes('Path').strokeDashoffset, '3');
  assert.deepEqual([c.attributes('Circle').strokeWidth, c.attributes('Circle').strokeDasharray], ['2', "'5 1'"]);
  assert.equal(c.attributes('Rect').strokeDasharray, '`${gap} 3`');
  assert.deepEqual(c.said('native-style'), []);
});

test('a size that may be a text is read when the app runs, and one that is a number is not', async () => {
  const c = await looked(`const px = (n: number) => \`\${n}px\`;
export function Box({ width, height, round }: { width?: number | string; height?: number; round: number }) {
  return <div style={{ width, height, borderRadius: px(round), padding: \`calc(\${width} + 4px)\` }}><hr/></div>;
}`);
  assert.match(c.code, /width: cssLength\(width\)/);
  assert.match(c.code, /borderRadius: round\b/);
  assert.match(c.code, /padding: cssLength\(`calc\(\$\{width\} \+ 4px\)`\)/);
  assert.match(c.code, /\bheight\b(?!: cssLength)/);
  assert.ok(!c.code.includes('cssLength(height)'), c.code);
  assert.deepEqual(c.said('native-style'), []);
});

test('digits that toFixed wrote are a number for the phone, and stay as they are inside a text', async () => {
  const { code, said } = await looked(`
export default function Round({ size, label }: { size: number; label: string }) {
  const s = (1 / size).toFixed(3);
  return (
    <div style={{ borderRadius: \`\${(size * 0.287).toFixed(2)}px\`, paddingLeft: \`calc(\${size.toFixed(1)}px + 2rem)\`, opacity: (size / 3).toFixed(2), height: \`\${size.toFixed(1)}%\`, transform: \`translateX(-\${size.toFixed(1)}px) scale(\${s})\`, boxShadow: \`0 \${size.toFixed(1)}px 4px #000\` }}>
      <p style={{ fontSize: \`\${size.toFixed(1)}rem\`, lineHeight: size.toFixed(2) }}>{label}</p>
    </div>
  );
}`);
  const flat = code.replace(/\s+/g, ' ');
  for (const part of [
    'borderRadius: Number((size * 0.287).toFixed(2))', 'paddingLeft: Number(size.toFixed(1)) + 32', 'opacity: Number((size / 3).toFixed(2))', 'height: `${size.toFixed(1)}%`',
    'translateX: -Number(size.toFixed(1))', 'scaleX: Number(s)', 'boxShadow: `0 ${size.toFixed(1)}px 4px #000`', 'fontSize: Number(size.toFixed(1)) * 16', 'lineHeight: Number(size.toFixed(1)) * 16 * Number(size.toFixed(2))',
  ]) assert.ok(flat.includes(part), `${part} is not in\n${code}`);
  assert.deepEqual(said('native-style'), []);
});

test('a share less points is a length where the room is known: on the screen, and in a box with a size', async () => {
  const dialog = await looked(`export function Panel() { return <div className="fixed top-1/2 left-1/2 w-full max-w-[calc(100%-2rem)] sm:max-w-lg border"><hr/></div>; }`);
  assert.match(dialog.code, /maxWidth: width - 32/);
  assert.match(dialog.code, /maxWidth: 512/);
  assert.deepEqual(dialog.said('native-style'), []);
  // 200 less the 10 points of padding and the 1 of border on each side is 178, and a third of that less 8
  const known = await looked(`import './a.css';\nexport function Box() { return <main><div className="a"><p className="b">x</p></div></main>; }`, { 'a.css': '.a { box-sizing: border-box; width: 200px; padding: 10px; border: 1px solid } .b { width: calc(50% - 8px) }' });
  assert.equal(known.style('text').width, 81);
  // a cover with padding: the screen less both sides, and less 20
  const cover = await looked(`import './a.css';\nexport function Box() { return <div className="a"><section className="b"><hr/></section></div>; }`, { 'a.css': '.a { position: fixed; inset: 0; padding: 16px } .b { max-height: calc(100% - 20px); border: 1px solid }' });
  assert.match(cover.code, /maxHeight: height - 52/);
});

test('a share less points of a line nobody knows is what its margins leave, where the web leaves it', async () => {
  const wide = async (css: string, around = ''): Promise<Record<string, unknown>> => (await looked(`import './a.css';\nexport function Box() { return <main><div className="o"><section className="a"><hr/></section></div></main>; }`, { 'a.css': `.o { padding: 1px; ${around} } .a { border: 1px solid; ${css} }` })).style('section');
  const sides = ({ marginLeft, marginRight, marginHorizontal, alignSelf, width, maxWidth }: Record<string, unknown>): unknown[] => [marginLeft ?? marginHorizontal ?? 0, marginRight ?? marginHorizontal ?? 0, alignSelf, width, maxWidth];
  assert.deepEqual(sides(await wide('width: calc(100% - 24px)')), [0, 24, 'stretch', undefined, undefined]);
  assert.deepEqual(sides(await wide('width: calc(100% - 24px); margin: 0 auto')), [12, 12, 'stretch', undefined, undefined]);
  assert.deepEqual(sides(await wide('width: 100%; max-width: calc(100% - 24px)', 'display: flex; flex-direction: column; align-items: center')), [12, 12, 'stretch', undefined, undefined]);
  assert.deepEqual(sides(await wide('width: calc(100% - 24px)', 'display: flex; flex-direction: column; align-items: flex-end')), [24, 0, 'stretch', undefined, undefined]);
  // beside others in a row it gives way to them, which no margin does
  assert.equal((await wide('width: calc(100% - 24px)', 'display: flex')).marginRight, undefined);
});

test('one point more or less is said, and is no reason to call a component less than whole', async () => {
  const c = await looked(`export function Tab() { return <div className="h-[calc(100%-1px)] border"><hr/></div>; }`);
  assert.equal(c.style('tab').height, '100%');
  assert.deepEqual(c.diagnostics.filter((d) => d.code === 'native-style').map((d) => d.severity), ['info']);
});

test('a background that may be a colour or a gradient is asked for both, where a file writes a gradient', async () => {
  const swatch = "export function Swatch({ fill }: { fill: string }) { return <div style={{ background: fill, width: 20, height: 20 }} />; }";
  const both = await looked(`${swatch}\nexport const FILLS = ['#f00', 'linear-gradient(90deg, #f00, #00f)'];`);
  assert.match(both.code, /backgroundColor: cssBackground\(fill\)/);
  assert.match(both.code, /backgroundImage: cssGradient\(fill\)/);
  // nothing here writes one, and `background-color` never takes one
  const colour = await looked(swatch);
  assert.match(colour.code, /backgroundColor: fill/);
  assert.doesNotMatch(colour.code, /backgroundImage/);
  const named = await looked(`${swatch.replace('background:', 'backgroundColor:')}\nexport const FILL = 'linear-gradient(90deg, #f00, #00f)';`);
  assert.doesNotMatch(named.code, /cssGradient/);
});

test('the two halves of a background that is read when it runs', needsKit, async () => {
  const { cssBackground, cssGradient } = await helper();
  assert.deepEqual([cssBackground('#ff0000'), cssGradient('#ff0000')], ['#ff0000', 'none']);
  assert.deepEqual([cssBackground('linear-gradient(90deg, #ff0000, #0000ff)'), cssGradient('linear-gradient(90deg, #ff0000, #0000ff)')], ['transparent', 'linear-gradient(90deg, #ff0000, #0000ff)']);
});

test('a transform has no step that is no number, and a function right after another is one of its own', needsKit, async () => {
  const { cssTransform } = await helper();
  assert.deepEqual([cssTransform('scale(0)'), cssTransform('scale(0.5, 0)'), cssTransform('scaleX(0)'), cssTransform('scale(110%)')], [[{ scale: 0 }], [{ scaleX: 0.5 }, { scaleY: 0 }], [{ scaleX: 0 }], [{ scale: 1.1 }]]);
  // a share of its own size and points are two moves, one after the other
  assert.deepEqual(cssTransform('translate(calc(-50% + 10px), 0)'), [{ translateX: '-50%' }, { translateX: 10 }, { translateY: 0 }]);
  assert.deepEqual(cssTransform('translateY(calc(100% - (1rem - 4px)))'), [{ translateY: '100%' }, { translateY: -12 }]);
  assert.deepEqual(cssTransform('translate(10px,0)rotate(10deg)scale(2)'), [{ translateX: 10 }, { translateY: 0 }, { rotate: '10deg' }, { scale: 2 }]);
});

test('a transform that a browser would not read either is left out whole, and that is said while the app is made', needsKit, async () => {
  const { cssTransform } = await helper();
  const { warn } = console;
  const said: string[] = [];
  console.warn = (text: string) => void said.push(text);
  Reflect.set(globalThis, '__DEV__', true);
  try {
    for (const text of ['translateX(NaNpx) scale(2)', 'scale(2px)', 'rotate(45)', 'matrix(1, 0, 0, 1)', 'translateX(calc(2px * (50% + 1px)))']) assert.equal(cssTransform(text), undefined, text);
    // a product of a sum and a number is one a browser reads
    assert.deepEqual(cssTransform('translateX(calc(2 * (50% + 1px)))'), [{ translateX: '100%' }, { translateX: 2 }]);
  } finally {
    Reflect.set(globalThis, '__DEV__', false);
    console.warn = warn;
  }
  assert.equal(said.length, 5);
});

test('a share with its number from a prop is a plain number where React Native wants one', async () => {
  const c = await looked(`export function Box({ o, pct }: { o: number; pct: number }) { return <div style={{ height: 9, opacity: \`\${o}%\`, transform: \`translateX(4px) scale(\${pct}%)\` }}><hr/></div>; }`);
  assert.match(c.code, /opacity: o \/ 100/);
  assert.match(c.code, /scaleX: pct \/ 100\s*\}, \{\s*scaleY: pct \/ 100/);
  assert.deepEqual(c.said('native-style'), []);
});

test('a colour after a background that is only known when the app runs takes the place of the colour alone', async () => {
  const page = (style: string): string => `const G = 'linear-gradient(red, blue)'; export function App({ g }: { g: string }) { return <div style={{ ${style}, height: 9 }}><hr/></div>; } export function Page() { return <App g={G} />; }`;
  const c = await looked(page("background: g, backgroundColor: 'red'"));
  assert.match(c.code, /backgroundImage: cssGradient\(g\)/);
  assert.match(c.code, /backgroundColor: '#ff0000'/);
  // the other way round the shorthand takes both
  const other = await looked(page("backgroundColor: 'red', background: g"));
  assert.match(other.code, /backgroundColor: cssBackground\(g\)/);
  assert.doesNotMatch(other.code, /'#ff0000'/);
});

test('the render check reads the colours a helper reads as a phone does', needsKit, async () => {
  const page = await shown(`export function App({ c }: { c: string }) { return <p style={{ color: \`color-mix(in srgb, \${c} 25%, transparent)\`, backgroundImage: \`linear-gradient(\${c}, blue)\` }}>a</p>; }`, { props: { c: '#ff0000' } });
  // a quarter of red over nothing lets three quarters through
  assert.equal(page.look('a').color, 'rgba(255, 0, 0, 0.25)');
  assert.equal(page.look('a').backgroundImage, 'linear-gradient(#ff0000, #0000ff)');
});

test('where a gradient lies, and how large it is, may be worked out when the app runs', needsKit, async () => {
  const screen = await moving(`export default function Sheen({ x = 20, wide = 250 }: { x?: number; wide?: number }) {
    return <div style={{ '--x': x + 'px' } as React.CSSProperties}>
      <i data-testid="a" style={{ display: 'block', height: 4, backgroundImage: 'linear-gradient(90deg, red, blue)', backgroundSize: \`\${wide}% 100%\`, backgroundPosition: \`\${x}% 0\` }} />
      <i data-testid="b" style={{ display: 'block', height: 4, backgroundImage: 'linear-gradient(90deg, red, blue)', backgroundPosition: 'var(--x) 50%' }} />
    </div>;
  }`);
  const at = (): unknown[] => [screen.at('a', 'backgroundSize'), screen.at('a', 'backgroundPosition'), screen.at('b', 'backgroundPosition')];
  assert.deepEqual(at(), ['250% 100%', '20% 0px', '20px 50%']);
  await screen.update({ x: 80, wide: 300 });
  assert.deepEqual(at(), ['300% 100%', '80% 0px', '80px 50%']);
});

test('a colour mixed with that of the words around is mixed when it runs, also where those words are the caller\'s', async () => {
  const css = '.undo { color: #c00; }\n.spin { width: 12px; height: 12px; border: 2px solid color-mix(in oklab, currentColor 28%, transparent); border-top-color: currentColor; border-radius: 999px; }';
  const c = await looked(`import './a.css';
const Spinner = () => <span className="spin" aria-hidden="true" />;
export function Undo({ busy }: { busy: boolean }) { return <button type="button" className="undo">{busy && <Spinner />}<span>Undo</span></button>; }`, { 'a.css': css });
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.match(c.code, /borderRightColor: cssColor\(`color-mix\(in oklab, ?\$\{String\(\w+\.color\)\} 28%, ?transparent\)`\)/);
});

test('a width that is the smaller of a length known when it runs and all there is', async () => {
  const c = await looked("export function Box({ width = 420 }: { width?: number }) { return <section style={{ width: `min(${width}px, 100%)`, height: 20 }} />; }");
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.match(c.code, /maxWidth: width/);
  assert.match(c.code, /width: '100%'/);
  const low = await looked("export function Box({ width = 420 }: { width?: number }) { return <section style={{ width: `max(${width}px, 50%)`, height: 20 }} />; }");
  assert.match(low.code, /minWidth: width/);
  assert.match(low.code, /width: '50%'/);
});

test('a shape painted with a mix of the colour of its text, which only the app knows', needsKit, async () => {
  const PLAY = `export function A({ outline, ink }: { outline?: string; ink?: string }) {
  const line = outline ?? 'color-mix(in srgb, currentColor 40%, #000)';
  return <div style={{ color: '#ff0000' }}><svg viewBox="0 0 10 10" width={10} style={{ color: ink }}><path d="M0 0h1" fill="currentColor" stroke={line} /></svg></div>;
}`;
  const { files, diagnostics } = await toNative({ 'src.tsx': PLAY }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const strokeOf = async (props: object): Promise<number[]> => {
    const screen = await render(files, { entry: 'src.tsx', component: 'A', props: { ...props } });
    const [stroke] = screen.findAll({}).map((e) => (e.props as Record<string, unknown>)['stroke']).filter((s) => typeof s === 'string');
    await screen.unmount();
    const c = colour(parseValue(String(stroke)), { current: null, dark: false })!;
    return [c.r * 255, c.g * 255, c.b * 255, c.a * 100].map(Math.round);
  };
  assert.deepEqual(await strokeOf({}), [102, 0, 0, 100]);
  assert.deepEqual(await strokeOf({ ink: '#00ff00' }), [0, 102, 0, 100]);
  assert.deepEqual(await strokeOf({ ink: '#00ff00', outline: '#0000ff' }), [0, 0, 255, 100]);
});

test('shadows whose lengths or colours are only known when the app runs are drawn, those of words among them', needsKit, async () => {
  const page = await shown(`export function App({ soft, tone }: { soft: number; tone: string }) {
  return <div>
    <p style={{ textShadow: \`0 2px \${soft}px \${tone}, 0 0 9px red\` }}>lit</p>
    <p style={{ color: '#102030', textShadow: \`1px 1px \${soft}px\` }}>own</p>
    <p style={{ textShadow: '0 1vw 2vw rgba(0, 0, 0, 0.5)' }}>wide</p>
    <div style={{ boxShadow: 'inset 0 1vw 2vw #ff0000' }}><b>boxed</b></div>
  </div>;
}`, { props: { soft: 6, tone: 'rgb(255 0 0 / 50%)' } });
  assert.deepEqual(page.said, []);
  const shadow = (words: string): unknown[] => { const { textShadowColor, textShadowOffset, textShadowRadius } = page.look(words); return [textShadowColor, textShadowOffset, textShadowRadius]; };
  assert.deepEqual(shadow('lit'), ['rgba(255, 0, 0, 0.5)', { width: 0, height: 2 }, 6]);
  assert.deepEqual(shadow('own'), ['#102030', { width: 1, height: 1 }, 6]);
  assert.deepEqual(shadow('wide'), ['rgba(0, 0, 0, 0.5)', { width: 0, height: 3.9 }, 7.8]);
  assert.equal(page.around('boxed').boxShadow, 'inset 0 3.9px 7.8px #ff0000');
});

test('the size and the place of a tile may hang on the size of a container, or on a length only the app knows', needsKit, async () => {
  const { said, screen } = await shown(`import type { CSSProperties } from 'react';
export function App({ w, step }: { w: number; step: string }) {
  return <div className="c" style={{ '--u': \`calc(100cqw / \${w})\`, '--step': step } as CSSProperties}><style>{\`.c { container-type: inline-size; width: 200px }
    .weave { height: 100px; --cf: calc(var(--u) * 6); background: linear-gradient(27deg, #151517 25%, transparent 25%) 0 calc(var(--cf) * 0.5) / var(--cf) var(--cf), linear-gradient(red, blue) 2cqw 0 }
    .steps { height: 10px; background: linear-gradient(red, blue) 0 0 / calc(var(--step) * 2) 4px }\`}</style>
    <div className="weave" data-testid="weave" /><div className="steps" data-testid="steps" />
  </div>;
}`, { props: { w: 100, step: '3px' }, layout: () => ({ width: 200, height: 100 }) });
  assert.deepEqual(said, []);
  const { backgroundSize, backgroundPosition } = screen.get({ testID: 'weave' }).style;
  assert.deepEqual([backgroundSize, backgroundPosition], ['12px 12px, auto', '0px 6px, 4px 0px']);
  assert.equal(screen.get({ testID: 'steps' }).style.backgroundSize, '6px 4px');
});
