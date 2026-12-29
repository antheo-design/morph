import assert from 'node:assert/strict';
import test from 'node:test';
import { needsKit, shown, type Shown } from './shown.js';
import type { NativeElement } from '../../src/native-check/render/index.js';

/** Text whose look depends on what is around it when the app runs: sizes in em, elements of any tag, elements handed on. */

const looksOf = ({ look }: Shown, words: readonly string[], names: readonly string[]): unknown[] => words.map((word) => names.map((name) => look(word)[name]));

test('a size in em is a share of the size another component says, by a tag as well as by a style', needsKit, async () => {
  const card = await shown(`import type { ReactNode } from 'react';
function Card({ children, big }: { children: ReactNode; big?: boolean }) { return <section style={{ fontSize: big ? 30 : 10 }}>{children}</section>; }
export function App({ big }: { big?: boolean }) {
  return <Card big={big}><h2>title</h2><p>m<sup>two</sup></p><p style={{ fontSize: '0.9em' }}>small <b style={{ fontSize: '50%' }}>half</b></p><p style={{ fontSize: 20 }}>own <small style={{ fontSize: '0.5em' }}>known</small></p></Card>;
}
`, { props: { big: true } });
  assert.deepEqual(card.said, []);
  assert.deepEqual(looksOf(card, ['title', 'two', 'small half', 'half', 'known'], ['fontSize']), [[45], [25], [27], [13.5], [10]]);
  assert.equal(card.look('title')['fontWeight'], '700');
});

test('so is code in a card whose text is small, and a box in em that hands its text on', needsKit, async () => {
  const card = await shown(`import type { ReactNode } from 'react';
function Card({ children }: { children: ReactNode }) { return <div className="text-sm">{children}</div>; }
function Word({ children }: { children: string }) { return <span>{children}</span>; }
export function App() {
  return <Card><code>npm i</code><div className="text-[0.5em]"><Word>half</Word><p className="text-[2em]">whole</p></div></Card>;
}
`);
  assert.deepEqual(card.said, []);
  assert.deepEqual(looksOf(card, ['npm i', 'half', 'whole'], ['fontSize']), [[14], [7], [14]]);
});

test('markup put among large words is measured in those', needsKit, async () => {
  const price = await shown(`import type { ReactNode } from 'react';
function Price({ value }: { value: ReactNode }) { return <div><span className="text-[40px] font-bold">{value}</span></div>; }
export function App() { return <Price value={<>12<sup>99</sup></>} />; }
`);
  assert.deepEqual(price.said, []);
  assert.equal(price.look('99')['fontSize'], 30);
});

test('an element whose tag is a value looks like that tag, and like what the page says of it', needsKit, async () => {
  const source = `import type { ReactNode } from 'react';
import './page.css';
function Heading({ level = 2, children }: { level?: 1 | 2 | 3; children: ReactNode }) {
  const Tag = \`h\${level}\` as const;
  return <Tag className="title">{children}</Tag>;
}
export function App() { return <main className="page"><Heading level={1}>one</Heading><Heading>two</Heading><Heading level={3}>three</Heading></main>; }
`;
  const page = await shown({ 'src.tsx': source, 'page.css': '.page { color: #010203; font-size: 20px } h1, h2 { margin: 0; font-weight: 500 } .page h2 { color: #040506 } .title { letter-spacing: 1px }' });
  assert.deepEqual(page.said, []);
  assert.deepEqual(looksOf(page, ['one', 'two', 'three'], ['color', 'fontSize', 'fontWeight', 'letterSpacing', 'marginTop']), [
    ['#010203', 40, '500', 1, undefined],
    ['#040506', 30, '500', 1, undefined],
    ['#010203', 23.4, '700', 1, 23.4],
  ]);
});

test('with Tailwind a heading of any level has the look of its classes, and strong is bold', needsKit, async () => {
  const page = await shown(`import type { ElementType, ReactNode } from 'react';
function Words({ as, className = '', children }: { as?: ElementType; className?: string; children: ReactNode }) {
  const Tag: ElementType = as ?? 'span';
  return <Tag className={className}>{children}</Tag>;
}
export function App() { return <div className="text-[#010203]"><Words as="h2" className="text-xl">title</Words><Words as="p" className="text-sm">sent to <Words as="strong">ada</Words></Words></div>; }
`);
  assert.deepEqual(page.said, []);
  assert.deepEqual(looksOf(page, ['title', 'sent to ada', 'ada'], ['color', 'fontSize', 'fontWeight']), [['#010203', 20, undefined], ['#010203', 14, undefined], ['#010203', 14, '700']]);
});

