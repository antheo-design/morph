import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looked } from './looked.js';
import { needsKit, shown } from './shown.js';

/** Styles that stand where no element is, and styles that one component hands to another. */

const said = (diagnostics: readonly { code: string; severity: string; message: string }[]): string[] => diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code} ${d.message}`);

test('what a function typed CSSProperties returns, a row of a typed table and a constant are native styles', async () => {
  const { code, diagnostics } = await looked(`import type { CSSProperties } from 'react';
const rowStyle = (index: number, on: boolean): CSSProperties => ({ padding: on ? '4px 8px' : '0.5rem', marginLeft: index * 12, ...(on && { border: '1px solid red' }) });
export const tones: Record<string, CSSProperties> = { warm: { background: 'tomato', margin: '1rem auto' }, cool: { fontWeight: 600, display: 'flex' } };
export function Rows({ names, on, tone }: { names: string[]; on: boolean; tone: string }) {
  return <div style={tones[tone]}>{names.map((name, index) => <div key={name} style={rowStyle(index, on)}><p>{name}</p></div>)}</div>;
}
`);
  assert.match(code, /rowStyle = \(index: number, on: boolean\): TextStyle => \(\{\s*marginLeft: index \* 12,\s*paddingVertical: on \? 4 : 8,\s*paddingHorizontal: 8,\s*\.\.\.\(on && \{\s*borderStyle: 'solid',\s*borderWidth: 1,\s*borderColor: '#ff0000'\s*\}\)\s*\}\)/);
  assert.match(code, /export const tones: Record<string, TextStyle> = \{\s*warm: \{\s*backgroundColor: '#ff6347',[^}]*marginVertical: 16,\s*marginHorizontal: 'auto'\s*\},\s*cool: \{\s*display: 'flex',\s*flexDirection: 'row',\s*fontWeight: '600'\s*\}\s*\}/);
  assert.doesNotMatch(code, /CSSProperties/);
  assert.deepEqual(said(diagnostics), []);
});

test('a style given to a prop of its own is one, and the prop takes a list of styles', async () => {
  const { code, diagnostics } = await looked(`import type { CSSProperties, ReactNode } from 'react';
function Panel({ children, style, bodyStyle = { margin: '1rem' } }: { children: ReactNode; style?: CSSProperties; bodyStyle?: React.CSSProperties }) {
  return <section className="p-6" style={style}><div style={bodyStyle}>{children}</div></section>;
}
export function Page({ share }: { share: number }) {
  return <Panel style={{ padding: 0 }} bodyStyle={{ padding: '4px 8px', width: \`\${share}%\` }}><p>In it</p></Panel>;
}
`);
  assert.match(code, /style\?: StyleProp<TextStyle>;\s*bodyStyle\?: StyleProp<TextStyle>/);
  assert.match(code, /bodyStyle = \{\s*margin: 16,?\s*\}/);
  assert.match(code, /bodyStyle=\{\{\s*width: `\$\{share\}%`,\s*paddingVertical: 4,\s*paddingHorizontal: 8\s*\}\}/);
  assert.deepEqual(said(diagnostics), []);
});

test('what a phone does anyway is said when the source says it, and only then', async () => {
  const { style } = await looked(`import type { ReactNode, CSSProperties } from 'react';
function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) { return <div className="flex p-6 opacity-50" style={style}>{children}</div>; }
export function Page({ on }: { on: boolean }) {
  return <main><Card style={{ padding: 0, opacity: 1, display: 'block' }}><p>a</p></Card><Card style={on ? { margin: '0 auto' } : { width: 10 }}><p>b</p></Card></main>;
}
`);
  assert.deepEqual(style('cardStyle'), { display: 'flex', flexDirection: 'column', padding: 0, opacity: 1 });
  // in the one world only the margin is said, in the other only the width
  assert.deepEqual(style('cardStyleOn'), { marginVertical: 0, marginHorizontal: 'auto' });
  assert.deepEqual(style('cardStyleNotOn'), { width: 10 });
});

test('an object without a type is one when an element reads it as the app runs', async () => {
  const { code, diagnostics } = await looked(`const sizes = { small: { padding: '2px 6px', display: 'flex' }, large: { padding: '6px 14px', display: 'flex' } };
const theme = { box: { margin: '1rem' }, colors: { primary: '#ffffff', width: '3rem' } };
function pick(names: string[], count: number) { return names[count] === 'x' ? { gap: '1rem', display: 'grid' } : { gap: '4px', width: count }; }
export function List({ names, count }: { names: string[]; count: number }) {
  return <ul title={theme.colors.width} style={{ ...theme.box, ...pick(names, count) }}><li>{theme.colors.width}</li>{names.map((name) => <li key={name} style={sizes[name as keyof typeof sizes]}>{name}</li>)}</ul>;
}
`);
  // the colours are read by nobody as a style, so they stay
  assert.match(code, /width: '3rem'/);
  assert.match(code, /\[name as keyof typeof sizes\]/);
  assert.deepEqual(said(diagnostics).filter((m) => m.startsWith('type-error')), [], code);
});

