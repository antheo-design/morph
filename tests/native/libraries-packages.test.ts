import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { checked, lines, run, said, SHADCN } from './library-app.js';

/** What each import becomes: the packages whose names or needs differ on a phone, and what is said of those with no form there. */

const about = (messages: readonly string[], word: string): string[] => messages.filter((m) => m.includes(word)).map((m) => m.split(' ').slice(0, 2).join(' '));

test('nanoid and uuid make ids without the crypto a phone does not have', needsKit, async () => {
  const screen = await run(`
import { nanoid } from 'nanoid';
import { v4 as uuid, validate } from 'uuid';
import { useState } from 'react';
export function App() {
  const [ids, setIds] = useState<string[]>([]);
  return (
    <div>
      <button onClick={() => setIds((old) => [...old, nanoid()])}>Short</button>
      <button onClick={() => setIds((old) => [...old, uuid()])}>Long</button>
      <p>lengths {ids.map((id) => id.length).join(' ')} {new Set(ids).size} apart {String(ids.some(validate))}</p>
    </div>
  );
}`);
  await screen.press('Short');
  await screen.press('Short');
  assert.ok(screen.text().includes('lengths 21 21 2 apart false'), screen.text());
  await screen.press('Long');
  assert.ok(screen.text().includes('lengths 21 21 36 3 apart true'), screen.text());
  assert.deepEqual(about(screen.said, 'Math.random'), ['info 2', 'info 3']);
  await screen.unmount();
});

test('a zustand store with persist keeps what it holds in the storage of the phone', needsKit, async () => {
  for (const storage of ['', ', storage: createJSONStorage(() => localStorage)']) {
    const screen = await run(`
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
const useCart = create<{ count: number; add: () => void }>()(persist((set) => ({ count: 0, add: () => set((s) => ({ count: s.count + 1 })) }), { name: 'cart'${storage} }));
export function App() {
  const { count, add } = useCart();
  return <div><button onClick={add}>Add</button><p>{count} in the cart</p></div>;
}`);
    await screen.press('Add');
    assert.ok(screen.text().includes('1 in the cart'), screen.text());
    // the storage of the phone writes one item as a list of one
    const kept = screen.calls.filter((c) => c.name === 'multiSet').map((c) => JSON.stringify(c.args[0]));
    assert.equal(kept.at(-1), JSON.stringify([['cart', '{"state":{"count":1},"version":0}']]), JSON.stringify(screen.calls));
    await screen.unmount();
  }
});

test('an icon the native package does not have is an error where it is drawn, and the rest still shows', needsKit, async () => {
  const screen = await run(`
import { Github, HeartIcon, LucideHouse, Home } from 'lucide-react';
export function App() {
  return (
    <div>
      <Github size={16} />
      <HeartIcon /><LucideHouse /><Home />
    </div>
  );
}`);
  assert.deepEqual(about(screen.said, 'Github'), ['error 6']);
  assert.equal(screen.findAll({ type: 'Svg' }).length, 3, screen.print());
  await screen.unmount();
});

test('every way of sonner to show a toast is there, though sonner-native has not all of them', needsKit, async () => {
  const shown: unknown[][] = [];
  const toast = Object.assign((...args: unknown[]) => (shown.push(['toast', ...args]), 1), Object.fromEntries(['success', 'info', 'error', 'warning', 'custom', 'promise', 'loading', 'dismiss', 'wiggle'].map((name) => [name, (...args: unknown[]) => (shown.push([name, ...args]), 1)])));
  const screen = await run(`
import { toast } from 'sonner';
import { useState } from 'react';
export function App() {
  const [count, setCount] = useState(0);
  return (
    <div>
      <button onClick={() => { toast.message('Event created', { description: 'Monday' }); setCount(toast.getToasts().length); }}>Go</button>
      <p>{count} up</p>
    </div>
  );
}`, { modules: { 'sonner-native': () => ({ toast, Toaster: () => null }) } });
  await screen.press('Go');
  assert.deepEqual(shown.map(([name, title, options]) => [name, title, (options as { description: string }).description]), [['toast', 'Event created', 'Monday']]);
  assert.ok(screen.text().includes('1 up'), screen.text());
  await screen.unmount();
});

