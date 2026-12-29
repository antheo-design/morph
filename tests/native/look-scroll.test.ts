import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeElement } from '../../src/native-check/render/index.js';
import { looked } from './looked.js';
import { needsKit, shown } from './shown.js';

/** Which way each ScrollView of the output goes, in the order they are written. */
const ways = (code: string): string[] => [...code.matchAll(/<ScrollView\b[^>]*>/g)].map(([tag]) => (/\bhorizontal\b/.test(tag) ? 'across' : 'down'));

/** The first ScrollView on the screen, after the element it stands in. */
function scrollerIn(elements: readonly (NativeElement | string)[]): [NativeElement, NativeElement] | null {
  for (const element of elements) {
    if (typeof element === 'string') continue;
    const inside = element.children.find((one): one is NativeElement => typeof one === 'object' && one.type === 'ScrollView');
    const found = inside ? ([element, inside] as [NativeElement, NativeElement]) : scrollerIn(element.children);
    if (found) return found;
  }
  return null;
}

test('a box that scrolls either way goes down, as far as what is in it wraps', async () => {
  const list = await looked(`export function Towns({ rows }: { rows: string[] }) {
  return <div className="h-64 overflow-auto border">{rows.map((r) => <div key={r} className="px-4 py-6">{r}</div>)}</div>;
}`);
  assert.deepEqual(ways(list.code), ['down'], list.code);
  const panel = await looked(`export function Panel() {
  return <aside className="flex h-80 w-60 flex-col overflow-scroll"><h2>Filters</h2><p>Colour</p><p className="w-40">Size</p></aside>;
}`);
  assert.deepEqual(ways(panel.code), ['down'], panel.code);
  // one thing in the middle of a row is no row of many
  const stage = await looked(`export function Stage() {
  return <main className="flex h-80 items-center justify-center" style={{ overflow: 'auto' }}><div className="border p-4">x</div></main>;
}`);
  assert.deepEqual(ways(stage.code), ['down'], stage.code);
});

test('it goes across for what stays wider than the box, and both ways when its height ends too', async () => {
  const lines = (box: string): string => `export function Code({ text }: { text: string }) { return <pre className="${box} overflow-auto p-3">{text}</pre>; }`;
  assert.deepEqual(ways((await looked(lines('w-full'))).code), ['across']);
  const both = await looked(lines('max-h-40'));
  assert.deepEqual(ways(both.code), ['down', 'across'], both.code);
  // the space inside is scrolled over with the words, and the end of the box stays where it is
  assert.equal(both.style('code').maxHeight, 160);
  assert.equal(both.style('codeContent').padding, 12);
  const chips = await looked(`export function Chips({ names }: { names: string[] }) {
  return <div className="flex gap-2 overflow-auto">{names.map((n) => <span key={n} className="border px-2">{n}</span>)}</div>;
}`);
  assert.deepEqual(ways(chips.code), ['across'], chips.code);
  const wide = await looked(`export function Plan() { return <div className="h-64 overflow-auto"><div><div className="min-w-[800px] border">x</div></div></div>; }`);
  assert.deepEqual(ways(wide.code), ['down', 'across'], wide.code);
});

test('a form, a dialog, a list with dots and a box that is pressed keep a ScrollView inside', async () => {
  const c = await looked(`import { useRef } from 'react';
export function All({ off, more }: { off: boolean; more: () => void }) {
  const terms = useRef<HTMLDialogElement>(null);
  return <div>
    <form className="max-h-96 space-y-4 overflow-y-auto p-4"><input name="a" /><button>Save</button></form>
    <dialog ref={terms} className="max-h-60 overflow-y-auto p-6"><p className="h-96">Terms</p><button type="button">Agree</button></dialog>
    <fieldset disabled={off} className="h-40 overflow-y-auto"><input name="b" /></fieldset>
    <div className="h-40 overflow-y-auto" onClick={more}><p className="h-96">Tall</p></div>
  </div>;
}`);
  assert.deepEqual(ways(c.code), ['down', 'down', 'down', 'down'], c.code);
  for (const host of ['Form', 'Dialog', 'Fieldset', 'Pressable']) assert.match(c.code, new RegExp(`<${host}\\b[^\\n]*>\\s*<ScrollView`), c.code);
  // what is around the content stays on the box, and what lays the content out goes in
  assert.deepEqual([c.style('form').maxHeight, c.style('form').padding, c.style('form').rowGap], [384, undefined, undefined]);
  assert.deepEqual([c.style('formContent').padding, c.style('formContent').rowGap], [16, 16]);
  const table = await looked(`export function Wide() { return <form className="h-64 overflow-auto p-2"><div className="min-w-[800px]">wide</div></form>; }`);
  assert.deepEqual(ways(table.code), ['down', 'across'], table.code);
  const list = await looked(`export function Dots({ rows }: { rows: string[] }) { return <ul className="max-h-60 list-disc overflow-y-auto pl-5">{rows.map((r) => <li key={r}>{r}</li>)}</ul>; }`);
  const { scrolls, scrolledStyle } = list.attributes('List');
  assert.deepEqual([scrolls, scrolledStyle], ['true', 'styles.dotsContent'], list.code);
  assert.deepEqual([list.style('dots').maxHeight, list.style('dotsContent').paddingLeft], [240, 20]);
});

test('words a scrolling form is given get their Text inside the ScrollView', needsKit, async () => {
  const c = await shown(`import type { ReactNode } from 'react';
export function App({ children, note }: { children?: ReactNode; note: string }) {
  return <form className="flex max-h-96 flex-col gap-2 overflow-y-auto p-4 text-red-500">{note}{children}<button>Save</button></form>;
}`, { props: { note: 'Read this', children: 'and this' } });
  assert.deepEqual(c.said, []);
  assert.equal(c.look('Read this').color, '#fb2c36');
  assert.equal(c.look('and this').color, '#fb2c36');
  assert.match(c.code, /<Form[^>]*>\s*<ScrollView/);
});

test('the content of a library popup scrolls, also when a wrapper hands it its children', needsKit, async () => {
  const c = await shown(`import type { ComponentProps } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
function Terms({ className, ...props }: ComponentProps<typeof Dialog.Content>) { return <Dialog.Content className="max-h-60 overflow-y-auto p-4" {...props} />; }
export function App() {
  return <Dialog.Root defaultOpen><Terms><Dialog.Title>Terms</Dialog.Title><p className="h-96">Long</p><Dialog.Close>Agree</Dialog.Close></Terms></Dialog.Root>;
}`);
  assert.deepEqual(c.said, []);
  const [around, scroller] = scrollerIn(c.screen.tree()) ?? [];
  assert.equal(around?.style.maxHeight, 240);
  assert.equal(around?.style.padding, undefined);
  assert.match(scroller?.text ?? '', /Terms[^]*Long[^]*Agree/);
  // the element that takes its place says itself how it scrolls
  const own = await shown(`import * as Dialog from '@radix-ui/react-dialog';
export function App() { return <Dialog.Root defaultOpen><Dialog.Content asChild className="overflow-y-auto"><section className="max-h-60 overflow-y-auto"><p>Long</p></section></Dialog.Content></Dialog.Root>; }`);
  assert.equal(own.code.match(/<ScrollView/g)?.length, 1, own.code);
});
