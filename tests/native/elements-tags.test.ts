import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { HTML_TAGS } from '../../src/targets/native/elements/tags.js';
import { converted } from './converted.js';
import { needsKit, shown } from './shown.js';

test('a table is rows of cells with the roles of a table', async () => {
  const c = await converted(`
export function A({ rows }: { rows: string[] }) {
  return (
    <table>
      <caption>Orders</caption>
      <colgroup><col width="20" /></colgroup>
      <thead><tr><th scope="col">Id</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r}><th scope="row">{r}</th><td>{r}</td></tr>)}</tbody>
    </table>
  );
}`);
  c.is('A', `<View role="table">
    <Text>Orders</Text>
    <Cols><Col width="20" /></Cols>
    <View role="rowgroup"><View role="row"><View role="columnheader"><Text>Id</Text></View></View></View>
    <View role="rowgroup">{rows.map((r) => <View key={r} role="row"><View role="rowheader"><Text>{r}</Text></View><View role="cell"><Text>{r}</Text></View></View>)}</View>
  </View>`);
  assert.deepEqual(c.said('native-table'), []);
});

test('video, audio and frames are their Expo parts, with the file a phone plays', async () => {
  const c = await converted(`
export function A() { return <video controls poster="/p.png"><source src="/a.webm" type="video/webm" /><source src="/a.mp4" type="video/mp4" /></video>; }
export function B() { return <audio src="/a.mp3" />; }
export function C() { return <iframe src="https://a.dev" title="Map" />; }
export function D({ html }: { html: string }) { return <div dangerouslySetInnerHTML={{ __html: html }} />; }`);
  c.is('A', '<Video controls poster="/p.png" src="/a.mp4"/>');
  c.is('B', '<Audio src="/a.mp3"/>');
  c.is('C', '<Frame src="https://a.dev" title="Map"/>');
  c.is('D', '<Html html={html}/>');
  assert.deepEqual(c.said('native-html'), ['warning 5']);
});

test('what no phone has is reported where it is written, once', async () => {
  const c = await converted(`
export function A() {
  return (
    <div>
      <my-chart data-x="1">Fallback</my-chart>
      <object data="a.pdf" type="application/pdf" />
    </div>
  );
}`);
  c.is('A', '<View><View><Text>Fallback</Text></View><View/></View>');
  assert.deepEqual(c.diagnostics.map((d) => `${d.severity} ${d.line}`), ['error 5', 'error 6']);
  assert.match(c.diagnostics[0]?.message ?? '', /^<my-chart> is a custom element/);
});

test('details opens and closes, and its summary keeps its triangle unless it is laid out as a row', async () => {
  const c = await converted(`
export function A({ open }: { open: boolean }) { return <details open={open}><summary>More</summary><p>Text</p></details>; }
export function B() { return <details><summary className="flex">More</summary><p>Text</p></details>; }`);
  c.is('A', '<Details open={open}><Summary marker>More</Summary><Text>Text</Text></Details>');
  c.is('B', '<Details><Summary className="flex">More</Summary><Text>Text</Text></Details>');
});

test('an SVG has real props: names, sizes in em, what it refers to by id', async () => {
  const c = await converted(`
export function A() {
  return (
    <svg width="1.5em" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="g"><stop offset="0" stopColor="red" /><stop offset="1" /></linearGradient><clipPath id="c"><rect width="4" height="4" /></clipPath></defs>
      <path d="M0 0h4" fill="url(#g)" clipPath="url(#c)" pathLength={1} />
      <use xlinkHref="#c" />
      <text x="1" y="2"><tspan>A</tspan></text>
    </svg>
  );
}`.replace('stroke-width', 'strokeWidth'));
  c.is('A', `<Svg width={24} height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <Defs><LinearGradient id="g"><Stop offset="0" stopColor="red"/><Stop offset="1"/></LinearGradient><ClipPath id="c"><Rect width="4" height="4"/></ClipPath></Defs>
    <MeasuredLine as={Path} d="M0 0h4" fill="url(#g)" clipPath="url(#c)" pathLength={1}/>
    <Use href="#c"/>
    <SvgText x="1" y="2"><TSpan>A</TSpan></SvgText>
  </Svg>`);
  assert.deepEqual(c.said('native-svg'), []);
});

test('words in a drawing are left out, as a browser draws none and a phone stops at them', async () => {
  const c = await converted(`
import type { ReactNode } from 'react';
export function A({ n, on, children, label }: { n: number; on: boolean; children: ReactNode; label: string }) {
  return (
    <svg>
      {n && <path d="M0 0" />}
      {on && <path d="M1 0" />}
      {on ? <g>{children}</g> : 'none'}
      <text>{n} of <tspan>{label}</tspan></text>
      <foreignObject>Hello <b>you</b></foreignObject>
    </svg>
  );
}`);
  c.is('A', `<Svg>
    {!!n && <Path d="M0 0"/>}
    {on && <Path d="M1 0"/>}
    {on ? <G>{drawn(children)}</G> : null}
    <SvgText>{n} of <TSpan>{label}</TSpan></SvgText>
    <ForeignObject><Text>Hello <Text>you</Text></Text></ForeignObject>
  </Svg>`);
});

