import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeElement } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { checked, lines, run, said } from './library-app.js';

/** Toasts of the packages that have no native twin: Radix Toast and react-hot-toast. */

const RADIX = `
import * as T from '@radix-ui/react-toast';
import { useState } from 'react';
export function App() {
  const [open, setOpen] = useState(false);
  const [undone, setUndone] = useState(0);
  return (
    <T.Provider duration={3000}>
      <button onClick={() => setOpen(true)}>Save</button>
      <p>{undone} undone, {open ? 'open' : 'closed'}</p>
      <T.Root open={open} onOpenChange={setOpen} className="bg-black p-4 data-[state=closed]:bg-white data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)]">
        <T.Title className="font-bold">Saved</T.Title>
        <T.Description>as a draft</T.Description>
        <T.Action altText="Undo the save" onClick={() => setUndone((n) => n + 1)}>Undo</T.Action>
        <T.Close aria-label="Close">x</T.Close>
      </T.Root>
      <T.Viewport className="fixed top-0 w-full p-4" />
    </T.Provider>
  );
}`;

test('a toast of Radix stands in its viewport over the app, and goes when its time is over', needsKit, async () => {
  const screen = await run(RADIX);
  assert.deepEqual(screen.said.filter((one) => !/^info .* is as wide as what is in it/.test(one)), []);
  assert.ok(!screen.text().includes('Saved'));
  await screen.press('Save');
  assert.match(screen.text(), /Saved as a draft Undo/);
  assert.match(screen.print(), /FullWindowOverlay[\s\S]*Saved/);
  await screen.advance(2900);
  assert.match(screen.text(), /open[\s\S]*Saved/);
  await screen.advance(200);
  assert.match(screen.text(), /closed/);
  await screen.advance(400);
  assert.ok(!screen.text().includes('Saved'), screen.text());
  await screen.unmount();
});

test('its buttons close it, and so does a finger that takes it away', needsKit, async () => {
  const screen = await run(RADIX);
  const isOpen = (): boolean => / open/.test(screen.text());
  await screen.press('Save');
  await screen.press('Undo');
  assert.deepEqual([screen.text().includes('1 undone'), isOpen()], [true, false]);
  await screen.press('Save');
  await screen.press({ name: 'Close' });
  assert.equal(isOpen(), false);
  await screen.press('Save');
  // not far enough, then the wrong way, then away
  await screen.pan('Saved', { dx: 30 });
  assert.equal(isOpen(), true);
  await screen.pan('Saved', { dx: -120 });
  assert.equal(isOpen(), true);
  await screen.pan('Saved', { dx: 120 });
  assert.equal(isOpen(), false);
  await screen.advance(500);
  assert.ok(!screen.text().includes('Saved'));
  await screen.unmount();
});

const HOT = (use: string, toaster = '<Toaster />'): string => `
import toast, { Toaster } from 'react-hot-toast';
export function App({ save = async () => 'four' }: { save?: () => Promise<string> }) { return <div><button onClick={() => { ${use} }}>Go</button>${toaster}</div>; }`;

test('react-hot-toast shows its toasts for as long as on the web, each kind for its own time', needsKit, async () => {
  const screen = await run(HOT("toast('plain'); toast.success('done'); toast.error('failed', { duration: 6000 });"));
  assert.deepEqual(screen.said.filter((one) => !one.startsWith('info')), []);
  const up = (): string[] => ['plain', 'done', 'failed'].filter((one) => screen.text().includes(one));
  await screen.press('Go');
  assert.deepEqual(up(), ['plain', 'done', 'failed']);
  await screen.advance(3100);
  assert.deepEqual(up(), ['plain', 'failed']);
  await screen.advance(2000);
  assert.deepEqual(up(), ['failed']);
  await screen.advance(3000);
  assert.deepEqual(up(), []);
  await screen.unmount();
});

