import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import ts from 'typescript';
import { phoneReadsColour, unreadFunction } from '../../src/native-check/colours.js';
import { STYLE_RULES, styleValueProblem, transformProblem } from '../../src/native-check/style-table.js';
import { KIT, findings, needsKit, said } from '../native.js';

const COLOURS = [
  'red', 'transparent', 'rebeccapurple', 'RED', 'reddish', 'currentColor', 'inherit', '',
  '#fff', '#ffff', '#ffffff', '#ffffffff', '#FFF', '#ff', '#fffff', '#ggg', 'fff',
  'rgb(1, 2, 3)', 'rgb(1 2 3)', 'rgb(1,2,3)', 'rgba(1, 2, 3, 0.5)', 'rgba(1, 2, 3, .5)', 'rgb(1 2 3 / 0.5)', 'rgb(1 2 3 / 50%)', 'rgba(1, 2, 3, 50%)', 'rgb(10%, 20%, 30%)', 'rgb(1, 2)', 'rgb(-1, 300, 3)', 'rgba(1, 2, 3)', 'rgb(1, 2, 3, 0.5)',
  'hsl(120, 50%, 50%)', 'hsl(120 50% 50%)', 'hsl(120, 50, 50)', 'hsla(120, 50%, 50%, 0.5)', 'hsl(120 50% 50% / 0.5)', 'hsla(120 50% 50% / 0.5)', 'hsl(120deg, 50%, 50%)',
  'hwb(120 50% 50%)', 'hwb(120, 50%, 50%)', 'hwb(120 50% 50% / 0.5)',
  'oklch(0.7 0.1 200)', 'oklab(0.7 0.1 0.1)', 'color-mix(in srgb, red, blue)', 'var(--accent)', 'color(display-p3 1 0 0)', 'lab(50% 1 1)', 'light-dark(red, blue)',
];

test('colours: the check and the parser React Native ships agree on every kind of colour', needsKit, () => {
  const parse = createRequire(join(KIT ?? '', 'package.json'))('@react-native/normalize-colors') as (colour: string) => number | null;
  for (const colour of COLOURS) assert.equal(phoneReadsColour(colour), parse(colour) !== null, JSON.stringify(colour));
});

test('colours a phone cannot read, by themselves', () => {
  for (const colour of ['oklch(0.7 0.1 200)', 'color-mix(in srgb, red 50%, blue)', 'var(--accent)', 'rgb(1 2 3 / 50%)', 'currentColor']) assert.equal(phoneReadsColour(colour), false, colour);
  for (const colour of ['#0af', 'rgba(0, 0, 0, 0.4)', 'hsl(210 40% 98%)', 'slategray']) assert.equal(phoneReadsColour(colour), true, colour);
});

test('the functions React Native does not parse are found anywhere in a value, and not inside a longer word', () => {
  assert.equal(unreadFunction('0 1px 2px color-mix(in srgb, red, blue)'), 'color-mix');
  assert.equal(unreadFunction('calc(100% - 8px)'), 'calc');
  assert.equal(unreadFunction('linear-gradient(90deg, red, blue)'), null);
  assert.equal(unreadFunction('translate(4px)'), null);
});

test('the style properties are the ones React Native types', needsKit, () => {
  const folder = join(KIT ?? '', 'node_modules', 'react-native', 'types_generated', 'Libraries', 'StyleSheet');
  const typed = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertySignature(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))) typed.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  for (const file of ['StyleSheetTypes.d.ts', join('private', '_TransformStyle.d.ts')]) visit(ts.createSourceFile(file, readFileSync(join(folder, file), 'utf8'), ts.ScriptTarget.Latest, false));
  assert.deepEqual(Object.keys(STYLE_RULES).filter((name) => !typed.has(name)), [], 'in the table, not in React Native');
  // members of transform steps, shadow objects and gradients share the file with the properties themselves
  const parts = new Set(['matrix', 'perspective', 'rotate', 'rotateX', 'rotateY', 'rotateZ', 'scale', 'scaleX', 'scaleY', 'translateX', 'translateY', 'skewX', 'skewY', 'translate', 'width', 'height']);
  const known = [...typed].filter((name) => !(name in STYLE_RULES) && !parts.has(name));
  assert.deepEqual(known.filter((name) => /^(?:align|aspect|back|border|bottom|box|color$|column|cursor|direction|display|elevation|end$|filter|flex|font|gap|height|include|inset|isolation|justify|left|letter|line[A-Z]|margin|max|min|mix|object|opacity|outline|overflow|padding|pointer|position$|resize|right|row|shadow|start$|text|tint|top|transform|user|vertical|width|writing|zIndex)/.test(name)), [], 'in React Native, not in the table');
});

