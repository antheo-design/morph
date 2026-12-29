import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { generate, parseSource } from '../../src/analyzer/parse.js';
import { checkNative } from '../../src/native-check/index.js';
import { render } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { converted } from './converted.js';

/** The type of the first parameter of every function of a file, and what every type name stands for, on one line each. */
function typesOf(code: string): Record<string, string> {
  const found: Record<string, string> = {};
  const line = (node: t.Node): string => generate(node, { compact: true, jsescOption: { quotes: 'single' } }).code;
  t.traverseFast(parseSource(code, 'actual.tsx').program, (node) => {
    if (t.isTSTypeAliasDeclaration(node)) found[node.id.name] = line(node.typeAnnotation);
    if (t.isTSInterfaceDeclaration(node)) found[node.id.name] = (node.extends ?? []).map(line).join(',');
    const [param] = t.isFunctionDeclaration(node) ? node.params : [];
    if (t.isFunctionDeclaration(node) && node.id && (t.isIdentifier(param) || t.isObjectPattern(param)) && t.isTSTypeAnnotation(param.typeAnnotation)) found[node.id.name] = line(param.typeAnnotation.typeAnnotation);
  });
  return found;
}

test('the attributes of an element are what a phone takes for it, and the props of the component keep their names', async () => {
  const c = await converted(`
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ComponentProps, ComponentPropsWithoutRef, HTMLAttributes, InputHTMLAttributes, SVGProps, TdHTMLAttributes } from 'react';
import * as React from 'react';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { size?: 'sm' | 'md' }
export type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { label: string };
export function Button({ size, onClick, children, ...rest }: ButtonProps) { return <button data-size={size} onClick={onClick} {...rest}>{children}</button>; }
export function Field({ label, ...rest }: FieldProps) { return <label>{label}<input {...rest} /></label>; }
export function Card(props: ComponentPropsWithoutRef<'div'>) { return <div {...props} />; }
export function Whole(props: ComponentProps<'div'>) { return <div {...props} />; }
export function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) { return <a {...props} />; }
export function Td(props: TdHTMLAttributes<HTMLTableCellElement>) { return <td {...props} />; }
export function Part(props: HTMLAttributes<HTMLSpanElement>) { return <span {...props} />; }
export function Tag(props: React.JSX.IntrinsicElements['button']) { return <button {...props} />; }
export function Icon(props: SVGProps<SVGSVGElement>) { return <svg {...props} />; }
export type Same = React.ComponentProps<typeof Button>;`);
  const types = typesOf(c.code);
  assert.deepEqual(types, {
    ButtonProps: 'ButtonAttributes',
    FieldProps: `Omit<TextFieldAttributes,'size'>&{label:string;}`,
    Button: 'ButtonProps',
    Field: 'FieldProps',
    Card: 'ElementAttributes',
    // React 19 gives a ref to a component as one of its props
    Whole: 'WithRef<ElementAttributes>',
    Link: 'LinkAttributes',
    Td: 'CellAttributes',
    Part: 'ElementAttributes',
    Tag: 'WithRef<ButtonAttributes>',
    Icon: 'WithRef<SvgAttributes>',
    // a component's own type is what it now is
    Same: 'React.ComponentProps<typeof Button>',
  });
  // a component of the file keeps its name, so the helper's gives way
  c.is('Button', '<NativeButton onClick={onClick} {...rest}>{children}</NativeButton>');
});

test('refs and events have types that are true on a phone', async () => {
  const c = await converted(`
import { useRef, type ElementRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
export function A({ inner }: { inner: RefObject<HTMLDivElement | null> }) {
  const own = useRef<ElementRef<'button'>>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') field.current?.select(); };
  const press = (e: MouseEvent<HTMLButtonElement>): void => { e.preventDefault(); own.current?.focus(); };
  return <div ref={inner}><button ref={own} onClick={press}>Go</button><input ref={field} onKeyDown={onKey} /></div>;
}`);
  assert.equal(typesOf(c.code)['A'], '{inner:RefObject<HostInstance|null>;}');
  c.does('A', `
const own = useRef<HostInstance>(null);
const field = useRef<FieldElement | null>(null);
const onKey = (e: KeyEvent<FieldElement>) => { if (e.key === 'Enter') field.current?.select(); };
const press = (e: PressEvent): void => { e.preventDefault(); own.current?.focus(); };`);
  assert.deepEqual(c.diagnostics.map((d) => d.code), []);
});

