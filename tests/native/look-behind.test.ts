import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { NATIVE_PASSES } from '../../src/targets/native/passes.js';
import { needsKit } from '../native.js';
import { throughPasses } from './passes.js';

/** Components that are drawn by another name than their own: what stands around them reaches their text all the same. */

async function coloursOf(files: Record<string, string>, texts: readonly string[]): Promise<{ colours: unknown[]; said: string[] }> {
  const out = await throughPasses(files, NATIVE_PASSES);
  const screen = await render(out.files, { entry: 'app.tsx', component: 'App' });
  await screen.advance(50);
  // the text may stand in another Text, whose style it takes over on a phone
  const colourOf = (text: string): unknown => screen.findAll({ text }).map((e) => (e.style as { color?: unknown }).color).filter((c) => c !== undefined).at(-1);
  return { colours: texts.map(colourOf), said: out.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`) };
}

test('an icon out of a list, a component out of a table and one that is handed over take the colour around them', needsKit, async () => {
  const out = await throughPasses({
    'app.tsx': `import type { ComponentType } from 'react';
function Bell() { return <svg width="16" height="16" viewBox="0 0 10 10" stroke="currentColor"><path d="M9" /></svg>; }
function Tag() { return <span>tag</span>; }
function Dot() { return <span>dot</span>; }
const items = [{ icon: Bell, label: 'x' }];
const kinds: Record<string, ComponentType> = { tag: Tag };
function Slot({ as: As }: { as: ComponentType }) { return <div><As /></div>; }
export function App({ kind = 'tag' }: { kind?: string }) {
  const Kind = kinds[kind]!;
  return <div>
    <button className="bg-black text-white">{items.map(({ icon: Icon, label }) => <Icon key={label} />)}</button>
    <nav className="text-[#445566]">{items.map((item) => <item.icon key={item.label} />)}</nav>
    <p className="text-[#778899] text-xl"><Kind /></p>
    <section className="text-[#aabbcc]"><Slot as={Dot} /></section>
  </div>;
}
`,
  }, NATIVE_PASSES);
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info'), []);
  const screen = await render(out.files, { entry: 'app.tsx', component: 'App' });
  const icons = screen.findAll({}).filter((e) => /^(?:RNSVG)?Svg(?:View)?$/.test(e.type)).map((e) => (e.style as { color?: unknown } | undefined)?.color ?? e.props['color']);
  assert.deepEqual(icons, ['#ffffff', '#445566']);
  const [tag, dot] = ['tag', 'dot'].map((text) => screen.findAll({ text }).find((e) => e.type === 'Text')?.style as { color?: unknown; fontSize?: unknown });
  assert.deepEqual([tag?.color, tag?.fontSize, dot?.color], ['#778899', 20, '#aabbcc']);
});

test('so do the parts of a component, one that a function puts a frame around, a class, and one that is loaded later', needsKit, async () => {
  const { colours, said } = await coloursOf({
    'app.tsx': `import { Component, type ComponentType, type ReactNode } from 'react';
import * as Marks from './marks';
function Title({ children }: { children: ReactNode }) { return <h3>{children}</h3>; }
const Card = Object.assign(function Card({ children }: { children: ReactNode }) { return <div className="text-[#010101]">{children}</div>; }, { Title });
function Foot() { return <span>foot</span>; }
function Panel({ children }: { children: ReactNode }) { return <div className="text-[#020202]">{children}</div>; }
Panel.Foot = Foot;
function withFrame<P extends object>(Inner: ComponentType<P>) { return function Framed(props: P) { return <div className="text-[#030303]"><Inner {...props} /></div>; }; }
function Base({ word }: { word: string }) { return <span>{word}</span>; }
const Framed = withFrame(Base);
class Old extends Component<{ word: string }> { render() { return <span>{this.props.word}</span>; } }
function Loud({ children }: { children: ReactNode }) { return <strong className="text-[#040404]">{children}</strong>; }
function Quiet({ children }: { children: ReactNode }) { return <em>{children}</em>; }
export function App({ loud = true }: { loud?: boolean }) {
  const Voice = loud ? Loud : Quiet;
  return <main>
    <Card><Card.Title>title</Card.Title></Card>
    <Panel><Panel.Foot /></Panel>
    <Framed word="framed" />
    <div className="text-[#050505]"><Old word="old" /></div>
    <Voice><span>voice</span></Voice>
    <div className="text-[#060606]"><Marks.One /></div>
  </main>;
}
`,
    'marks.tsx': 'export function One() { return <span>one</span>; }',
  }, ['title', 'foot', 'framed', 'old', 'voice', 'one']);
  assert.deepEqual(said, []);
  assert.deepEqual(colours, ['#010101', '#020202', '#030303', '#050505', '#040404', '#060606']);
});

test('a style a function makes takes over what is around where it says inherit', needsKit, async () => {
  const { colours, said } = await coloursOf({
    'app.tsx': `import { useMemo, type CSSProperties } from 'react';
const makeStyles = (tone: string) => ({
  card: { color: tone, fontWeight: 600 } satisfies CSSProperties,
  plain: { color: 'inherit', background: 'none', border: 'none' } satisfies CSSProperties,
  own: { color: '#020202' } satisfies CSSProperties,
});
function Chip({ style, children }: { style?: CSSProperties; children: string }) { return <button style={style}>{children}</button>; }
export function App() {
  const s = useMemo(() => makeStyles('#010101'), []);
  return <div style={s.card}><p>card</p><button style={s.plain}>plain</button><button style={s.own}>own</button><Chip style={s.plain}>chip</Chip><button>bare</button></div>;
}
`,
  }, ['card', 'plain', 'own', 'chip', 'bare']);
  assert.deepEqual(said, []);
  assert.deepEqual(colours, ['#010101', '#010101', '#020202', '#010101', '#000000']);
});