test('the Toaster brings the root view its swipes need, and a toast says markup as well as words', needsKit, async () => {
  const shown: unknown[][] = [];
  const toast = Object.assign((...args: unknown[]) => (shown.push(args), 1), { custom: () => 1, promise: () => 1, loading: () => 1, dismiss: () => 1, success: () => 1, info: () => 1, error: () => 1, warning: () => 1 });
  const screen = await run(`
import { toast, Toaster } from 'sonner';
export function App() {
  return <div><button onClick={() => toast(<b>Saved</b>, { description: <code>draft 2</code> })}>Go</button><Toaster /></div>;
}`, { modules: { 'sonner-native': (phone) => ({ toast, Toaster: ({ ToasterOverlayWrapper: Around }: { ToasterOverlayWrapper: string }) => phone.React.createElement(Around, null, phone.React.createElement('Toasts')) }) } });
  assert.deepEqual(screen.said.filter((one) => !one.startsWith('info')), []);
  assert.match(screen.print(), /FullWindowOverlay\n\s+View\n\s+Toasts/);
  await screen.press('Go');
  const [title, options] = shown[0] as [{ props: { children: string } }, { description: { props: { children: string } } }];
  assert.deepEqual([title.props.children, options.description.props.children], ['Saved', 'draft 2']);
  await screen.unmount();
});

test('a package that needs a browser is named wherever it is used, however it is loaded', needsKit, async () => {
  const messages = await said(`
import { atomWithStorage } from 'jotai/utils';
import confetti from 'canvas-confetti';
import { useDropzone } from 'react-dropzone';
import { useHotkeys } from 'react-hotkeys-hook';
import gsap from 'gsap';
import { useInView } from 'react-intersection-observer';
import { measure, Shape } from 'some-package';
import { OnlyType } from 'some-types';
import dynamic from 'next/dynamic';
import { lazy } from 'react';
const Chart = dynamic(() => import('recharts').then((m) => m.LineChart), { ssr: false });
const Player = lazy(() => import('react-player'));
const Other = lazy(() => import('some-editor'));
const theme = atomWithStorage('theme', 'light');
export function App() {
  const shape: Shape | OnlyType | null = null;
  useDropzone({ onDrop: () => {} });
  useHotkeys('ctrl+k', () => {});
  const { ref } = useInView();
  return <div ref={ref} onClick={() => { confetti(); gsap.to('x', {}); measure(theme, shape); }}><Chart /><Player /><Other /></div>;
}`);
  // react-intersection-observer is written out (written/packages.ts) and react-dropzone has a helper, so nothing is missing
  const found = Object.fromEntries(['jotai/utils', 'canvas-confetti', 'react-dropzone', 'react-hotkeys-hook', '"gsap"', 'react-intersection-observer', 'some-package', 'recharts', 'react-player', 'some-editor', 'some-types'].map((name) => [name, about(messages, name).join()]));
  assert.deepEqual(found, { 'jotai/utils': 'error 2', 'canvas-confetti': 'error 3', 'react-dropzone': '', 'react-hotkeys-hook': 'error 5', '"gsap"': 'error 6', 'react-intersection-observer': '', 'some-package': 'warning 8', recharts: 'error 12', 'react-player': 'error 13', 'some-editor': 'warning 14', 'some-types': '' });
});

test('what is loaded later and has no native form shows what is inside it and does not stop the app', needsKit, async () => {
  const screen = await run(`
import dynamic from 'next/dynamic';
const Chart = dynamic(() => import('recharts').then((m) => m.LineChart), { ssr: false });
export function App() { return <div><p>Sales</p><Chart><p>no chart</p></Chart></div>; }`);
  await screen.advance(10);
  assert.ok(screen.text().includes('Sales') && screen.text().includes('no chart'), screen.text());
  await screen.unmount();
});

