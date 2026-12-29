import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type RenderOptions, type Screen } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/**
 * The browser pass, proved by running its output: each component is converted, mounted in the render check, used, and
 * unmounted. Expected values come from what the same component does in a browser.
 */
async function converted(source: string, more: Record<string, string> = {}): Promise<Awaited<ReturnType<typeof toNative>> & { said: (code: string) => string[]; code: string }> {
  const result = await toNative({ 'App.tsx': source, ...more });
  return { ...result, code: result.text('App.tsx'), said: (code) => result.diagnostics.filter((d) => d.code === code).map((d) => d.severity) };
}

async function run(source: string, options: RenderOptions = {}, more: Record<string, string> = {}): Promise<Screen> {
  const { files } = await converted(source, more);
  return render(files, { entry: 'App.tsx', component: 'App', ...options });
}

test('the back button of Android is Escape, and the listener goes with what added it', needsKit, async () => {
  const source = `
import { useEffect, useState } from 'react';
export function App() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return <div>{open ? 'open' : 'closed'}</div>;
}`;
  const screen = await run(source);
  assert.match(screen.text(), /open/);
  await screen.back();
  assert.match(screen.text(), /closed/);
  await screen.unmount();
});

test('which way a page reads is asked of the phone, and what no phone has of a computed style is not answered', needsKit, async () => {
  const source = (asked: string): string => `
import { useState, type MouseEvent } from 'react';
export function App() {
  const [said, setSaid] = useState('');
  const press = (e: MouseEvent<HTMLButtonElement>) => setSaid(String(getComputedStyle(e.currentTarget).${asked}));
  return <button onClick={press}>Side {said}</button>;
}`;
  const screen = await run(source('direction'));
  await screen.press({ role: 'button' });
  assert.match(screen.text(), /Side ltr/);
  await screen.unmount();
  assert.match((await converted(source('direction'))).code, /I18nManager\.isRTL \? 'rtl' : 'ltr'/);
  assert.match((await converted(source('gridTemplateColumns'))).code, /getComputedStyle/);
});

test('a resize listener and innerWidth follow the window, also while rendering', needsKit, async () => {
  const screen = await run(`
import { useEffect, useState } from 'react';
export function App() {
  const [heard, setHeard] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setHeard(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return <div>{heard} of {window.innerWidth} {window.innerWidth < 500 ? 'narrow' : 'wide'}</div>;
}`);
  assert.match(screen.text(), /390 of 390 narrow/);
  await screen.change({ window: { width: 800, height: 600 } });
  assert.match(screen.text(), /800 of 800 wide/);
  await screen.unmount();
});

test('matchMedia answers from the phone and tells its listeners', needsKit, async () => {
  const screen = await run(`
import { useEffect, useState } from 'react';
export function App() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    setDark(query.matches);
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return <div>{dark ? 'dark' : 'light'} {window.matchMedia('(min-width: 600px)').matches ? 'wide' : 'narrow'}</div>;
}`);
  assert.match(screen.text(), /light narrow/);
  await screen.change({ colorScheme: 'dark', window: { width: 700, height: 800 } });
  assert.match(screen.text(), /dark wide/);
  await screen.unmount();
});

test('a saved value is read before the component shows, and is not written over by the default', needsKit, async () => {
  const source = `
import { useEffect, useState } from 'react';
function useStored(key: string) {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? 'none');
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue] as const;
}
export function App() {
  const [name, setName] = useStored('name');
  return <button onClick={() => setName('Ada')}>{name}</button>;
}`;
  const saved = new Map([['web:name', 'Grace']]);
  const storage = {
    getAllKeys: async () => [...saved.keys()],
    multiGet: async (keys: string[]) => keys.map((key) => [key, saved.get(key) ?? null]),
    setItem: async (key: string, value: string) => void saved.set(key, value),
    removeItem: async (key: string) => void saved.delete(key),
  };
  const screen = await run(source, { modules: { '@react-native-async-storage/async-storage': () => ({ __esModule: true, default: storage }) } });
  await screen.advance(20);
  assert.match(screen.text(), /Grace/);
  await screen.press('Grace');
  assert.match(screen.text(), /Ada/);
  assert.equal(saved.get('web:name'), 'Ada');
  await screen.unmount();
});