test('an element that is copied into a list has the text style of the list', needsKit, async () => {
  const crumbs = await shown(`import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
function Crumb({ current, children }: { current?: boolean; children: ReactNode }) { return <a href="https://x.example" className={current ? 'font-bold' : ''}>{children}</a>; }
function Crumbs({ children }: { children: ReactNode }) {
  const items = Children.toArray(children).filter(isValidElement) as ReactElement<{ current?: boolean }>[];
  return <ol className="text-sm text-[#010203]">{items.map((item, i) => <li key={i}>{cloneElement(item, { current: i === items.length - 1 })}</li>)}</ol>;
}
export function App() { return <Crumbs><Crumb>shop</Crumb><Crumb>shoes</Crumb></Crumbs>; }
`);
  assert.deepEqual(crumbs.said, []);
  assert.deepEqual(looksOf(crumbs, ['shop', 'shoes'], ['color', 'fontSize', 'fontWeight']), [['#010203', 14, undefined], ['#010203', 14, '700']]);
});

test('a style out of a hook gives the words of a box what its type says it may', needsKit, async () => {
  const card = await shown(`import { createContext, useContext, useMemo, type CSSProperties, type ReactNode } from 'react';
const Theme = createContext({ ink: '#010203', size: 15 });
type Sheet = Record<string, CSSProperties>;
function useStyles<S extends Sheet>(make: (theme: { ink: string; size: number }) => S): S { const theme = useContext(Theme); return useMemo(() => make(theme), [make, theme]); }
const sheet = (theme: { ink: string; size: number }) => ({ card: { color: theme.ink, padding: 8 }, title: { fontSize: theme.size, fontWeight: 600 } }) satisfies Sheet;
function Note({ children }: { children: ReactNode }) { return <em>{children}</em>; }
export function App() { const s = useStyles(sheet); return <div style={s.card}><div style={s.title}>title</div><Note>note</Note></div>; }
`);
  assert.deepEqual(card.said, []);
  assert.deepEqual(looksOf(card, ['title', 'note'], ['color', 'fontSize', 'fontWeight']), [['#010203', 15, '600'], ['#010203', 16, undefined]]);
});

test('a rule for a tag in a class reaches the elements other components put there', needsKit, async () => {
  const card = await shown({
    'src.tsx': `import type { ReactNode } from 'react';
import './card.css';
function Card({ children, featured }: { children: ReactNode; featured?: boolean }) { return <div className={featured ? 'card featured' : 'card'}>{children}</div>; }
function Body() { return <p>body</p>; }
export function App() { return <Card featured><Body /></Card>; }
`,
    'card.css': '.card { font-size: 14px } .card p { color: #010203 } .card.featured p { color: #040506 }',
  });
  assert.deepEqual(card.said, []);
  assert.deepEqual(looksOf(card, ['body'], ['color', 'fontSize']), [['#040506', 14]]);
});

test('a rule for a tag asks nothing impossible of an element that is a slot or a button', needsKit, async () => {
  const page = await shown({
    'src.tsx': `import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import './a.css';
function Btn({ asChild = false, ...rest }: ComponentProps<'button'> & { asChild?: boolean }) { const Comp = asChild ? Slot.Root : 'button'; return <Comp data-slot="button" {...rest} />; }
export function App() { return <div className="bar"><Btn>one</Btn><Btn asChild><a href="https://x.example">two</a></Btn></div>; }`,
    'a.css': '.bar { font-size: 14px } .bar button { height: 30px } .bar h2 { height: 50px } .bar a { height: 40px }',
  });
  assert.deepEqual(page.said, []);
  assert.deepEqual(['one'].map((words) => page.screen.get(words).style.height), [30]);
});

test('a peer that stands before a component in no place of it is asked nothing of', needsKit, async () => {
  const label = `import type { ComponentProps } from 'react';
export function Label(props: ComponentProps<'label'>) { return <label className="text-sm peer-disabled:opacity-50" {...props} />; }`;
  const alone = await shown({ 'src.tsx': `import { Label } from './label';\nexport function App() { return <div><Label htmlFor="a">name</Label><input id="a" /></div>; }`, 'label.tsx': label });
  assert.deepEqual(alone.said, []);
  const after = await shown({ 'src.tsx': `import { Label } from './label';\nexport function App() { return <div><input id="a" disabled className="peer" /><Label htmlFor="a">name</Label></div>; }`, 'label.tsx': label });
  assert.deepEqual(after.said, []);
  const holds = (one: NativeElement): NativeElement[] => [one, ...one.children.flatMap((child) => (typeof child === 'string' ? [] : holds(child)))];
  const faded = after.screen.tree().flatMap(holds).filter((one) => one.style.opacity === 0.5);
  assert.deepEqual(faded.map((one) => one.text), ['name']);
});