test('icons that a file of the project passes on are icons, and one that is pressed is a button', needsKit, async () => {
  const app = {
    'App.tsx': `
import { useState } from 'react';
import { Bell, Menu, X } from 'lucide-react';
import { Check, Close } from './icons';
const LINKS = [{ icon: Bell, label: 'Ring' }, { icon: Menu, label: 'List' }];
export function App() {
  const [open, setOpen] = useState(true);
  const [ticked, tick] = useState(0);
  return (
    <div>
      {open && <X className="h-4 w-4 text-red-500" aria-label="Dismiss" onClick={() => setOpen(false)} />}
      <Check className="size-5" aria-label="Tick" onClick={() => tick(ticked + 1)} /><Close className="size-3" />
      <p>{open ? 'open' : 'shut'} {ticked}</p>
      {LINKS.map(({ icon: Icon, label }) => <Icon key={label} className="size-6" aria-label={label} onClick={() => tick(9)} />)}
    </div>
  );
}`,
    'icons.ts': "export { Check, X as Close } from 'lucide-react';\n",
  };
  const screen = await run(app);
  assert.deepEqual(screen.findAll({ type: 'Svg' }).map((s) => s.props.width), [16, 20, 12, 24, 24], screen.print());
  assert.equal(screen.findAll({ type: 'Svg' })[0]?.props.stroke, '#fb2c36');
  await screen.press('Dismiss');
  await screen.press('Tick');
  assert.ok(screen.text().includes('shut 1') && !screen.find('Dismiss'), screen.print());
  await screen.press('List');
  assert.ok(screen.text().includes('shut 9'), screen.text());
  await screen.unmount();
  const whole = await checked(app);
  assert.deepEqual([whole.status, whole.validated], ['clean', true], lines(whole.diagnostics).join('\n'));
});

test('plain words in a link, a command item and a panel pass every check', needsKit, async () => {
  const whole = await checked(`
import Link from 'next/link';
import { Command } from 'cmdk';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
export function App() {
  return (
    <div>
      <Link href="/about">About us</Link>
      <Command><Command.List><Command.Item>Calendar</Command.Item></Command.List></Command>
      <PanelGroup direction="horizontal"><Panel>Left</Panel><PanelResizeHandle /><Panel>Right</Panel></PanelGroup>
    </div>
  );
}`);
  assert.deepEqual([whole.validated, lines(whole.diagnostics)], [true, []]);
});

test('a redirect leaves the component it is called in, itself or through a hook, before the code after it runs', needsKit, async () => {
  const files = (component: string): Record<string, string> => ({
    'App.tsx': `
import { redirect } from 'next/navigation';
import { useSession } from './session';
export function App({ session = null }: { session?: { user: { name: string } } | null }) {
  ${component === 'hook' ? 'const { user } = useSession(session);' : "if (!session) redirect('/login');\n  const { user } = session;"}
  return <p>Hi {user.name}</p>;
}`,
    'session.ts': `
import { redirect } from 'next/navigation';
type Session = { user: { name: string } };
function must(session: Session | null): Session {
  if (!session) redirect('/login');
  return session;
}
export function useSession(session: Session | null) { return must(session); }`,
  });
  for (const component of ['itself', 'hook']) {
    const out = await run(files(component));
    assert.equal(out.text(), '');
    assert.deepEqual(out.calls.filter((c) => c.module === 'expo-router').map((c) => [c.name, ...c.args]), [['replace', '/login']], component);
    await out.update({ session: { user: { name: 'Ada' } } });
    await out.unmount();
    const inside = await run(files(component), { props: { session: { user: { name: 'Ada' } } } });
    assert.ok(inside.text().includes('Hi Ada'), inside.text());
    await inside.unmount();
  }
});

test('a redirect in an effect or a handler goes there and ends the function', needsKit, async () => {
  const screen = await run(`
import { redirect } from 'next/navigation';
import { useEffect, useState } from 'react';
export function App() {
  const [done, setDone] = useState('no');
  useEffect(() => { if (done === 'yes') redirect('/thanks'); }, [done]);
  const cancel = () => { redirect('/home'); setDone('never'); };
  return <div><p>{done}</p><button onClick={() => setDone('yes')}>Pay</button><button onClick={cancel}>Cancel</button></div>;
}`);
  await screen.press('Cancel');
  await screen.press('Pay');
  assert.deepEqual(screen.calls.filter((c) => c.module === 'expo-router').map((c) => c.args[0]), ['/home', '/thanks']);
  assert.ok(screen.text().includes('yes'), screen.text());
  await screen.unmount();
});