test('what a style cannot hand on is said, with the place it is written in', async () => {
  const { diagnostics, code } = await looked(`import type { CSSProperties, ReactNode } from 'react';
function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) { return <div style={style}>{children}</div>; }
export const side: CSSProperties = { float: 'left', transition: 'opacity 0.2s', cursor: 'pointer', lineHeight: 1.5, letterSpacing: '0.1em' };
export const text: CSSProperties = { fontSize: 20, lineHeight: 1.5, letterSpacing: '0.1em' };
export function Page() { return <Card style={{ '--tone': 'red', width: 4 } as CSSProperties}><p>a</p></Card>; }
`);
  const messages = diagnostics.filter((d) => d.severity === 'warning').map((d) => `${d.line} ${d.message.split(':')[0]}`).sort();
  assert.deepEqual(messages, ['3 float', '3 letter-spacing', '3 line-height', '3 transition']);
  // nobody asks for the variable, so nothing is lost with it (see look-vars.test.ts for one that somebody asks for)
  assert.match(code, /width: 4/);
  assert.doesNotMatch(code, /--tone/);
  assert.match(code, /text: TextStyle = \{\s*fontSize: 20,\s*lineHeight: 30,\s*letterSpacing: 2/);
  assert.match(code, /side: TextStyle = \{\}/);
});

test('what a shorthand sets back says nothing of its own', async () => {
  const { diagnostics } = await looked(`import type { CSSProperties } from 'react';
export const plain: CSSProperties = { background: 'red', transition: 'none', animation: 'none', order: 0 };
export function Page() { return <div style={plain} />; }
`);
  assert.deepEqual(said(diagnostics), []);
});

test('a variable of CSS that the elements of the file read is no loss', async () => {
  const { diagnostics, style } = await looked(`import type { CSSProperties } from 'react';
const vars = { '--gap': '12px' } as CSSProperties;
export function Page() { return <div style={vars}><p className="p-[var(--gap)]">a</p></div>; }
`);
  assert.deepEqual(said(diagnostics), []);
  assert.equal(style('text')?.padding, 12);
});

test('in one style what is written later wins, also over what is only known when it runs', async () => {
  const { code, style } = await looked(`import type { CSSProperties } from 'react';
export function Box({ extra, more, on }: { extra?: CSSProperties; more?: CSSProperties; on: boolean }) {
  return <div className="w-4 p-2" style={{ width: 10, opacity: 0.5, ...extra, height: 20, ...more, padding: on ? 4 : 6 }} />;
}
`);
  assert.match(code, /style=\{\[styles\.box, extra, styles\.boxOwn, more, on \? styles\.boxOwnOn : styles\.boxOwnNotOn\]\}/);
  assert.deepEqual(style('box'), { width: 10, opacity: 0.5 });
  assert.deepEqual(style('boxOwn'), { height: 20 });
  // each side by itself: `paddingTop` in `more` would win over `padding` wherever that stands
  assert.deepEqual(style('boxOwnOn'), { paddingTop: 4, paddingRight: 4, paddingBottom: 4, paddingLeft: 4 });
});

test('of a style and a spread that holds one the later one is all there is', async () => {
  const { code } = await looked(`import type { HTMLAttributes } from 'react';
export function First(props: HTMLAttributes<HTMLDivElement>) { return <div {...props} style={{ width: 10 }} />; }
export function Then(props: HTMLAttributes<HTMLDivElement>) { return <div style={{ width: 20 }} {...props} />; }
`);
  const [first = '', then = ''] = code.split('function Then');
  assert.doesNotMatch(first, /props\.style/);
  assert.match(then, /!props\.style && styles\.\w+, props\.style\]/);
});

