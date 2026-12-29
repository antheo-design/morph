import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadNativeHelper } from '../native-helpers.js';

/** The helpers of the browser pass end what they start. The phone is a stand-in that counts what is subscribed. */

function counted() {
  const live = new Set<(...args: unknown[]) => unknown>();
  return { live, subscribe: (listener: (...args: unknown[]) => unknown) => (live.add(listener), { remove: () => void live.delete(listener) }) };
}

interface Events {
  addEventListener(type: string, listener: (e: never) => void, options?: unknown): void;
  removeEventListener(type: string, listener: (e: never) => void, options?: unknown): void;
}

test('the phone is subscribed to by the first listener and let go by the last', async () => {
  const back = counted();
  const { keyEvents, watchedKeyEvents } = await loadNativeHelper<{ keyEvents: Events; watchedKeyEvents: Events }>('browser-keys.ts', {
    'react-native': { BackHandler: { addEventListener: (_: string, listener: () => boolean) => back.subscribe(listener) } },
  });
  const keys: string[] = [];
  const one = (e: { key: string; type: string }): void => void keys.push(`${e.type} ${e.key}`);
  const two = (): void => {};
  keyEvents.addEventListener('keydown', one);
  keyEvents.addEventListener('keydown', one);
  keyEvents.addEventListener('keydown', two);
  assert.equal(back.live.size, 1);
  assert.equal([...back.live][0]?.(), true);
  assert.deepEqual(keys, ['keydown Escape']);
  keyEvents.removeEventListener('keydown', one);
  assert.equal(back.live.size, 1);
  keyEvents.removeEventListener('keydown', two);
  assert.equal(back.live.size, 0);
  watchedKeyEvents.addEventListener('keydown', two);
  assert.equal([...back.live][0]?.(), false);
  watchedKeyEvents.removeEventListener('keydown', two);
});

test('once and an aborted signal remove a listener as they do in a browser', async () => {
  const size = counted();
  const { windowEvents } = await loadNativeHelper<{ windowEvents: Events }>('browser-window.ts', {
    'react-native': { Dimensions: { addEventListener: (_: string, listener: () => void) => size.subscribe(listener) } },
  });
  let heard = 0;
  const listener = (): void => void heard++;
  windowEvents.addEventListener('resize', listener, { once: true });
  for (const change of [...size.live]) change();
  assert.equal(heard, 1);
  assert.equal(size.live.size, 0);
  const controller = new AbortController();
  windowEvents.addEventListener('resize', listener, { signal: controller.signal });
  assert.equal(size.live.size, 1);
  controller.abort();
  assert.equal(size.live.size, 0);
});

test('an observer that is disconnected measures no more', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ResizeObserver } = await loadNativeHelper<{ ResizeObserver: new (callback: () => void) => { observe(node: unknown): void; unobserve(node: unknown): void; disconnect(): void } }>('browser-observers.ts', { 'react-native': {} });
  let width = 100;
  let measured = 0;
  let told = 0;
  const node = { getBoundingClientRect: () => (measured++, { x: 0, y: 0, width, height: 10 }) };
  const observer = new ResizeObserver(() => told++);
  observer.observe(node);
  t.mock.timers.tick(0);
  assert.equal(told, 1);
  t.mock.timers.tick(100);
  assert.equal(told, 1);
  width = 120;
  t.mock.timers.tick(100);
  assert.equal(told, 2);
  observer.disconnect();
  const before = measured;
  t.mock.timers.tick(1000);
  assert.equal(measured, before);
});