test('a component that reads storage through an object or a class of functions waits for what was saved', needsKit, async () => {
  const { diagnostics, files } = await converted(`
import { useState } from 'react';
const Saved = { get: (key: string) => localStorage.getItem(key), nested: { town(): string | null { return localStorage.getItem('town'); } } };
class Tokens { static read(): string { return localStorage.getItem('token') ?? 'none'; } }
export function App() {
  const [name] = useState(() => Saved.get('name') ?? 'none');
  const [town] = useState(Saved.nested.town);
  return <p>{name} {town} {Tokens.read()}</p>;
}`);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  const saved = new Map([['web:name', 'Grace'], ['web:token', 'abc'], ['web:town', 'York']]);
  const storage = { getAllKeys: async () => [...saved.keys()], multiGet: async (keys: string[]) => keys.map((key) => [key, saved.get(key) ?? null]) };
  const screen = await render(files, { entry: 'App.tsx', component: 'App', modules: { '@react-native-async-storage/async-storage': () => ({ __esModule: true, default: storage }) } });
  await screen.advance(20);
  assert.equal(screen.text(), 'Grace York abc');
  await screen.unmount();
});

test('cookies: written one by one, read as one line, kept while they count and gone when they end', needsKit, async () => {
  const source = `
import { useState } from 'react';
const read = (name: string) => document.cookie.split('; ').find((one) => one.startsWith(name + '='))?.split('=')[1];
export function App() {
  const [side, setSide] = useState(() => read('side') ?? 'none');
  const [all, setAll] = useState(document.cookie);
  const put = () => {
    document.cookie = \`side=open; path=/; max-age=\${60 * 60}\`;
    document.cookie = 'tab=2';
    document.cookie = 'old=1; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    setAll(document.cookie);
  };
  return <div><p>side {side}</p><p>all {all}</p><button onClick={put}>Put</button></div>;
}`;
  const saved = new Map([['cookie:side', `${Date.now() + 1e9} closed`], ['cookie:old', '5 gone'], ['web:side', 'not a cookie']]);
  const storage = {
    getAllKeys: async () => [...saved.keys()],
    multiGet: async (keys: string[]) => keys.map((key) => [key, saved.get(key) ?? null]),
    setItem: async (key: string, value: string) => void saved.set(key, value),
    removeItem: async (key: string) => void saved.delete(key),
  };
  const { said, files } = await converted(source);
  assert.deepEqual(said('native-cookie'), ['info']);
  const screen = await render(files, { entry: 'App.tsx', component: 'App', modules: { '@react-native-async-storage/async-storage': () => ({ __esModule: true, default: storage }) } });
  await screen.advance(20);
  assert.match(screen.text(), /side closed\s*all side=closed\s*Put/);
  await screen.press('Put');
  assert.match(screen.text(), /all side=open; tab=2\s*Put/);
  // what has no age ends with the app, and what ended is not kept
  assert.deepEqual([...saved.keys()].sort(), ['cookie:side', 'web:side']);
  assert.match(saved.get('cookie:side') ?? '', /^\d{13} open$/);
  await screen.unmount();
});

test('a press outside closes, a press inside does not, and the layer is only there while open', needsKit, async () => {
  const screen = await run(`
import { useEffect, useRef, useState } from 'react';
export function App() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  return (
    <div>
      <div ref={box}>
        <button onClick={() => setOpen(true)}>Menu</button>
        {open && <button onClick={() => {}}>Item</button>}
      </div>
    </div>
  );
}`);
  assert.equal(screen.find({ testID: 'outside-press' }), null);
  await screen.press('Menu');
  await screen.press('Item');
  assert.match(screen.text(), /Item/);
  const layer = screen.find({ testID: 'outside-press' });
  assert.ok(layer);
  await screen.press(layer);
  assert.doesNotMatch(screen.text(), /Item/);
  assert.equal(screen.find({ testID: 'outside-press' }), null);
  await screen.unmount();
});

test('clipboard, share, links and vibration call the phone', needsKit, async () => {
  const screen = await run(`
export function App() {
  return (
    <div>
      <button onClick={() => navigator.clipboard.writeText('code')}>Copy</button>
      <button onClick={() => window.open('https://example.com', '_blank')}>Open</button>
      <button onClick={() => navigator.vibrate?.(8)}>Buzz</button>
      <button onClick={() => navigator.share({ title: 'T', url: 'https://example.com' })}>Share</button>
    </div>
  );
}`);
  for (const label of ['Copy', 'Open', 'Buzz', 'Share']) await screen.press(label);
  const asked = screen.calls.map((c) => JSON.stringify(c)).join('\n');
  assert.match(asked, /setString/i);
  assert.match(asked, /openURL/);
  assert.match(asked, /impact/i);
  assert.match(asked, /share/i);
  await screen.unmount();
});