test('a toast follows a promise, and the newest stands at the edge', needsKit, async () => {
  const screen = await run(HOT("toast('first'); toast.promise(save(), { loading: 'Saving', success: (n) => `Saved ${n}`, error: 'No' });"));
  await screen.press('Go');
  await screen.advance(100);
  assert.ok(screen.text().indexOf('Saved four') < screen.text().indexOf('first'), screen.text());
  assert.ok(!screen.text().includes('Saving'));
  await screen.unmount();
});

test('the look of a toast is a style of CSS, for one and for all', needsKit, async () => {
  const screen = await run(HOT("toast('word', { icon: '!', style: { border: '1px solid #713200', padding: '16px 8px', color: '#713200' } });", "<Toaster position=\"bottom-right\" toastOptions={{ style: { background: 'black', borderRadius: 4 } }} />"));
  await screen.press('Go');
  const bar = screen.get({ role: 'status' });
  const { borderWidth, borderColor, backgroundColor, borderRadius } = bar.style;
  assert.deepEqual([borderWidth, borderColor, backgroundColor, borderRadius], [1, '#713200', '#000000', 4]);
  assert.deepEqual(room(bar), [16, 8, 16, 8]);
  assert.equal(screen.get({ type: 'Text', text: 'word' }).style.color, '#713200');
  await screen.unmount();
});

// a phone takes the padding of a side before that of an axis, and that before the shorthand, whatever comes last
const room = ({ style }: NativeElement): unknown[] => {
  assert.deepEqual(Object.keys(style).filter((name) => /^padding(?:Vertical|Horizontal)?$/.test(name)), []);
  return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
};

test('the padding of a toast is the last one given, however it is written', needsKit, async () => {
  for (const [one, all, sides] of [['4', '20', [4, 4, 4, 4]], ["'4px 6px'", '20', [4, 6, 4, 6]], ["'12px'", "'4px 6px'", [12, 12, 12, 12]]] as const) {
    const screen = await run(HOT(`toast('word', { style: { padding: ${one} } });`, `<Toaster toastOptions={{ style: { padding: ${all} } }} />`));
    await screen.press('Go');
    assert.deepEqual(room(screen.get({ role: 'status' })), sides);
    await screen.unmount();
  }
});

test('one of a kind of its own is drawn by the app, and told when it goes', needsKit, async () => {
  const screen = await run(HOT("toast.custom((t) => <p>{t.visible ? 'here' : 'leaving'} <button onClick={() => toast.dismiss(t.id)}>Hide</button></p>);"));
  await screen.press('Go');
  assert.match(screen.text(), /here/);
  await screen.press('Hide');
  assert.match(screen.text(), /leaving/);
  await screen.advance(1100);
  assert.ok(!screen.text().includes('leaving'));
  await screen.unmount();
});

test('classes given to a call are said to do nothing', needsKit, async () => {
  const about = (messages: string[]): number => messages.filter((one) => one.includes('of a toast does nothing here')).length;
  assert.equal(about(await said(HOT("toast('a', { className: 'bg-black' });", "<Toaster \ntoastOptions={{ className: 'x',\nsuccess: { className: 'y' } }} />"))), 3);
  assert.equal(about(await said(HOT("toast('a', { className: 'bg-black' });").replace("toast, { Toaster } from 'react-hot-toast'", "{ toast, Toaster } from 'sonner'"))), 1);
});

test('the output with toasts is clean, types and texts and all', needsKit, async () => {
  for (const app of [RADIX, HOT("toast.success('done', { icon: '!' }); void toast.promise(save(), { loading: 'Saving', success: 'Saved', error: (e) => String(e) });")]) {
    const { status, diagnostics } = await checked(app);
    assert.deepEqual([status, lines(diagnostics).filter((one) => !one.startsWith('info'))], ['clean', []]);
  }
});

test('a function that is the default export of its file and gives a text is no component', needsKit, async () => {
  const { diagnostics } = await checked({
    'App.tsx': "import greet from './greet';\nexport function App() { return <p>{greet({ name: 'Ada' })}</p>; }",
    'greet.tsx': "export default function greet({ name }: { name: string }) { return `Hello ${name}`; }",
  });
  assert.deepEqual(lines(diagnostics), []);
});