test('a sound has a player only while it plays, and takes up where it was paused', async () => {
  const live = new Set<object>();
  let ended: ((status: { didJustFinish: boolean; loop: boolean }) => void) | null = null;
  const sought: number[] = [];
  const createAudioPlayer = () => {
    const player = {
      currentTime: 0,
      play: () => {},
      pause: () => {},
      seekTo: async (at: number) => void sought.push(at),
      remove: () => void live.delete(player),
      addListener: (_: string, listener: typeof ended) => void (ended = listener),
    };
    live.add(player);
    return player;
  };
  const { Audio } = await loadNativeHelper<{ Audio: new (src: string) => { play(): Promise<void>; pause(): void; readonly paused: boolean; currentTime: number; onended: (() => void) | null } }>('browser-audio.ts', { 'expo-audio': { createAudioPlayer } });
  const sound = new Audio('a.mp3');
  assert.equal(live.size, 0);
  await sound.play();
  assert.equal(live.size, 1);
  for (const player of live) (player as { currentTime: number }).currentTime = 3;
  sound.pause();
  assert.equal(live.size, 0);
  assert.equal(sound.currentTime, 3);
  await sound.play();
  assert.deepEqual(sought, [3]);
  let done = false;
  sound.onended = () => (done = true);
  (ended as unknown as (status: { didJustFinish: boolean; loop: boolean }) => void)({ didJustFinish: true, loop: false });
  assert.equal(done, true);
  assert.equal(live.size, 0);
  assert.equal(sound.currentTime, 0);
});

test('a link that opened the app is read as the address of a page is', async () => {
  let link: string | null = null;
  const { opened } = await loadNativeHelper<{ opened: { search: string; hash: string } }>('browser-location.ts', { 'expo-linking': { getLinkingURL: () => link, createURL: () => 'app://', addEventListener: () => ({ remove() {} }) } });
  const of = (text: string | null): string[] => ((link = text), [opened.search, opened.hash]);
  assert.deepEqual(of(null), ['', '']);
  assert.deepEqual(of('app://open'), ['', '']);
  assert.deepEqual(of('app://open/a?dir=rtl&n=1#end?x'), ['?dir=rtl&n=1', '#end?x']);
  assert.deepEqual(of('https://a.dev/b#only'), ['', '#only']);
  assert.deepEqual(of('app://open?#'), ['', '']);
});

test('an address the code writes is read back until another link opens the app', async () => {
  let link: string | null = null;
  let own = (): string => 'app://';
  let tell: (() => void) | null = null;
  interface Opened { href: string; search: string; hash: string; state: unknown; replaceState(state: unknown, title?: string, to?: string | URL | null): void }
  const { opened, addressEvents } = await loadNativeHelper<{ opened: Opened; addressEvents: EventTarget }>('browser-location.ts', { 'expo-linking': { getLinkingURL: () => link, createURL: () => own(), addEventListener: (_: string, heard: () => void) => ((tell = heard), { remove: () => void (tell = null) }) } });
  const to = (address: string | URL): string => (opened.replaceState(null, '', address), opened.href);
  assert.equal(opened.href, 'app://');
  assert.equal(opened.state, null);
  assert.equal(to('?tab=two'), 'app://?tab=two');
  assert.equal(opened.search, '?tab=two');
  assert.equal(to('#end'), 'app://?tab=two#end');
  assert.equal(to('?tab=one'), 'app://?tab=one');
  assert.equal(to('/list/all'), 'app:///list/all');
  assert.equal(to('some?n=1'), 'app:///list/some?n=1');
  const url = new URL('https://a.dev/b/c?x=1');
  url.searchParams.set('x', '2');
  assert.equal(to(url), 'https://a.dev/b/c?x=2');
  assert.equal(to('/'), 'https://a.dev/');
  opened.replaceState({ at: 3 });
  assert.deepEqual([opened.state, opened.href], [{ at: 3 }, 'https://a.dev/']);
  link = 'app://open?dir=rtl';
  assert.deepEqual([opened.href, opened.search, opened.state], ['app://open?dir=rtl', '?dir=rtl', null]);
  // one that comes while the app runs is told, as going back in a browser is
  const heard: string[] = [];
  const go = (event: Event): void => void heard.push(`${event.type} ${opened.search}`);
  addressEvents.addEventListener('popstate', go);
  link = 'app://open?dir=ltr';
  (tell as (() => void) | null)?.();
  assert.deepEqual(heard, ['popstate ?dir=ltr']);
  addressEvents.removeEventListener('popstate', go);
  assert.equal(tell, null);
  link = 'exp://127.0.0.1:8081/--/home?a=1';
  assert.equal(to('/next'), 'exp://127.0.0.1:8081/--/next');
  // a build with no scheme of its own
  link = null;
  own = () => { throw new Error('no scheme'); };
  assert.equal(new URL(opened.href).protocol, 'app:');
});