test('the stops of a gradient are a list of elements, which is what react-native-svg reads', async () => {
  const c = await converted(`
export function A({ on, stops }: { on: boolean; stops: string[] }) {
  return (
    <svg>
      <linearGradient id="two"><stop offset="0" /><stop offset="1" /></linearGradient>
      <linearGradient id="one"><stop offset="0" stopColor="currentColor" /></linearGradient>
      <linearGradient id="list">{stops.map((s) => <stop key={s} stopColor={s} />)}</linearGradient>
      <radialGradient id="some"><stop offset="0" />{on && <stop offset="1" />}</radialGradient>
    </svg>
  );
}`);
  // a false or a fragment among them stops the app, so those go through a helper; a prop has its name here
  c.is('A', `<Svg>
    <LinearGradient id="two"><Stop offset="0"/><Stop offset="1"/></LinearGradient>
    <LinearGradient id="one">{nativeStops(<Stop offset="0" stopColor="currentColor"/>)}</LinearGradient>
    <LinearGradient id="list">{stops.map((s) => <Stop key={s} stopColor={s}/>)}</LinearGradient>
    <RadialGradient id="some">{nativeStops(<><Stop offset="0"/>{on && <Stop offset="1"/>}</>)}</RadialGradient>
  </Svg>`);
  // the look pass writes the colour of the text around in the place of `currentColor`
  assert.deepEqual(c.said('native-svg'), []);
});

test('an icon that hands on its props still does, and what comes after the spread wins', async () => {
  const c = await converted(`
import type { SVGProps } from 'react';
export function A(props: SVGProps<SVGSVGElement>) {
  return <svg width="1em" viewBox="0 0 24 24" {...props} fill="none" onClick={() => {}}><path {...{ d: 'M0 0' }} strokeWidth={2} /></svg>;
}`);
  c.is('A', '<Svg width={16} viewBox="0 0 24 24" {...svgProps(props)} fill="none" onPress={() => {}}><Path {...shapeProps({ d: \'M0 0\' })} strokeWidth={2}/></Svg>');
  assert.match(c.code, /A\(props: WithRef<SvgAttributes>\)/);
});

test('an SVG with a name is a picture for a screen reader; one without says nothing', async () => {
  const c = await converted(`
export function Label() { return <svg viewBox="0 0 1 1" aria-label="Star" />; }
export function Title() { return <svg viewBox="0 0 1 1"><title>Star</title></svg>; }
export function Pointed() { return <svg viewBox="0 0 1 1" aria-labelledby="s"><title id="s">Star</title></svg>; }
export function Hidden() { return <svg viewBox="0 0 1 1" aria-hidden="true"><title>Star</title></svg>; }
export function Sometimes({ name }: { name?: string }) { return <svg viewBox="0 0 1 1" aria-hidden={!name} aria-label={name} />; }
export function Titled({ title, titleId }: { title?: string; titleId?: string }) { return <svg viewBox="0 0 1 1" aria-labelledby={titleId}>{title ? <title id={titleId}>{title}</title> : null}<path d="M0 0" /></svg>; }
export function Decoration() { return <svg viewBox="0 0 1 1" role="presentation"><title>Star</title></svg>; }`);
  const star = '<Svg viewBox="0 0 1 1" accessible role="img" accessibilityLabel="Star"/>';
  c.is('Label', star);
  c.is('Title', star);
  c.is('Pointed', star);
  c.is('Hidden', '<Svg viewBox="0 0 1 1"/>');
  c.is('Sometimes', '<Svg viewBox="0 0 1 1" accessible={!!name} role="img" accessibilityLabel={name}/>');
  c.is('Titled', '<Svg viewBox="0 0 1 1" accessible={!!title} role="img" accessibilityLabel={title || undefined}><Path d="M0 0"/></Svg>');
  c.is('Decoration', '<Svg viewBox="0 0 1 1"/>');
});