test('confirm waits for the answer before the work is done', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
export function App() {
  const [gone, setGone] = useState(false);
  return <button onClick={() => { if (!window.confirm('Delete?')) return; setGone(true); }}>{gone ? 'deleted' : 'Delete'}</button>;
}`);
  await screen.press('Delete');
  assert.match(screen.text(), /^Delete$/);
  await screen.answer('OK');
  assert.match(screen.text(), /deleted/);
});

test('observers measure what they watch and stop with the component', needsKit, async () => {
  const screen = await run(`
import { useEffect, useRef, useState } from 'react';
export function App() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const size = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    const view = new IntersectionObserver(([entry]) => setSeen(entry!.isIntersecting), { threshold: 0.5 });
    size.observe(box.current!);
    view.observe(box.current!);
    return () => { size.disconnect(); view.disconnect(); };
  }, []);
  return <div ref={box} aria-label="box">{width} {seen ? 'seen' : 'unseen'}</div>;
}`, { layout: () => ({ x: 0, y: 0, width: 200, height: 40 }) });
  await screen.advance(250);
  assert.match(screen.text(), /200 seen/);
  await screen.unmount();
});

test('a name of the component\'s own that spells like a browser\'s is left alone', needsKit, async () => {
  const { code, diagnostics } = await converted(`
export function App({ document, location = 'here' }: { document: { title: string }; location?: string }) {
  const navigator = { language: 'x' };
  const localStorage = new Map<string, string>();
  return <div onClick={() => { document.title = location; localStorage.set('a', navigator.language); }}>{document.title}</div>;
}`);
  assert.match(code, /document\.title = location/);
  assert.match(code, /localStorage\.set\('a', navigator\.language\)/);
  assert.doesNotMatch(code, /morph-native\/browser|expo-localization|afterStorage/);
  assert.deepEqual(diagnostics.filter((d) => /native-(title|storage|location)/.test(d.code)), []);
});

test('guards are decided while compiling, and public environment values are renamed', needsKit, async () => {
  const { code } = await converted(`
export function App() {
  if (typeof window === 'undefined') return null;
  const canShare = typeof navigator !== 'undefined' && 'share' in navigator;
  const notes = typeof Notification !== 'undefined';
  return <div>{process.env.NEXT_PUBLIC_API} {String(canShare)} {String(notes)}</div>;
}`);
  assert.doesNotMatch(code, /typeof|return null/);
  assert.match(code, /process\.env\.EXPO_PUBLIC_API/);
  assert.match(code, /const notes = false/);
});

test('a drag followed on the window that nothing here starts puts the component in a web view, a hover effect is only a note', needsKit, async () => {
  const drag = await converted(`