/** A list of rows in a box of 100 high, 400 of content, with the box scrolled so far; and an outer page around it. */
function scrollers(at: { inner: number; outer: number }) {
  const calls: unknown[] = [];
  const box = (name: string, view: () => { top: number; height: number }, content: () => { top: number; height: number }, parentElement: object | null) => ({
    parentElement,
    getBoundingClientRect: () => ({ left: 0, width: 50, ...view() }),
    getInnerViewRef: () => ({ getBoundingClientRect: () => ({ left: 0, width: 50, ...content() }) }),
    scrollTo: (to: object) => void calls.push([name, to]),
  });
  const outer = box('outer', () => ({ top: 0, height: 300 }), () => ({ top: -at.outer, height: 900 }), null);
  const inner = box('inner', () => ({ top: 500 - at.outer, height: 100 }), () => ({ top: 500 - at.outer - at.inner, height: 400 }), { parentElement: outer });
  const row = (i: number) => ({ parentElement: { parentElement: inner }, getBoundingClientRect: () => ({ left: 0, width: 50, top: 500 - at.outer - at.inner + i * 20, height: 20 }) });
  return { calls, row };
}

test('an element is brought into view by the boxes around it, as far as is needed and no further', async () => {
  const { scrollIntoView } = await loadNativeHelper<{ scrollIntoView(node: unknown, options?: unknown): void }>('browser-box.ts', { 'react-native': {} });
  const nearest = { block: 'nearest' };
  const said = (at: { inner: number; outer: number }, row: number, options?: unknown): unknown[] => {
    const { calls, row: of } = scrollers(at);
    scrollIntoView(of(row), options);
    return calls;
  };
  assert.deepEqual(said({ inner: 0, outer: 400 }, 2, nearest), [], 'it is seen already');
  assert.deepEqual(said({ inner: 0, outer: 400 }, 7, nearest), [['inner', { x: 0, y: 60, animated: false }]], 'from below, to the lower edge');
  assert.deepEqual(said({ inner: 200, outer: 400 }, 3, { ...nearest, behavior: 'smooth' }), [['inner', { x: 0, y: 60, animated: true }]], 'from above, to the upper edge');
  assert.deepEqual(said({ inner: 0, outer: 0 }, 7, nearest), [['inner', { x: 0, y: 60, animated: false }], ['outer', { x: 0, y: 300, animated: false }]], 'the page moves as well where the list is out of view');
  assert.deepEqual(said({ inner: 0, outer: 400 }, 18), [['inner', { x: 0, y: 300, animated: false }], ['outer', { x: 0, y: 560, animated: false }]], 'no further than the end');
  assert.deepEqual(said({ inner: 0, outer: 400 }, 7, { block: 'center' })[0], ['inner', { x: 0, y: 100, animated: false }]);
  scrollIntoView(null);
});

test('a box scrolls on from where it stands, and no further than there is to scroll', async () => {
  const { scrollBoxBy } = await loadNativeHelper<{ scrollBoxBy(node: unknown, by: object): void }>('browser-box.ts', { 'react-native': {} });
  const said = (from: number, by: object): unknown => {
    const calls: unknown[] = [];
    scrollBoxBy({ scrollLeft: from, scrollTop: 5, scrollWidth: 300, clientWidth: 100, scrollHeight: 50, clientHeight: 50, scrollTo: (to: object) => void calls.push(to) }, by);
    return calls[0];
  };
  assert.deepEqual(said(40, { left: 50, behavior: 'smooth' }), { x: 90, animated: true });
  assert.deepEqual(said(180, { left: 50 }), { x: 200, animated: false });
  assert.deepEqual(said(20, { left: -50, top: 10 }), { x: 0, y: 0, animated: false });
  scrollBoxBy(null, { left: 1 });
});