test('a style that is handed to a component names its sides as closely as the component does', async () => {
  const card = (classes: string): string => `import type { CSSProperties, ReactNode } from 'react';
function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) { return <div className="${classes}" style={style}>{children}</div>; }
const flat: CSSProperties = { padding: 0 };
export function Page({ on }: { on: boolean }) { return <main><Card style={{ padding: 0 }}><p>a</p></Card><Card style={on ? flat : undefined}><p>b</p></Card></main>; }
`;
  assert.deepEqual((await looked(card('p-4'))).style('cardStyle'), { padding: 0 });
  assert.deepEqual((await looked(card('px-4 py-2'))).style('cardStyle'), { paddingVertical: 0, paddingHorizontal: 0 });
  const { style, code } = await looked(card('p-4 pt-1'));
  assert.deepEqual(style('cardStyle'), { paddingTop: 0, paddingHorizontal: 0, paddingBottom: 0 });
  assert.match(code, /flat: TextStyle = \{\s*paddingTop: 0,\s*paddingBottom: 0,\s*paddingHorizontal: 0/);
});

test('what a style says of text that is handed to a box reaches the words in it', async () => {
  const source = (given: string): string => `import type { CSSProperties, ReactNode } from 'react';
function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) { return <div style={style}>{children}</div>; }
function Around({ boxStyle }: { boxStyle?: CSSProperties }) { return <Card style={boxStyle}><p>a</p></Card>; }
export function Page() { return <main>${given}</main>; }
`;
  const none = await looked(source('<Around boxStyle={{ padding: 4 }} />'));
  assert.doesNotMatch(none.code, /textOf/);
  const direct = await looked(source('<Card style={{ color: \'red\' }}>b</Card>'));
  assert.match(direct.code, /<View style=\{style\}><Content style=\{textOf\(style\)\}>\{children\}<\/Content><\/View>/);
  assert.match(direct.code, /<ScopedText style=\{styles\.text\}>a<\/ScopedText>/);
  // through a component that only passes it on
  const through = await looked(source('<Around boxStyle={{ color: \'red\' }} />'));
  assert.match(through.code, /textOf\(style\)/);
});

test('that nobody in the conversion gives a component a style is told once', async () => {
  const { diagnostics } = await looked(`import type { CSSProperties, ReactNode } from 'react';
export function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) { return <div style={style}><p>{children}</p>b</div>; }
`);
  assert.deepEqual(diagnostics.filter((d) => /stay on its box/.test(d.message)).map((d) => d.severity), ['info']);
});

test('an entry that is put into a style later is one of a phone too, and its type can be written to', async () => {
  const c = await looked(`import type { CSSProperties } from 'react';
export function Glow({ tint, on, round }: { tint: string; on: boolean; round?: number }) {
  const own: CSSProperties = {};
  if (on) own.background = 'red';
  if (round !== undefined) own.borderRadius = \`\${round}px\`;
  own.boxShadow = \`0 0 4px \${tint}\`;
  own.fontSize = '1.5rem';
  if (on) own.float = 'left';
  return <div style={own}><hr/></div>;
}`);
  assert.match(c.code, /own: \{\s*-readonly \[Name in keyof TextStyle\]: TextStyle\[Name\];?\s*\} = \{\}/);
  assert.match(c.code, /own\.borderRadius = round;/);
  assert.match(c.code, /own\.boxShadow = cssShadow\(`0 0 4px \$\{tint\}`\)/);
  assert.match(c.code, /own\.fontSize = 24;/);
  assert.match(c.code, /backgroundColor: '#ff0000'/);
  assert.ok(!c.code.includes('float'), c.code);
  assert.deepEqual(c.said('native-style').length, 1);
});

test('one entry of a style that others give is asked for in the list it may be', async () => {
  const c = await looked(`import type { CSSProperties } from 'react';
export function Card({ style, fill }: { style?: CSSProperties; fill?: string }) {
  const own: CSSProperties = { color: 'red' };
  return <div style={{ backgroundColor: fill ?? style?.color ?? own.color, border: '1px solid' }}><hr/></div>;
}`);
  assert.match(c.code, /StyleSheet\.flatten\(style\)\?\.color/);
  assert.match(c.code, /\bown\.color/);
  assert.ok(!c.code.includes('flatten(own)'), c.code);
});

const built = (lines: string, box = '<div style={own}><hr/></div>'): string => `import type { CSSProperties } from 'react';
export function App({ w, c, on, list }: { w: number; c: string; on: boolean; list: number[] }) {
  ${lines}
  return ${box};
}`;

test('an entry that needs another one is worked out with all that is in the style by then', needsKit, async () => {
  const props = { w: 6, c: '#00f', on: true, list: [1] };
  const border = await shown(built("const own: CSSProperties = {}; own.borderStyle = 'solid'; own.borderWidth = w; own.borderColor = c;", '<div style={own}>box</div>'), { props });
  const { borderStyle, borderWidth, borderColor, borderLeftWidth } = border.look('box');
  assert.deepEqual([borderStyle, borderWidth, borderColor, borderLeftWidth], ['solid', 6, '#00f', undefined]);
  const placed = await shown(built("const own: CSSProperties = {}; own.position = 'absolute'; own.top = w; own.left = '1rem';", '<div style={own}>box</div>'), { props });
  assert.deepEqual([placed.look('box').position, placed.look('box').top, placed.look('box').left], ['absolute', 6, 16]);
  // apart from each other, with something in between
  const apart = await shown(built("const own: CSSProperties = { borderWidth: w }; own.top = 4; const more = w * 2; own.position = 'absolute'; own.borderStyle = 'dashed'; own.opacity = more / 100;", '<div style={own}>box</div>'), { props });
  assert.deepEqual([apart.look('box').top, apart.look('box').borderWidth, apart.look('box').borderStyle, apart.look('box').opacity], [4, 6, 'dashed', 0.12]);
  assert.deepEqual([border.said, placed.said, apart.said], [[], [], []]);
});

test('a shorthand after a side takes its place, and one before it does not', needsKit, async () => {
  const lines = 'const own: CSSProperties = { height: 40 }; own.paddingLeft = 32; own.marginTop = 20; own.borderTopLeftRadius = 9; if (on) { own.padding = 8; own.margin = 0; own.borderRadius = w; }';
  const sides = (look: Record<string, unknown>): unknown[] => [look.paddingLeft ?? look.paddingHorizontal ?? look.padding, look.marginTop ?? look.marginVertical ?? look.margin, look.borderTopLeftRadius ?? look.borderRadius];
  const on = await shown(built(lines, '<div style={own}>box</div>'), { props: { w: 3, on: true } });
  assert.deepEqual(sides(on.look('box')), [8, 0, 3]);
  const off = await shown(built(lines, '<div style={own}>box</div>'), { props: { w: 3, on: false } });
  assert.deepEqual(sides(off.look('box')), [32, 20, 9]);
  // a side that may be there goes as well
  const maybe = await shown(built('const own: CSSProperties = {}; if (on) own.paddingLeft = 32; own.padding = 8;', '<div style={own}>box</div>'), { props: { on: true } });
  assert.equal(sides(maybe.look('box'))[0], 8);
  // a key keeps its place in an object, so React sets the side last
  const kept = await shown(built('const own: CSSProperties = { padding: 1 }; own.paddingLeft = 32; own.padding = 8;', '<div style={own}>box</div>'), { props: {} });
  assert.equal(sides(kept.look('box'))[0], 32);
  assert.deepEqual([on.said, maybe.said, kept.said], [[], [], []]);
});

test('an entry whose meaning hangs on one that is only there at times is told', async () => {
  const c = await looked(built("const own: CSSProperties = {}; if (on) own.display = 'flex'; own.flexDirection = 'column'; if (on) own.position = 'absolute'; own.top = w;"));
  assert.deepEqual(c.said('native-style'), []);
  // the line comes after the style of the border at times only: 0 without it, 3 with it
  const lost = await looked(built("const own: CSSProperties = { borderStyle: 'none' }; if (on) own.borderStyle = 'solid'; own.borderWidth = 3; for (const n of list) own.width = n;"));
  assert.deepEqual(said(lost.diagnostics).map((message) => message.split(':')[0]), ['native-style own.borderWidth']);
  // and a value that is written once more has to be what it was
  const moved = await looked(built("let size = w; const own: CSSProperties = {}; own.borderStyle = 'none'; own.borderWidth = size; size = 9; own.borderStyle = 'solid';"));
  assert.deepEqual(said(moved.diagnostics).map((message) => message.split(':')[0]), ['native-style own.borderStyle']);
});

test('the words in a box take the colour and the size over that are put into its style later', needsKit, async () => {
  const page = await shown(built('const own: CSSProperties = {}; own.color = c; own.fontSize = 30;', '<div style={own}><p>a</p></div>'), { props: { c: '#ff0000' } });
  assert.deepEqual([page.look('a').color, page.look('a').fontSize], ['#ff0000', 30]);
});

test('a component gets the style its author keeps, so one in memo is not drawn again', needsKit, async () => {
  const app = (style: string): string => `import { memo, useEffect, useMemo, useState } from 'react';
let n = 0;
const Kid = memo(function Kid({ style }: { style: React.CSSProperties }) { n++; return <p style={style}>{'n' + n}</p>; });
export function App({ r }: { r: number }) {
  const [t, set] = useState(0);
  useEffect(() => { set(1); }, []);
  const s = useMemo<React.CSSProperties>(() => (${style}), [r]);
  return <div><Kid style={s} /><span>{t}</span></div>;
}`;
  const kept = await shown(app('{ padding: `${r}px 1rem`, transform: `rotate(${r}deg)` }'), { props: { r: 3 } });
  assert.match(kept.code, /<Kid style=\{s\}/);
  assert.equal(kept.look('n1').paddingVertical, 3);
  assert.deepEqual(kept.look('n1').transform, [{ rotate: '3deg' }]);
  // the list of what it hangs on does not name the size of the window
  const window = await shown(app("{ width: '50vw' }"), { props: { r: 3 } });
  assert.doesNotMatch(window.code, /<Kid style=\{s\}/);
});