test('a page that is not found is the screen of expo-router for that', needsKit, async () => {
  const app = `
import { memo, forwardRef } from 'react';
import { notFound } from 'next/navigation';
type Props = { order?: { name: string } };
const Name = memo(function Name({ order }: Props) {
  if (!order) notFound();
  return <span>{order.name}</span>;
});
const Order = forwardRef<HTMLParagraphElement, Props>(({ order }, ref) => {
  if (!order) notFound();
  return <p ref={ref}><Name order={order} /></p>;
});
export function App({ order }: Props) { return <Order order={order} />; }`;
  const screen = await run(app);
  assert.equal(screen.text(), 'Unmatched Route');
  await screen.unmount();
  const found = await run(app, { props: { order: { name: 'Lamp' } } });
  assert.equal(found.text(), 'Lamp');
  await found.unmount();
});

test('the params of the route and those of the query stay apart', needsKit, async () => {
  const pushed: unknown[] = [];
  const router = { push: (href: unknown) => pushed.push(href), replace: () => {}, back: () => {} };
  const screen = await run(`
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
export function App() {
  const router = useRouter();
  const path = usePathname();
  const query = useSearchParams();
  const next = () => { const params = new URLSearchParams(query.toString()); params.set('page', '2'); router.push(path + '?' + params.toString()); };
  return <div><p>{JSON.stringify(useParams())} [{query.toString()}]</p><button onClick={next}>Next</button></div>;
}`, { modules: { 'expo-router': () => ({ router, useRouter: () => router, usePathname: () => '/orders/7', useSegments: () => ['(shop)', 'orders', '[id]'], useGlobalSearchParams: () => ({ id: '7', page: '1' }), useLocalSearchParams: () => ({ id: '7', page: '1' }), useIsFocused: () => true }) } });
  assert.ok(screen.text().includes('{"id":"7"} [page=1]'), screen.text());
  await screen.press('Next');
  assert.deepEqual(pushed, ['/orders/7?page=2']);
  await screen.unmount();
});

test('an address of the website itself is named, wherever it is written', needsKit, async () => {
  const messages = await said({
    ...SHADCN,
    'App.tsx': `
import Image from 'next/image';
import { useEffect } from 'react';
import { AvatarImage, Avatar } from './ui/avatar';
const SOUND = '/pop.mp3';
const team = [{ name: 'Ada', photo: '/ada.png' }];
export function App({ id, photo }: { id: string; photo?: string }) {
  useEffect(() => { void fetch('/api/todos'); void fetch(\`/api/orders/\${id}\`); void fetch('https://example.com/x'); }, [id]);
  return (
    <div>
      <Image src="/hero.png" alt="Hero" width={600} height={300} />
      <img src="/logo.png" alt="Logo" />
      <img src={photo ?? '/nobody.png'} alt="Photo" />
      <Avatar><AvatarImage src="/me.png" /></Avatar>
      {team.map((one) => <Image key={one.name} src={one.photo} alt="" width={1} height={1} />)}
      <button onClick={() => void new Audio(SOUND).play()}>Play</button>
      <Image src="https://example.com/a.png" alt="" width={1} height={1} />
      <Image src="/loaded.png" loader={({ src }) => 'https://example.com' + src} alt="" width={1} height={1} />
      <img src="//cdn.example.com/a.png" alt="" />
    </div>
  );
}`,
  });
  const found = messages.flatMap((m) => {
    const address = /"(\/[^"]*)"/.exec(m)?.[1];
    return address && /website/.test(m) ? [`${m.split(' ').slice(0, 2).join(' ')} ${address}`] : [];
  });
  assert.deepEqual(found.sort(), ['error 11 /hero.png', 'error 12 /logo.png', 'error 14 /me.png', 'error 15 /ada.png', 'error 16 /pop.mp3', 'warning 13 /nobody.png', 'warning 8 /api/orders/…', 'warning 8 /api/todos'].sort(), messages.join('\n'));
});

test('the toaster itself loads and stands on the screen', needsKit, async () => {
  const screen = await run(`
import { Toaster } from 'sonner';
export function App() { return <main><p>here</p><Toaster /></main>; }`);
  assert.match(screen.text(), /here/);
});