test('values React Native drops: CSS lengths, words of CSS it does not have, numbers as text', () => {
  assert.match(styleValueProblem('width', '12px') ?? '', /'12px' is not a length React Native reads/);
  assert.match(styleValueProblem('height', '100vh') ?? '', /not a length/);
  assert.match(styleValueProblem('padding', 'calc(1rem + 2px)') ?? '', /calc\(\) is a CSS function/);
  assert.match(styleValueProblem('display', 'grid') ?? '', /'grid' is not a value of display/);
  assert.match(styleValueProblem('position', 'fixed') ?? '', /'fixed' is not a value of position/);
  assert.match(styleValueProblem('fontSize', '14') ?? '', /is text where fontSize takes a number/);
  assert.match(styleValueProblem('fontFamily', 'Inter, sans-serif') ?? '', /takes one name/);
  assert.match(styleValueProblem('borderRadius', '8') ?? '', /not a radius/);
  assert.match(styleValueProblem('opacity', Number.NaN) ?? '', /not a number a style can hold/);
  for (const [property, value] of [['width', 12], ['width', '50%'], ['marginLeft', 'auto'], ['display', 'flex'], ['fontWeight', '600'], ['fontFamily', 'Inter'], ['borderRadius', '50%'], ['color', '#fff'], ['boxShadow', '0 1px 2px rgba(0,0,0,0.2)']] as const) {
    assert.equal(styleValueProblem(property, value), null, `${property}: ${value}`);
  }
});

test('transform steps take the values React Native checks for', () => {
  assert.match(transformProblem('translateX', '8px') ?? '', /not a distance/);
  assert.match(transformProblem('rotate', 45) ?? '', /not an angle/);
  assert.match(transformProblem('scale', '1.1') ?? '', /is text where scale takes a number/);
  assert.match(transformProblem('scale3d', 1) ?? '', /not a transform React Native has/);
  assert.equal(transformProblem('translateX', '50%') ?? transformProblem('rotate', '45deg') ?? transformProblem('scale', 1.1), null);
});

const style = (written: string, before = ''): string[] => said('names', `import { StyleSheet, View } from 'react-native';\n${before}\nexport const A = ({ on }: { on: boolean }) => <View style={${written}} />;\nvoid StyleSheet;\n`);

test('a style is followed through StyleSheet, constants, tables, arrays, conditions and spreads', () => {
  assert.match(style("{ backgroundColor: 'oklch(0.7 0.1 200)' }")[0] ?? '', /^error 3: backgroundColor: 'oklch\(0\.7 0\.1 200\)' is not a colour React Native reads, so the colour is lost/);
  assert.match(style('styles.box', "const styles = StyleSheet.create({ box: { width: '2rem' } });")[0] ?? '', /^error 2: width: '2rem' is not a length/);
  assert.match(style("[{ height: 4 }, on && { color: 'var(--fg)' }]")[0] ?? '', /color: 'var\(--fg\)' is not a colour/);
  assert.match(style('{ backgroundColor: TONES[on ? "a" : "b"] }', "const TONES = { a: '#fff', b: 'color-mix(in srgb, red, blue)' };")[0] ?? '', /^error 2: .*color-mix/);
  assert.match(style('{ ...base, height: 1 }', "const base = { position: 'fixed' } as const;")[0] ?? '', /'fixed' is not a value of position/);
  assert.match(style('{ width: `calc(100% - ${on ? 1 : 2}px)` }')[0] ?? '', /width is written with calc\(\)/);
  assert.match(style("{ transform: [{ translateY: '4px' }] }")[0] ?? '', /transform: '4px' is not a distance/);
  assert.match(style("{ gridTemplateColumns: '1fr 1fr' }")[0] ?? '', /gridTemplateColumns is not a style property of React Native/);
  // a variable of CSS does nothing on a view, unless the style is one that hands it down
  assert.match(style("{ ['--tone']: 'red' }")[0] ?? '', /--tone is not a style property of React Native/);
  assert.deepEqual(style("cssVars(on ? { '--tone': 'red' } : { ...{ '--tone': 'blue' } })", 'const cssVars = (given: object): object => given;'), []);
});

/** The style findings of a component that styles a view with `written`, with other files of the output beside it. */
const across = (written: string, imports: string, beside: Record<string, string>): [string, number | null, string][] =>
  findings(`import { StyleSheet, View } from 'react-native';\n${imports}\nexport const A = () => <View style={${written}} />;\nvoid StyleSheet;\n`, { beside })
    .filter((f) => f.check === 'names')
    .map((f) => [f.path, f.line, f.message]);