import { useEffect } from 'react';
export function App() {
  useEffect(() => {
    const move = () => {};
    const up = () => {};
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, []);
  return <div />;
}`);
  assert.deepEqual(drag.said('web-view'), ['warning']);
  assert.match(drag.code, /Runs in a web view: A drag followed with "pointermove" on the window does not work on a phone/);
  const hover = await converted(`
import { useEffect } from 'react';
export function App() {
  useEffect(() => {
    const move = (e: MouseEvent) => console.log(e.clientX);
    window.addEventListener('mousemove', move);
    return () => window.removeEventListener('mousemove', move);
  }, []);
  return <div />;
}`);
  assert.deepEqual(hover.said('native-drag'), []);
  assert.deepEqual(hover.said('native-listener'), ['info']);
});

test('title, scroll lock and theme class: said, left out, or made the colour scheme', needsKit, async () => {
  const { code, said } = await converted(`
import { useEffect } from 'react';
export function App({ dark }: { dark: boolean }) {
  useEffect(() => {
    document.title = 'Hi';
    document.body.style.overflow = 'hidden';
    document.documentElement.classList.toggle('dark', dark);
    return () => { document.body.style.overflow = ''; };
  }, [dark]);
  return <div />;
}`);
  assert.doesNotMatch(code, /document/);
  assert.match(code, /setScheme\(dark \? 'dark' : 'light'\)/);
  assert.deepEqual(said('native-title'), ['info']);
  assert.deepEqual(said('native-page-style'), ['info']);
});

test('what was put on the body is drawn over the app by the overlay host, and in its place without one', needsKit, async () => {
  const { files } = await converted(`
import { createPortal } from 'react-dom';
export function App() {
  return <div>page{createPortal(<p>floating</p>, document.body)}</div>;
}`);
  const entry = { path: 'Root.tsx', contents: "import { OverlayHost } from './morph-native/look-overlay';\nimport { Text } from 'react-native';\nimport { App } from './App';\nexport function Root() { return <OverlayHost><App /><Text>last of the app</Text></OverlayHost>; }\n", kind: 'component' as const };
  const over = await render([...files, entry], { entry: 'Root.tsx', component: 'Root' });
  assert.match(over.text(), /page[^]*last of the app[^]*floating/);
  await over.unmount();
  const alone = await render(files, { entry: 'App.tsx', component: 'App' });
  assert.match(alone.text(), /page[^]*floating/);
  assert.match(alone.log.map((l) => l.text).join(), /OverlayHost/);
  await alone.unmount();
});

test('a window put on the body needs no host, and has the React context around it', needsKit, async () => {
  const { files, code, diagnostics } = await converted(`
import { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
const Name = createContext('nobody');
function Who() { return <p>for {useContext(Name)}</p>; }
function Modal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  const content = open ? <div style={{ position: 'fixed', inset: 0 }} onClick={onClose}><Who /></div> : null;
  return createPortal(content, document.getElementById('modal-root') as HTMLElement);
}
export function App() {
  const [open, setOpen] = useState(false);
  return <Name.Provider value="Ada"><button onClick={() => setOpen(true)}>open</button><Modal open={open} onClose={() => setOpen(false)} /></Name.Provider>;
}`);
  assert.doesNotMatch(code, /document|Portal/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  const screen = await render(files, { entry: 'App.tsx', component: 'App' });
  await screen.press('open');
  assert.match(screen.text(), /for Ada/);
  await screen.unmount();
});

test('the page locked under a window, its theme and its head are what they are in an app', needsKit, async () => {
  const { files, code, said, diagnostics } = await converted(`
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
export function App() {
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>('light');
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const { body } = document;
    const before = window.getComputedStyle(body).overflow;
    body.style.overflow = 'hidden';
    return () => { body.style.overflow = before; };
  }, []);
  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(theme);
    root.setAttribute('data-theme', theme);
    root.lang = 'en';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#000' : '#fff');
  }, [theme]);
  return <div ref={box}><button onClick={() => setTheme('dark')}>night</button><p className="text-black dark:text-white">words</p></div>;
}`);
  assert.doesNotMatch(code, /document|meta/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.deepEqual(said('native-page-head'), ['info']);
  const screen = await render(files, { entry: 'App.tsx', component: 'App' });
  const colour = (): unknown => screen.find('words')?.style.color;
  assert.equal(colour(), '#000000');
  await screen.press('night');
  assert.equal(colour(), '#ffffff');
  await screen.unmount();
});

test('an event the app sends itself arrives, and stops arriving when the component is gone', needsKit, async () => {
  const screen = await run(`
import { useEffect, useState } from 'react';
export function App() {
  const [last, setLast] = useState('none');
  useEffect(() => {
    const onToast = (e: Event) => setLast((e as CustomEvent<string>).detail);
    window.addEventListener('app:toast', onToast);
    return () => window.removeEventListener('app:toast', onToast);
  }, []);
  return <button onClick={() => window.dispatchEvent(new CustomEvent('app:toast', { detail: 'saved' }))}>{last}</button>;
}`);
  await screen.press('none');
  assert.match(screen.text(), /saved/);
  await screen.unmount();
});

test('a member of storage is its item, and a method a phone lacks is not made into nonsense', needsKit, async () => {
  const { code } = await converted(`
export function App() {
  return <button onClick={() => { sessionStorage.theme = 'dark'; console.log(sessionStorage.theme); delete sessionStorage.theme; navigator.clipboard.write([]); }}>Go</button>;
}`);
  assert.match(code, /\.setItem\('theme', 'dark'\)/);
  assert.match(code, /\.getItem\('theme'\) \?\? undefined/);
  assert.match(code, /\.removeItem\('theme'\)/);
  assert.match(code, /navigator\.clipboard\.write/);
  assert.doesNotMatch(code, /true\.write/);
});

test('a ref that is forwarded still arrives at a component that waits for storage', needsKit, async () => {
  const screen = await run(`
import { forwardRef, useEffect, useRef, useState } from 'react';
const Field = forwardRef<HTMLDivElement, { label: string }>(function Field({ label }, ref) {
  const [saved] = useState(() => localStorage.getItem('k') ?? 'empty');
  return <div ref={ref}>{label} {saved}</div>;
});
export function App() {
  const ref = useRef<HTMLDivElement>(null);
  const [has, setHas] = useState('no');
  useEffect(() => {
    const t = setTimeout(() => setHas(ref.current ? 'yes' : 'no'), 100);
    return () => clearTimeout(t);
  }, []);
  return <div><Field ref={ref} label="value" />{has}</div>;
}`);
  await screen.advance(200);
  assert.match(screen.text(), /value empty/);
  assert.match(screen.text(), /yes/);
  await screen.unmount();
});

test('a hook that hears presses outside gets its layer where the component gives it the ref', needsKit, async () => {
  const screen = await run(`
