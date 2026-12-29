import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { transformSync } from 'esbuild';
import { originListProblem, parsedFieldProblem, parsedTextProblem, unreadUnit } from '../../src/native-check/parsed-styles.js';
import { STYLE_RULES } from '../../src/native-check/style-table.js';
import { KIT, needsKit, said } from '../native.js';

// The rules of parsed-styles.ts are React Native's own parsers written again. Here both get the same values, the real
// parsers read from the installed package: a rule of ours that is too strict or too lax shows as a value they judge apart.

type Parser = (value: unknown) => unknown;

/** Libraries/StyleSheet/process<name>.js of the installed React Native. Colours go to React Native's own colour package. */
function parser(name: string): Parser {
  const installed = createRequire(join(KIT ?? '', 'package.json'));
  const colour = installed('@react-native/normalize-colors') as (c: unknown) => number | null;
  const flow = readFileSync(join(KIT ?? '', 'node_modules', 'react-native', 'Libraries', 'StyleSheet', `process${name}.js`), 'utf8');
  // Flow writes "or nothing" as `?T`, the one thing in these files TypeScript does not read
  const { code } = transformSync(flow.replace(/([:<] ?)\?(?=[\w({])/g, '$1'), { loader: 'ts', format: 'cjs' });
  const module = { exports: {} as { default?: Parser } };
  const load = (id: string): unknown => (id === './processColor' ? { __esModule: true, default: (c: unknown) => colour(c) ?? undefined } : id === '../Utilities/stringifySafe' ? { default: JSON.stringify } : installed(id));
  new Function('require', 'module', 'exports', '__DEV__', code)(load, module, module.exports, true);
  return module.exports.default ?? (module.exports as unknown as Parser);
}

/** Whether React Native makes anything of a value: a parser that cannot read one throws, or gives nothing or an empty list. */
function reads(parse: Parser, value: unknown): boolean {
  try {
    const got = parse(value);
    return got !== undefined && got !== null && !(Array.isArray(got) && got.length === 0);
  } catch {
    return false;
  }
}

const VALUES: Record<string, string[]> = {
  boxShadow: ['0 1px 2px black', '0 1px black', '0 0 0 1px rgba(0, 0, 0, 0.1)', '0 1px 2px 0 rgb(0 0 0 / 0.05)', 'inset 0 1px 2px red', '0 1px 2px red inset', 'red 0 1px 2px', '0 1px 2px, 0 4px 8px red', '0 1rem 2rem black', '0 0.5em 1em rgba(0,0,0,0.2)', '1 2 3 black', '0 1px -2px black', '0 1px 2px var(--c)', '0 1px 2px oklch(0.7 0.1 200)', '0 1px red 2px', 'red blue 0 1px', '1px', 'red', 'inset inset 0 1px', '0 1px 2px 3px 4px black', '+1px -1px 2px black', '.5px 1px 2px black', '0 1px 2px black,', '0 1PX 2px black', '0 1px 2px hsl(210 40% 98%)', '0px 1px 2px 0px #0000001a', '0 calc(1px + 2px) 2px black', '0 1px 2px inherit', '0 1px 2px currentColor', '1e2px 1px black', '0 1px 2px red, 0 1rem 2px red'],
  filter: ['blur(4px)', 'blur(4)', 'blur(0)', 'blur(1rem)', 'blur(-1px)', 'brightness(1.5)', 'brightness(150%)', 'brightness(1px)', 'brightness(-1)', 'hue-rotate(90deg)', 'hue-rotate(1rad)', 'hue-rotate(0)', 'hue-rotate(90)', 'hue-rotate(1turn)', 'hue-rotate(-90deg)', 'drop-shadow(0 1px 2px black)', 'drop-shadow(0 1rem 2px black)', 'drop-shadow(0 1px 2px 3px black)', 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.2))', 'blur(2px) brightness(2)', 'blur(2px) url(#a)', 'saturate(1.8)', 'invert(1)', 'sepia(100%)', 'grayscale(1) blur(1vw)', 'opacity(.5)', 'BLUR(4px)', 'wobble(4)', 'blur()', 'drop-shadow(inset 0 1px 2px black)', 'drop-shadow(0 1px)', 'drop-shadow(red 0 1px 2px)', 'blur(var(--b))'],
  transform: ['translateX(8px)', 'translateX(0)', 'translateX(8)', 'translateY(-4px)', 'translate(4px, 8px)', 'translate(4px)', 'translate(50%, 10px)', 'translate(4, 8)', 'translate3d(1px, 2px, 0)', 'rotate(45deg)', 'rotate(1rad)', 'rotate(0.5turn)', 'rotate(45)', 'rotate(0)', 'rotateX(45deg)', 'scale(1.1)', 'scale(1, 2)', 'scale(110%)', 'scaleX(2)', 'skewX(10deg)', 'skew(10deg, 5deg)', 'skewY(10)', 'matrix(1, 0, 0, 1, 0, 0)', 'matrix(1,0,0,0,1,0,0,0,1)', 'perspective(100px)', 'perspective(100)', 'translateX(4px) rotate(45deg)', 'translateZ(4px)', 'scale3d(1, 1, 1)', 'rotate3d(1, 0, 0, 45deg)', 'rotate(-45.5deg)', 'rotate(.5deg)', 'scale(.5)', 'scale(-1)'],
  transformOrigin: ['center', 'top left', 'left top', 'top', '50% 50%', '10px 20px', '10px 20px 5px', '0 0', '0', 'center center', 'left 20px', '20px top', '20px left', 'bottom 20px', 'left right', 'top bottom', '50% 50% 10%', '50% 50% 0', 'top left 5px', 'TOP LEFT', '10px 20px 5px 4px', 'right 10px bottom 4px', '-10px 4px', '.5px 4px', 'center top', 'left center', '50%'],
  backgroundImage: ['linear-gradient(red, blue)', 'linear-gradient(90deg, red, blue)', 'linear-gradient(to right, red 0%, blue 100%)', 'linear-gradient(to right, red 0, blue 100%)', 'linear-gradient(to top left, #fff, #000)', 'linear-gradient(0.25turn, red, blue)', 'linear-gradient(90deg, red 20px, blue)', 'linear-gradient(90deg, red 1rem, blue)', 'linear-gradient(90deg, red 10% 20%, blue)', 'linear-gradient(90deg, red, 30%, blue)', 'linear-gradient(90deg, 30%, red, blue)', 'linear-gradient(90deg, rgba(0,0,0,0.5) 10%, transparent)', 'linear-gradient(in oklch, red, blue)', 'linear-gradient(90deg, var(--a), blue)', 'linear-gradient(90deg, oklch(0.7 0.1 200), blue)', 'radial-gradient(red, blue)', 'radial-gradient(circle, red, blue)', 'radial-gradient(circle at center, red, blue)', 'radial-gradient(circle at 50% 50%, red, blue)', 'radial-gradient(circle at 0 0, red, blue)', 'radial-gradient(closest-side, red, blue)', 'radial-gradient(ellipse at top left, red, blue)', 'radial-gradient(120px at 50% 0%, red, blue)', 'radial-gradient(circle 50%, red, blue)', 'radial-gradient(ellipse 20px, red, blue)', 'radial-gradient(20px 40px, red, blue)', 'radial-gradient(circle at left 20px top 10px, red, blue)', 'radial-gradient(circle at 1rem 0%, red, blue)', 'conic-gradient(red, blue)', 'repeating-linear-gradient(90deg, red, blue)', 'url(a.png)', 'linear-gradient(red, blue), linear-gradient(90deg, red, blue)', 'linear-gradient(red)', 'LINEAR-GRADIENT(red, blue)', 'linear-gradient(-90deg, red, blue)', 'linear-gradient(to middle, red, blue)', 'linear-gradient(90deg, red 10% 20% 30%, blue)', 'radial-gradient(-20px at 50% 50%, red, blue)', 'radial-gradient(farthest-corner circle at 20% 30%, red, blue)'],
  backgroundSize: ['cover', 'contain', 'auto', '20px', '20px 40px', '50% auto', '1rem', '20', '0', '-4px', '20px, 40px', '20px 40px 50px', 'auto auto'],
  backgroundPosition: ['center', 'top', 'left top', 'top left', '50% 50%', '10px 20px', '1rem 2px', '0 0', '0', 'left 10px top 20px', 'left 10px bottom', 'right 10px center', 'center top 4px', 'top 4px left 2px', '10px left', 'center center', 'left 20px', 'left left', 'top 10px', '10px top', 'middle', '20px 10px, 0 0'],
  backgroundRepeat: ['repeat', 'no-repeat', 'repeat-x', 'repeat-y', 'repeat no-repeat', 'space round', 'repeat-x repeat', 'none', 'no-repeat, repeat', 'round'],
};

test('values written as text: the check and the parsers React Native ships agree on every one', needsKit, () => {
  // every property the style table says React Native parses is held to its parser here
  const parsed = Object.keys(STYLE_RULES).filter((name) => STYLE_RULES[name] === 'text' && !name.startsWith('experimental_'));
  assert.deepEqual(Object.keys(VALUES).sort(), parsed.sort());
  for (const [property, values] of Object.entries(VALUES)) {
    const parse = parser(`${property[0]?.toUpperCase()}${property.slice(1)}`);
    const read = values.filter((v) => reads(parse, v));
    assert.ok(read.length > 1 && read.length < values.length, `${property}: the values are on both sides`);
    for (const value of values) assert.equal(parsedTextProblem(property, value) === null, read.includes(value), `${property}: ${value} (${parsedTextProblem(property, value) ?? 'let through'})`);
  }
});

test('text React Native takes for something else is refused, though its parser says nothing', needsKit, () => {
  // what its parser makes of each, which is not what CSS means by it
  const transform = parser('Transform');
  const wrong: [string, unknown][] = [
    ['translateX(50%)', [{ translateX: 50 }]],
    ['translateX(1rem)', [{ translateX: 1 }]],
    ['translate(1rem, 2px)', [{ translate: [1, 2] }]],
    ['translateX(-.5px)', [{ translateX: 5 }]],
    ['translateX(1e2px)', [{ translateX: 1 }]],
  ];
  for (const [value, got] of wrong) {
    assert.deepEqual(transform(value), got, value);
    assert.notEqual(parsedTextProblem('transform', value), null, value);
  }
  const origin = parser('TransformOrigin');
  assert.deepEqual(origin('1rem 2px'), [2, '50%', 0]);
  assert.deepEqual(origin('10 20'), [0, 0, 0]);
  assert.match(parsedTextProblem('transformOrigin', '1rem 2px') ?? '', /'1rem' is not a place React Native reads/);
  assert.match(parsedTextProblem('transformOrigin', '10 20') ?? '', /'10' is not a place/);
  // one layer it does not have among others: the rest is drawn, and the picture is gone
  assert.equal((parser('BackgroundImage')('linear-gradient(red, blue), url(a.png)') as unknown[]).length, 1);
  assert.match(parsedTextProblem('backgroundImage', 'linear-gradient(red, blue), url(a.png)') ?? '', /'url\(a\.png\)' is not a gradient/);
});

test('a point of a transform written as a list: all of x, y and z', needsKit, () => {
  const origin = parser('TransformOrigin');
  for (const list of [['50%', '50%', 0], [12, '-20.5%', 4], [0, 0, 0], ['50%', '50%'], [0], ['left', 0, 0], ['10px', 0, 0], [0, 0, '10%'], [0, 0, '4px']]) assert.equal(originListProblem(list) === null, reads(origin, list), JSON.stringify(list));
  assert.match(originListProblem([Number.NaN, 0, 0]) ?? '', /'NaN' is not a place/);
});

test('shadows and filters written as objects: each field is held to the same parsers', needsKit, () => {
  const shadow = parser('BoxShadow');
  const base = { offsetX: 0, offsetY: 1, color: 'black' };
  for (const [field, value] of [['offsetY', '1rem'], ['offsetY', '4px'], ['offsetX', '-2px'], ['offsetX', '2'], ['blurRadius', 4], ['blurRadius', '1rem'], ['blurRadius', -1], ['spreadDistance', '2px'], ['spreadDistance', '1em'], ['color', 'oklch(0.7 0.1 200)'], ['color', '#fff']] as const) {
    assert.equal(parsedFieldProblem('boxShadow', field, value) === null, reads(shadow, [{ ...base, [field]: value }]), `${field}: ${value}`);
  }
  const filter = parser('Filter');
  for (const [name, value] of [['blur', 4], ['blur', '4px'], ['blur', '1rem'], ['blur', -4], ['brightness', 1.5], ['brightness', '150%'], ['hueRotate', '90deg'], ['hueRotate', '1turn'], ['hueRotate', 90], ['saturate', -1], ['wobble', 1]] as const) {
    assert.equal(parsedFieldProblem('filter', name, value) === null, reads(filter, [{ [name]: value }]), `${name}: ${value}`);
  }
  for (const [field, value] of [['offsetX', 2], ['offsetX', '1rem'], ['standardDeviation', 2], ['standardDeviation', '-1px'], ['standardDeviation', '1em']] as const) {
    assert.equal(parsedFieldProblem('dropShadow', field, value) === null, reads(filter, [{ dropShadow: { offsetX: 0, offsetY: 1, color: 'red', [field]: value } }]), `${field}: ${value}`);
  }
});

test('a unit no phone reads is found at the end of a value that is worked out', () => {
  assert.equal(unreadUnit('0 \u0000rem 2px black'), 'rem');
  assert.equal(unreadUnit('blur(1vw)'), 'vw');
  assert.equal(unreadUnit('0 4px 8px rgba(0, 0, 0, 0.2)'), null);
  // words and colours that only look like one
  assert.equal(unreadUnit('ease-in 4px remote #12e5ec'), null);
});

const style = (written: string): string[] => said('names', `import { View } from 'react-native';\nexport const A = ({ n }: { n: number }) => <View style={${written}} />;\n`);

test('a shadow, a filter and a transform the phone would drop are errors in a style', () => {
  assert.match(style("{ boxShadow: '0 1rem 2rem black' }")[0] ?? '', /^error 2: boxShadow: '1rem' is not a length React Native reads there: it takes px, so the value is lost/);
  assert.match(style("{ filter: 'blur(1rem)' }")[0] ?? '', /^error 2: filter: '1rem' is not a length React Native reads in blur\(\)/);
  assert.match(style('{ boxShadow: `0 ${n}rem 2px black` }')[0] ?? '', /^error 2: boxShadow has a length in rem, which React Native does not read/);
  assert.match(style("{ boxShadow: [{ offsetX: 0, offsetY: '1rem', color: '#000' }] }")[0] ?? '', /^error 2: offsetY of boxShadow: '1rem' is not a length React Native reads there: it takes px, so all of boxShadow is lost/);
  assert.match(style("{ filter: [{ dropShadow: { offsetX: 0, offsetY: 1, color: 'oklch(0.7 0.1 200)' } }] }")[0] ?? '', /^error 2: color: 'oklch/);
  assert.match(style("{ transform: 'translateX(1rem)' }")[0] ?? '', /^error 2: transform: 'translateX\(1rem\)' is not a transform React Native reads as text/);
  assert.match(style("{ aspectRatio: 'auto 16/9' }")[0] ?? '', /^error 2: aspectRatio: 'auto 16\/9' is not a ratio/);
  assert.deepEqual(style("{ boxShadow: [{ offsetX: 0, offsetY: '1px', blurRadius: n, color: '#000' }], filter: 'blur(4px) brightness(120%)', transform: 'translateX(4px) rotate(45deg)', aspectRatio: '16/9' }"), []);
  assert.deepEqual(style('{ boxShadow: `0 ${n}px 2px rgba(0, 0, 0, ${n})` }'), []);
});