test('a style value in another file of the output is found, and said where it is written', () => {
  const tokens = "export const colors = {\n  brand: 'oklch(0.7 0.1 200)',\n  ink: '#123',\n};\n";
  const [found, ...others] = across('{ backgroundColor: colors.brand, borderColor: colors.ink }', "import { colors } from './tokens';", { 'tokens.ts': tokens });
  assert.deepEqual(found?.slice(0, 2), ['tokens.ts', 2]);
  assert.match(found?.[2] ?? '', /backgroundColor: 'oklch\(0\.7 0\.1 200\)' is not a colour React Native reads/);
  assert.deepEqual(others, []);
  // every way one file hands a value to another
  const ways: [string, string, Record<string, string>][] = [
    ['styles.box', "import { c } from './t';\nconst styles = StyleSheet.create({ box: { color: c.fg } });", { 't.ts': "export const c = { fg: 'var(--fg)' };" }],
    ['{ color: t.fg }', "import * as t from './t';", { 't.ts': "export const fg = 'var(--fg)';" }],
    ['{ color: t.fg }', "import t from './t';", { 't.ts': "export default { fg: 'var(--fg)' };" }],
    ['{ color: fg }', "import { fg } from './u';", { 't.ts': "export const fg = 'var(--fg)';", 'u.ts': "export * from './t';" }],
    ['{ color: t.fg }', "import t from './t.json';", { 't.json': '{ "fg": "var(--fg)" }' }],
    ['box', "import { box } from './t';", { 't.ts': "export const box = { color: 'var(--fg)' };" }],
    ["box('a')", "import { box } from './t';", { 't.ts': "export const box = (_: string) => ({ color: 'var(--fg)' });" }],
  ];
  for (const [written, imports, beside] of ways) {
    const all = across(written, imports, beside);
    assert.equal(all.length, 1, `${imports}\n${JSON.stringify(all)}`);
    assert.match(all[0]?.[2] ?? '', /color: 'var\(--fg\)' is not a colour/);
    assert.match(all[0]?.[0] ?? '', /^t\./);
  }
});

test('the same tokens are right when a phone reads them, or when no style does', () => {
  assert.deepEqual(across('{ color: t.fg }', "import * as t from './t';", { 't.ts': "export const fg = '#123';\nexport const web = 'var(--fg)';" }), []);
  assert.deepEqual(across('{ width: t.size.box }', "import * as t from './t';", { 't.ts': "export const size = { box: '50%', web: '2rem' };" }), []);
});

test('a value given to a component is followed to the style that takes it', () => {
  const box = (use: string, body: string): string[] => said('names', `import { View } from 'react-native';\nfunction Box({ tone = '#000' }: { tone?: string }) {\n${body}\n}\nexport const A = () => ${use};\n`);
  assert.match(box('<Box tone="var(--a)" />', '  return <View style={{ backgroundColor: tone }} />;')[0] ?? '', /^error 5: backgroundColor: 'var\(--a\)' is not a colour/);
  assert.deepEqual(box('<Box tone="#fff" />', '  return <View style={{ backgroundColor: tone }} />;'), []);
  // the component looks it up, or sorts it out, before it uses it
  assert.deepEqual(box('<Box tone="var(--a)" />', "  const TONES: Record<string, string> = { 'var(--a)': '#fff' };\n  return <View style={{ backgroundColor: TONES[tone] ?? '#000' }} />;"), []);
  assert.deepEqual(box('<Box tone="var(--a)" />', "  if (tone.startsWith('var(')) return null;\n  return <View style={{ backgroundColor: tone }} />;"), []);
});

test('a name every object has is looked up in no table', () => {
  // `toString` of a number, `constructor` as a key: none is a hook, a list method, a style property or a filter
  assert.deepEqual(said('names', "import { Text, View } from 'react-native';\nexport const A = ({ n }: { n: number }) => <View style={{ opacity: n.valueOf() }}><Text>{n.toString()}</Text></View>;\n"), []);
  assert.match(style("{ constructor: 'a' }")[0] ?? '', /constructor is not a style property/);
  assert.equal(styleValueProblem('toString', 'a'), null);
});

test('styles a phone reads are let through', () => {
  assert.deepEqual(style("[styles.box, { opacity: on ? 1 : 0.5, transform: [{ rotate: '4deg' }, { scale: 1.02 }] }]", "const styles = StyleSheet.create({ box: { width: '50%', color: '#123', boxShadow: '0 1px 2px rgba(0,0,0,0.1)' } });"), []);
});

test('a table that is no style is never read as one', () => {
  assert.deepEqual(style('{ height: 1 }', "export const web = { color: 'oklch(0.7 0.1 200)', width: '2rem' };"), []);
});

test('a colour prop of an icon or a shape is held to the same colours', () => {
  const icon = (colour: string): string[] => said('names', `import Svg, { Path } from 'react-native-svg';\nexport const A = () => <Svg><Path d="M0 0" stroke="${colour}" /></Svg>;\n`);
  assert.match(icon('var(--fg)')[0] ?? '', /stroke: 'var\(--fg\)' is not a colour/);
  assert.deepEqual([...icon('currentColor'), ...icon('none'), ...icon('#fff'), ...icon('url(#a)')], []);
});