import { useRef, useState } from 'react';
import { useOutside } from './hooks';
export function App() {
  const [open, setOpen] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, () => setOpen(false));
  return <div>{open && <div ref={ref}><span>menu</span></div>}<span>{open ? 'open' : 'closed'}</span></div>;
}`, {}, {
    'hooks.ts': `
import { useEffect, type RefObject } from 'react';
export function useOutside(ref: RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    const down = (event: PointerEvent) => {
      const el = ref.current;
      if (!el || el.contains(event.target as Node)) return;
      close();
    };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [ref, close]);
}`,
  });
  const layer = screen.find({ testID: 'outside-press' });
  assert.ok(layer);
  await screen.press(layer);
  assert.match(screen.text(), /closed/);
  await screen.unmount();
});

test('a key listener that is always there hears the back button and lets the screen go back', needsKit, async () => {
  const { said } = await converted(`
import { useEffect } from 'react';
export function App() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') console.log('closed'); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return <div />;
}`);
  assert.deepEqual(said('native-back'), ['warning']);
});

test('a listener for a key that may be chosen is followed to what it is compared with', needsKit, async () => {
  const source = (preset: string, body: string): string => `
import { useEffect } from 'react';
function matches(e: KeyboardEvent, hotkey: string) {
  const parts = hotkey.toLowerCase().split('+');
  const key = parts.pop() ?? '';
  return e.altKey === parts.includes('alt') && (e.code.toLowerCase() === \`key\${key}\` || e.key.toLowerCase() === key);
}
function closes(e: KeyboardEvent) { return isOne(e.key); }
function isOne(key: string) { return ['Escape', 'q'].includes(key); }
export function App({ hotkey = '${preset}', run }: { hotkey?: string; run: () => void }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => { ${body} };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, [hotkey, run]);
  return <div onKeyDown={(e) => { if (e.key === 'Escape') e.stopPropagation(); }}><input /></div>;
}`;
  const cases: [preset: string, body: string, isSaid: boolean][] = [
    ['Alt+T', 'if (!hotkey || !matches(e, hotkey)) return; e.preventDefault(); run();', false],
    ['Escape', 'if (matches(e, hotkey)) run();', true],
    ['Alt+T', 'if (closes(e)) run();', true],
    ['Alt+T', "if (e.key.startsWith('Arrow')) run();", false],
    ['Alt+T', "switch (e.key) { case 'Esc': run(); }", true],
    // any key at all
    ['Alt+T', 'run();', true],
    ['Alt+T', 'if (e.key) run();', true],
  ];
  for (const [preset, body, isSaid] of cases) assert.deepEqual((await converted(source(preset, body))).said('native-back'), isSaid ? ['warning'] : [], `${preset}: ${body}`);
});

test('a shortcut for a key a phone lacks is left unheard, with a note', needsKit, async () => {
  const { said, code } = await converted(`
import { useEffect } from 'react';
export function App() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === '/') console.log('search'); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return <div />;
}`);
  assert.match(code, /unheardEvents\.addEventListener/);
  assert.deepEqual(said('native-back'), []);
  assert.deepEqual(said('native-keys'), ['info']);
});