test('names, states and news reach the screen readers of both phones', async () => {
  const c = await converted(`
import { useId } from 'react';
export function Section({ title }: { title: string }) { const id = useId(); return <section aria-labelledby={id}><h2 id={id}>{title}</h2></section>; }
export function Named({ wrong }: { wrong: boolean }) { return <div><input aria-describedby="why" />{wrong && <p id="why">Too short</p>}{wrong ? null : <p id="fine">Fine</p>}<input aria-describedby={wrong ? 'why' : 'fine'} /></div>; }
export function Outside({ id }: { id: string }) { return <div role="dialog" aria-labelledby={id} />; }
export function Bar({ now }: { now: number }) { return <div role="progressbar" aria-valuenow={now} aria-valuemin="0" />; }
export function Alert({ error }: { error?: string }) { return <div>{error && <p role="alert">{error}</p>}</div>; }
export function Polite({ left }: { left: number }) { return <div aria-live="polite">{left} left</div>; }
export function Off({ left }: { left: number }) { return <div role="status" aria-live="off">{left} left</div>; }
export function Sum({ left }: { left: number }) { return <output>{left} left</output>; }
export function Tab({ on }: { on: boolean }) { return <div role="tab" aria-selected={on} aria-controls="p" />; }
export function Link() { return <a href="/a" aria-current="page">A</a>; }`);
  // iOS takes no name from another element, so the words are the name
  c.is('Section', '<View role="region" aria-label={title}><Text role="heading" id={id}>{title}</Text></View>');
  c.is('Outside', '<View role="dialog" aria-labelledby={id}/>');
  assert.deepEqual(c.said('native-labelledby'), ['info 5']);
  // the words of an element that is only there at times are read at those times
  c.is('Named', `<View><TextField aria-description={wrong ? 'Too short' : undefined}/>{wrong && <Text id="why">Too short</Text>}{wrong ? null : <Text id="fine">Fine</Text>}<TextField aria-description={wrong ? 'Too short' : 'Fine'}/></View>`);
  c.is('Bar', '<View role="progressbar" aria-valuenow={now} aria-valuemin={0} accessible/>');
  // iOS has no live regions, so the ref reads the words out
  c.is('Alert', `<View>{error && <Text role="alert" aria-live="assertive" ref={readOut('assertive')}>{error}</Text>}</View>`);
  c.is('Polite', `<Text aria-live="polite" ref={readOut('polite')}>{left} left</Text>`);
  c.is('Off', '<Text role="status" aria-live="off">{left} left</Text>');
  c.is('Sum', `<Text role="status" aria-live="polite" ref={readOut('polite')}>{left} left</Text>`);
  c.is('Tab', '<View role="tab" aria-selected={on} accessible/>');
  assert.match(c.code, /aria-selected/);
});

test('a tag chosen when it runs is one component that knows them all', async () => {
  const c = await converted(`
import type { ReactNode } from 'react';
export function A({ as: Tag = 'div', children }: { as?: 'div' | 'section'; children: ReactNode }) { return <Tag className="x">{children}</Tag>; }`);
  c.is('A', '<Element className="x" as={Tag}>{children}</Element>');
});

test('every tag React knows has a decision', () => {
  const require = createRequire(import.meta.url);
  const file = join(dirname(require.resolve('@types/react/package.json')), 'index.d.ts');
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const tags = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'IntrinsicElements') {
      for (const member of node.members) {
        const type = ts.isPropertySignature(member) && member.name && member.type?.getText(source);
        // the parts of an SVG have a table of their own
        if (type && !type.includes('SVG')) tags.add(member.name.getText(source).replace(/["']/g, ''));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(tags.size > 100, `only ${tags.size} tags read from React's types`);
  assert.deepEqual([...tags].filter((tag) => !HTML_TAGS.has(tag)), []);
});

test('an icon of a library is handed the attributes of an svg as react-native-svg takes them, and other props as they are', async () => {
  const c = await converted(`import { forwardRef, type ComponentProps, type SVGProps } from 'react';
import { Loader, type LucideProps } from 'lucide-react';
interface Own extends SVGProps<SVGSVGElement> { label: string }
export function A({ label, ...props }: Own) { const { title, ...rest } = props; return <Loader aria-label={label} {...rest} />; }
export const B = forwardRef<SVGSVGElement, ComponentProps<'svg'>>((props, ref) => <Loader ref={ref} {...props} />);
export function C(props: LucideProps) { return <Loader {...props} />; }
function Mine(props: ComponentProps<'svg'>) { return <svg {...props} />; }
export function D(props: ComponentProps<'svg'>) { return <Mine {...props} />; }
`);
  assert.match(c.code, /<Loader aria-label=\{label\} \{\.\.\.svgProps\(rest\)\} \/>/);
  assert.match(c.code, /<Loader ref=\{ref\} \{\.\.\.svgProps\(props\)\} \/>/);
  c.is('C', '<Loader {...props} />');
  c.is('D', '<Mine {...props} />');
});

test('a player tells the time and the length of what it plays, and its handlers get the element', needsKit, async () => {
  const app = await shown(`
import { useRef, useState } from 'react';
export function App() {
  const audio = useRef<HTMLAudioElement>(null);
  const [at, setAt] = useState(0);
  const [quiet, setQuiet] = useState('');
  const [said, say] = useState('');
  return (
    <div>
      <audio ref={audio} src="https://example.com/a.mp3" onPlay={(e) => say(e.type + ' of ' + e.currentTarget.duration)} onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setAt(e.currentTarget.duration)} onVolumeChange={() => setQuiet('changed')} />
      <button onClick={() => void audio.current?.play()}>Play</button>
      <p>{said}</p><p>{at} s</p><p>{quiet}</p>
    </div>
  );
}`);
  assert.deepEqual(app.said, []);
  await app.screen.press('Play');
  assert.match(app.screen.text(), /play of 60/);
  assert.deepEqual(app.screen.log, []);
});