test('a ref on a box that scrolls holds a ScrollView, and one on a box beside it does not', async () => {
  const c = await converted(`
import { forwardRef, useRef, type Ref, type RefObject } from 'react';
export function Log({ end }: { end: RefObject<HTMLDivElement | null> }) {
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  return <div ref={scroller} className="h-40 overflow-y-auto"><div ref={box}>a</div><div ref={end} /></div>;
}
export const Pane = forwardRef<HTMLDivElement, { name: string }>(({ name }, ref) => <div ref={ref} className="h-40 overflow-y-auto">{name}</div>);
export const Panel = forwardRef<HTMLDivElement, { name: string }>(({ name }, ref) => <div ref={ref}>{name}</div>);
export function Side({ name }: { name: string }, ref: Ref<HTMLDivElement>) { return <div ref={ref} className="h-40 overflow-y-auto">{name}</div>; }`);
  assert.match(c.code, /scroller = useRef<ScrollViewInstance>\(null\)/);
  assert.match(c.code, /box = useRef<HostInstance>\(null\)/);
  assert.match(c.code, /end: RefObject<HostInstance \| null>/);
  assert.match(c.code, /Pane = forwardRef<\s*ScrollViewInstance,/);
  assert.match(c.code, /Panel = forwardRef<\s*HostInstance,/);
  assert.match(c.code, /ref: Ref<ScrollViewInstance>/);
});

test('a style typed with the variables it sets is a style of a phone, and what is inside still gets them', needsKit, async () => {
  for (const [name, declared] of [
    ['beside', "type Bar = React.CSSProperties & { '--h': string; '--wide'?: number };"],
    ['extended', "interface Bar extends React.CSSProperties { '--h': string }"],
  ]) {
    const { files, text } = await toNative({ 'App.tsx': `import * as React from 'react';
${declared}
export function App({ h = 12 }: { h?: number }) {
  const bar: Bar = { width: 40, transform: 'translateZ(0)', '--h': \`\${h}px\` };
  return <div data-testid="bar" style={bar}><div data-testid="in" className="h-(--h)"><hr /></div></div>;
}` });
    assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), [], `${name}\n${text('App.tsx')}`);
    const screen = await render(files, { entry: 'App.tsx', component: 'App' });
    assert.equal(screen.get({ testID: 'bar' }).style.width, 40);
    assert.equal(screen.get({ testID: 'in' }).style.height, 12);
  }
});

test('a step towards the eye is written unless it is none', async () => {
  const said = async (depth: string): Promise<string[]> => (await toNative({ 'App.tsx': `export const A = () => <div style={{ transform: 'translateZ(${depth})' }}><hr/></div>;` })).diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);
  assert.deepEqual(await said('0'), []);
  assert.deepEqual(await said('0px'), []);
  assert.deepEqual(await said('24px'), []);
});

test('files that are dropped, a field that is filtered while it has the focus, and props that are only asked for an attribute fit the types of a phone', needsKit, async () => {
  const source = `import { useState } from 'react';
const CSS = \`.field { filter: blur(0px); color: #111; transition: filter 200ms, transform 200ms } .field:focus { filter: blur(2px); color: #f00 }
[data-state='now'] .words { color: rgb(0, 128, 0) }\`;
export default function Desk({ ride }: { ride?: (i: number) => { 'data-state'?: string } }) {
  const [names, setNames] = useState('');
  const images = (list: FileList | null) => [...(list ?? [])].filter((f) => f.type.startsWith('image/'));
  const press = (e: React.MouseEvent<HTMLButtonElement>, id: string) => setNames(id + e.type);
  return <main><style>{CSS}</style>
    <section onDragOver={(e) => e.preventDefault()} onDrop={(e) => setNames(String(images(e.dataTransfer.files).length))}>
      <input type="file" onChange={(e) => setNames(String(images(e.target.files).length))} />
    </section>
    <input className="field" data-testid="field" aria-label="Name" />
    <button {...(ride ? ride(1) : { 'data-state': 'now', onClick: (e: React.MouseEvent<HTMLButtonElement>) => press(e, 'a') })}><span className="words" data-testid="words">{names || 'none'}</span></button>
  </main>;
}`;
  const { files } = await toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false });
  assert.deepEqual(checkNative(files, { types: true }).findings, []);
  const screen = await render(files, { entry: 'src.tsx' });
  assert.equal(screen.get({ type: 'Text', text: 'none' }).style['color'], '#008000');
  await screen.fire({ type: 'TextInput' }, 'onFocus', {});
  assert.equal(screen.get({ type: 'TextInput' }).style['color'], '#ff0000');
  assert.match(screen.print(), /BlurEffect|blur/i, 'the box around it draws the filter of the focus');
  await screen.unmount();
});