test('asking whether matchMedia is there does not send the component down the old-browser path', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
export function App() {
  const [has] = useState(() => (window.matchMedia ? 'query' : 'fallback'));
  if (!window.matchMedia) return <span>none</span>;
  return <span>{has}</span>;
}`);
  assert.match(screen.text(), /^query$/);
});

test('storage read by a computed key waits for what is saved, as getItem does', needsKit, async () => {
  const { code } = await converted(`
import { useState } from 'react';
export function App({ id }: { id: string }) {
  const [value] = useState(() => localStorage[id]);
  return <span>{value}</span>;
}`);
  assert.match(code, /\.getItem\(id\) \?\? undefined/);
  assert.match(code, /afterStorage\(/);
});

test('a key listener that is handed its key hears back, one whose keys are written out does not', needsKit, async () => {
  const hook = (use: string): string => `
import { useEffect } from 'react';
export function useKey(key: string, run: () => void) {
  useEffect(() => {
    const down = (event: KeyboardEvent) => { ${use} };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [key, run]);
}`;
  const app = `
import { useState } from 'react';
import { useKey } from './use-key';
export function App() {
  const [open, setOpen] = useState(true);
  useKey('Escape', () => setOpen(false));
  return <p>{open ? 'sheet open' : 'sheet shut'}</p>;
}`;
  for (const use of ['if (event.key === key) run();', 'const { key: pressed } = event; if (pressed.toLowerCase() === key.toLowerCase()) run();', 'if ([key].includes(event.key)) run();']) {
    const screen = await run(app, { phone: { platform: 'android' } }, { 'use-key.ts': hook(use) });
    await screen.back();
    assert.match(screen.text(), /sheet shut/, use);
    await screen.unmount();
  }
  // every key is written out, and none is Escape
  for (const use of ["if (event.metaKey && event.key === 'k') run();", "switch (event.key) { case 'ArrowUp': run(); break; }", "const pressed = event.key.toLowerCase(); if (pressed === 'k') run();", "if (['j', 'k'].includes(event.key)) run();"]) {
    const { said } = await converted(app, { 'use-key.ts': hook(use) });
    assert.deepEqual(said('native-back'), [], use);
    const screen = await run(app, { phone: { platform: 'android' } }, { 'use-key.ts': hook(use) });
    assert.equal(await screen.back(), false, use);
    assert.match(screen.text(), /sheet open/, use);
    await screen.unmount();
  }
});

test('onchange of a media query is told, as a listener is, until it is taken away', needsKit, async () => {
  const screen = await run(`
import { useEffect, useState } from 'react';
export function App() {
  const [wide, setWide] = useState('narrow');
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!on) return;
    const query = window.matchMedia('(min-width: 768px)');
    query.onchange = (event) => setWide(event.matches ? 'wide' : 'narrow');
    return () => { query.onchange = null; };
  }, [on]);
  return <div><p>{wide}</p><button onClick={() => setOn(false)}>Stop</button></div>;
}`);
  assert.match(screen.text(), /narrow/);
  await screen.change({ window: { width: 844, height: 390 } });
  assert.match(screen.text(), /wide/);
  await screen.press('Stop');
  await screen.change({ window: { width: 390, height: 844 } });
  assert.match(screen.text(), /wide/, 'nobody listens any more');
  await screen.unmount();
});

test('the query and the hash of an address are those of the link that opened the app', needsKit, async () => {
  const source = `
export function App() {
  const from = new URLSearchParams(window.location.search).get('from') ?? 'nobody';
  return <p>{from} {location.hash || 'top'}</p>;
}`;
  const { code, diagnostics } = await converted(source);
  assert.match(code, /new URLSearchParams\(opened\.search\)/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  const screen = await run(source);
  assert.match(screen.text(), /nobody top/);
  await screen.unmount();
  // the whole address is that link too, which is not what a "Copy link" means: that is said
  const whole = await converted(`export const App = () => <button onClick={() => void navigator.clipboard.writeText(window.location.href)}>Copy link</button>;`);
  assert.match(whole.code, /opened\.href/);
  assert.deepEqual(whole.said('native-location'), ['warning']);
});

test('a tab that is kept in the address is read back from it', needsKit, async () => {
  const source = `import { useState } from 'react';
export function App() {
  const [, again] = useState(0);
  const pick = (tab: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    window.history.replaceState(window.history.state, '', url);
    again((n) => n + 1);
  };
  return <div><p>at {new URLSearchParams(window.location.search).get('tab') ?? 'first'}</p><button onClick={() => pick('two')}>Two</button></div>;
}`;
  const { code, diagnostics } = await converted(source);
  assert.match(code, /opened\.replaceState\(opened\.state, '', url\)/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  const screen = await run(source);
  assert.match(screen.text(), /at first/);
  await screen.press({ role: 'button', name: 'Two' });
  assert.match(screen.text(), /at two/);
  await screen.unmount();
});

test('nothing focused is null to a function that is handed it, as on a page', needsKit, async () => {
  const source = `import { useState } from 'react';
export function App() {
  const [told, tell] = useState('');
  const ask = (at: Element | null) => tell(at === null ? 'nobody' : 'somebody');
  return <div><p>{told}</p><input aria-label="Name" /><button onClick={() => ask(document.activeElement)}>Ask</button></div>;
}`;
  const screen = await run(source);
  await screen.press({ role: 'button', name: 'Ask' });
  assert.match(screen.text(), /nobody/);
  await screen.focus({ role: 'textbox' });
  await screen.press({ role: 'button', name: 'Ask' });
  assert.match(screen.text(), /somebody/);
  await screen.unmount();
});

test('where the focus was is kept in a ref as it is on a page: null where nothing had it', needsKit, async () => {
  const source = `import { useRef } from 'react';
export function App() {
  const back = useRef<HTMLElement | null>(null);
  return <div><input aria-label="Name"/><button onClick={() => { back.current = document.activeElement as HTMLElement | null; }}>Keep</button><button onClick={() => back.current?.focus()}>Back</button></div>;
}`;
  const { files } = await toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false });
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
});

test('a row is brought into view without a ref on the box that scrolls', needsKit, async () => {
  const { text, diagnostics, files } = await toNative({ 'src.tsx': `import { useEffect, useRef } from 'react';
export function A({ at }: { at: number }) {
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  useEffect(() => { rows.current[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);
  return <ul className="h-20 overflow-y-auto">{['a', 'b', 'c'].map((name, i) => <li key={name} ref={(el) => { rows.current[i] = el; }}>{name}</li>)}</ul>;
}` }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  assert.match(text('src.tsx').replace(/\s+/g, ' '), /ScrollIntoView\(rows\.current\[at\], \{ block: 'nearest',? \}\)/);
});

test('a key listener that is always there uses the back button up only while it has something to close', needsKit, async () => {
  for (const [name, body] of Object.entries({
    asked: `if (e.key === 'Escape' && open) onClose();`,
    before: `if (!open) return;\n      if (e.key === 'Escape') { onClose(); }`,
    early: `if (e.key !== 'Escape' || !open) return;\n      onClose();`,
  })) {
    const source = `import { useEffect } from 'react';
export function App({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      ${body}
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  return <p>{open ? 'open' : 'closed'}</p>;
}`;
    assert.deepEqual((await converted(source)).said('native-back'), [], name);
    let closed = 0;
    const onClose = (): void => void closed++;
    const screen = await run(source, { props: { open: false, onClose } });
    assert.equal(await screen.back(), false, `${name}: with nothing open the app goes back`);
    await screen.update({ open: true, onClose });
    assert.equal(await screen.back(), true, name);
    assert.equal(closed, 1, name);
    await screen.unmount();
  }
});

test('a key listener that is always there and only closes is known by what it closes', needsKit, async () => {
  const source = (body: string): string => `import { useCallback, useEffect, useState } from 'react';
export function App({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const close = useCallback(() => { setOpen(false); setQuery(''); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { ${body} };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [close, onClose]);
  return <div><button onClick={() => setOpen(true)}>show</button><p>{open ? 'open' : 'shut'}{query}</p></div>;
}`;
  for (const body of ["if (e.key === 'Escape') setOpen(false);", "e.key === 'Escape' && close();", "if (e.key === 'k' && e.metaKey) setOpen((o) => !o); else if (e.key === 'Escape') { e.stopPropagation(); close(); }", "if (e.key !== 'Escape') return; setOpen(false);"]) {
    assert.deepEqual((await converted(source(body))).said('native-back'), [], body);
    const screen = await run(source(body));
    assert.equal(await screen.back(), false, `${body}: with nothing open the app goes back`);
    await screen.press('show');
    assert.match(screen.text(), /open/);
    assert.equal(await screen.back(), true, body);
    assert.match(screen.text(), /shut/, body);
    assert.equal(await screen.back(), false, body);
    await screen.unmount();
  }
  // what else it does for Escape is not known to be over when nothing is open
  for (const body of ["if (e.key === 'Escape') onClose?.();", "if (e.key === 'Escape') { setOpen(false); onClose?.(); }"]) assert.deepEqual((await converted(source(body))).said('native-back'), ['warning'], body);
});

test('the name of an argument in a type is no name of the browser', needsKit, async () => {
  const { code, said } = await converted(`
interface Known { go(location: string, history: number): void }
export function App({ go, known }: { go: (location: string, ...rest: unknown[]) => void; known?: Known }) {
  return <button onClick={() => { go('a'); known?.go('b', 1); }}>Go</button>;
}`);
  assert.deepEqual(said('native-location'), []);
  assert.match(code, /go: \(location: string, \.\.\.rest: unknown\[\]\) => void/);
  assert.match(code, /go\(location: string, history: number\): void/);
});

test('nothing has focus where the page has it: no element of a phone is the page', needsKit, async () => {
  const { code, diagnostics } = await converted(`
import { useRef } from 'react';
export function App() {
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const back = () => {
    const active = document.activeElement;
    if (!active || active === document.body || root.current?.contains(active)) button.current?.focus();
    if (active !== document.body && active) console.log('kept');
  };
  return <div ref={root}><button ref={button} onClick={back}>Back</button></div>;
}`);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.match(code, /if \(!active \|\| root\.current\?\.contains\(active\)\)/);
  assert.match(code, /if \(active\) console/);
});

test('code that waits for document.fonts goes on at once: an app has loaded its own by then', needsKit, async () => {
  const { code, diagnostics } = await converted(`
import { useEffect, useRef, useState } from 'react';
export function Fit({ family }: { family: string }) {
  const [width, setWidth] = useState(0);
  const board = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    let on = true;
    board.current ??= document.createElement('canvas');
    const measure = () => { if (on) setWidth(board.current?.getContext('2d')?.measureText('Ag').width ?? 0); };
    void document.fonts?.ready.then(measure);
    if (document.fonts && document.fonts.check(\`600 12px "\${family}"\`)) measure();
    void Promise.all([document.fonts.load(\`600 12px "\${family}"\`), window.document.fonts.load('12px Inter')]).then(measure);
    return () => { on = false; };
  }, [family]);
  return <p style={{ fontFamily: family }}>{width}</p>;
}`);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.equal(diagnostics.filter((d) => d.code === 'native-font').length, 1);
  assert.doesNotMatch(code, /document/);
  assert.match(code, /onts\?\.ready\.then\(measure\)/);
  assert.match(code, /useRef<CanvasLike \| null>\(null\)/);
});

test('an element that is searched for takes the focus, and the focused one is asked about, with the types they have', needsKit, async () => {
  const out = await toNative({
    'src.tsx': `import { useRef } from 'react';
export function A() {
  const box = useRef<HTMLDivElement>(null);
  const go = () => { if (box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true }); };
  return <div ref={box}><button aria-selected onClick={go}>x</button></div>;
}`,
  }, 'src.tsx', { validate: true });
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.match(out.text('src.tsx'), /\?\.focus\(\)/);
});

test('a scroll listener that only puts a timer off loses nothing on a phone; any other is a warning', needsKit, async () => {
  const waiting = (listener: string, first: string): string => `
import { useEffect, useState } from 'react';
function whenStill(fn: () => void) {
  const events = ['scroll', 'wheel', 'keydown'];
  let timer = 0;
  const again = () => { ${listener} };
  const done = () => { events.forEach((e) => window.removeEventListener(e, again, true)); fn(); };
  events.forEach((e) => window.addEventListener(e, again, { capture: true, passive: true }));
  ${first}
}
export function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => whenStill(() => setReady(true)), []);
  return <div>{ready ? 'ready' : 'waiting'}</div>;
}`;
  const timer = 'window.clearTimeout(timer); timer = window.setTimeout(done, 600);';
  const plain = waiting(timer, 'again();');
  assert.deepEqual((await converted(plain)).said('native-page-scroll'), ['info']);
  const screen = await run(plain);
  assert.match(screen.text(), /waiting/);
  await screen.advance(700);
  assert.match(screen.text(), /ready/);
  await screen.unmount();
  // nothing else starts the timer, or the listener does more than that: what it did is lost
  assert.deepEqual((await converted(waiting(timer, ''))).said('native-page-scroll'), ['warning']);
  assert.deepEqual((await converted(waiting(`${timer} document.title = 'moving';`, 'again();'))).said('native-page-scroll'), ['warning']);
});

test('code that asks which browser it runs in is told what the browser of the phone says', needsKit, async () => {
  const app = `
import { useEffect } from 'react';
const isApple = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
export function App() {
  useEffect(() => { const hear = () => {}; window.addEventListener('storage', hear); return () => window.removeEventListener('storage', hear); }, []);
  return <p>{isApple() ? 'apple' : 'other'} {isSafari ? 'safari' : 'chrome'} {navigator.vendor}</p>;
}`;
  const { said } = await converted(app);
  assert.deepEqual([said('native-user-agent').every((how) => how === 'info'), said('native-listener')], [true, ['info']]);
  for (const [platform, words] of [['ios', 'apple safari Apple Computer, Inc.'], ['android', 'other chrome Google Inc.']] as const) {
    const screen = await run(app, { phone: { platform } });
    assert.equal(screen.text().trim(), words);
    await screen.unmount();
  }
});

test('a listener that only notes that a key was pressed closes nothing, so the back button is left alone', async () => {
  const at = (step: string): string => `import { useEffect, useRef, useState } from 'react';
export function App() {
  const byKey = useRef(false);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [open]);
  useEffect(() => {
    const key = () => ${step};
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return <p onClick={() => console.log(byKey.current)}>{open ? 'open' : 'closed'}</p>;
}`;
  const notes = await converted(at('(byKey.current = true)'));
  assert.deepEqual(notes.said('native-back'), []);
  // the one that closes takes the press, and the one that notes never hears it
  assert.match(notes.code, /(?<!un)(?<!watched)[kK]eyEvents\.addEventListener\('keydown', escape\)/);
  assert.match(notes.code, /unheardEvents\.addEventListener\('keydown', key\)/);
  assert.match(notes.code, /unheardEvents\.removeEventListener\('keydown', key\)/);
  // any key closes this one, the back button among them
  assert.deepEqual((await converted(at('setOpen(false)'))).said('native-back'), ['warning']);
});
