import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Browser, BrowserContext, BrowserServer, Page } from 'playwright-core';
import { cleanup } from '../utils/cleanup.js';
import { isInside, resolveInside } from '../utils/fs-safe.js';

/** The CSP every sandbox page is served with: only its own origin, no network connections at all. */
const SANDBOX_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

export interface SandboxServer {
  origin: string;
  close: () => Promise<void>;
}

/** Serves one folder on 127.0.0.1 at an ephemeral port, refusing anything outside it; registered for cleanup. */
/**
 * Serves the page files from `root`; with `assets`, a path not found there is looked up in that folder too (a site's
 * public files, so `/photos/1.jpg` loads as it does on the site). Both stay on the sandbox's own origin and are checked
 * with the same path rules.
 */
export async function startServer(root: string, assets: string | null = null): Promise<SandboxServer> {
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      // malformed percent-encoding (e.g. /%E0%A4%A): a bad request, not a crash
      res.writeHead(400).end();
      return;
    }
    const rel = pathname.replace(/^\/+/, '') || 'index.html';
    if (!isInside(root, rel)) {
      res.writeHead(403).end();
      return;
    }
    let file = resolveInside(root, rel);
    if ((!existsSync(file) || !statSync(file).isFile()) && assets && isInside(assets, rel)) file = resolveInside(assets, rel);
    if (!existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy': SANDBOX_CSP,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(readFileSync(file));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  const shut = (): Promise<void> =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  const dispose = cleanup.add(`server :${port}`, shut, () => {
    server.closeAllConnections();
    server.close();
  });
  return { origin: `http://127.0.0.1:${port}`, close: dispose };
}

export interface SandboxBrowser {
  browser: Browser;
  /** the browser's OS process id, for leak checks */
  pid: number | null;
  close: () => Promise<void>;
}

/**
 * Playwright drives Chrome for `verify` only, so it is an optional dependency: converting never needs it, and a missing
 * install says what to add.
 */
async function loadChromium(): Promise<typeof import('playwright-core').chromium> {
  try {
    return (await import('playwright-core')).chromium;
  } catch {
    throw new Error('verify needs the optional dependency playwright-core (npm install playwright-core) and an installed Chrome.');
  }
}

/**
 * X6 (determinism): with GPU rasterization, Chrome's raster of photos in 3D-transformed layers differed between runs of
 * the same page with the same DOM and styles (measured on carousels/variants/turntable.tsx: React's own idle shot
 * differed from run to run by 64,657 to 131,566 pixels, every card's transform string identical). Rasterizing on the CPU
 * gave the same pixels in every run. One flag; nothing compared changes.
 */
export const DETERMINISTIC_RASTER = ['--disable-gpu-rasterization'];

/**
 * One smoothing for all text. Chrome colours the edges of letters (subpixel smoothing) on a layer it knows to be opaque
 * and greys them on any other, and which layer a floating box lands on is Chrome's own bookkeeping: the same box, at the
 * same place, with the same letters, gave 61.86% beside React's popover, where the average of each pixel's three
 * channels was equal. No person sees it, and nothing a page does decides it, so it is no part of the comparison.
 */
export const ONE_TEXT_SMOOTHING = ['--disable-lcd-text'];

/** Waits for `work` to end, for `ms` at most. No timer is left behind: it would keep the process alive once all is done. */
export async function waitAtMost(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** Headless Chrome (the installed one unless a path is given), registered so it is killed however the run ends. */
export async function launchBrowser(executablePath?: string): Promise<SandboxBrowser> {
  // a machine or a run that must not start a browser says so (a shared computer, a build step); nothing is launched
  if (process.env.MORPH_NO_BROWSER) throw new Error('A browser is needed for this check, and MORPH_NO_BROWSER is set.');
  const launchOptions = {
    headless: true,
    // the cleanup registry owns SIGINT/SIGTERM: Playwright's own handlers would exit before our cleanup finishes
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    args: ['--disable-gpu-sandbox', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--force-device-scale-factor=1', '--hide-scrollbars', '--font-render-hinting=none', ...DETERMINISTIC_RASTER, ...ONE_TEXT_SMOOTHING],
    ...(executablePath ? { executablePath } : { channel: 'chrome' }),
  };
  const chromium = await loadChromium();
  const server: BrowserServer = await chromium.launchServer(launchOptions);
  const proc = server.process();
  const kill = (): void => {
    try {
      proc.kill('SIGKILL');
    } catch {
      // already gone
      return;
    }
  };
  let browser: Browser;
  try {
    browser = await chromium.connect(server.wsEndpoint());
  } catch (error) {
    await server.close().catch(kill);
    throw error;
  }
  const dispose = cleanup.add(
    `browser ${proc.pid ?? '?'}`,
    async () => {
      await browser.close().catch(() => undefined);
      // close normally; if that hangs (a renderer stuck in a loop), kill the process
      await waitAtMost(server.close(), 3000);
      if (proc.exitCode === null && proc.signalCode === null) kill();
    },
    kill,
  );
  return { browser, pid: proc.pid ?? null, close: dispose };
}

export interface SandboxPage {
  page: Page;
  context: BrowserContext;
  /** every request the sandbox refused */
  blocked: string[];
  errors: string[];
}

/**
 * A page that can only talk to the sandbox origin: every other request (and every WebSocket) is aborted, service
 * workers are blocked, and the virtual clock is installed before any page script runs. `probe`, when given, is
 * installed right after the clock (so it sees the virtual timers), still before any page script.
 */
export async function newSandboxPage(browser: Browser, origin: string, width: number, height: number, timeoutMs: number, probe?: string): Promise<SandboxPage> {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block', reducedMotion: 'no-preference', colorScheme: 'light', locale: 'en-US', timezoneId: 'UTC' });
  const blocked: string[] = [];
  const errors: string[] = [];
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (url === origin || url.startsWith(`${origin}/`)) await route.continue();
    else {
      blocked.push(url);
      await route.abort('blockedbyclient');
    }
  });
  await context.routeWebSocket(/.*/, (ws) => {
    blocked.push(ws.url());
    void ws.close();
  });
  await context.addInitScript({ content: CLOCK_SCRIPT });
  await context.addInitScript({ content: NAVIGATION_GUARD });
  if (probe) await context.addInitScript({ content: probe });
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);
  page.setDefaultNavigationTimeout(timeoutMs);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return { page, context, blocked, errors };
}

/**
 * The page never leaves itself: a link, a form, `location.href = …` or a reload that would load another document is
 * cancelled through the Navigation API's `navigate` event, which fires after the click (or the code) that started it
 * has run in full, so every handler still runs and nothing is prevented on the event itself. Same-document navigations
 * (a hash change, `history.pushState`) pass. Navigations Playwright starts itself (`page.goto`) are not page-initiated,
 * fire no cancelable event, and still meet the route guard.
 */
const NAVIGATION_GUARD = `(() => {
  const nav = window.navigation;
  if (!nav || typeof nav.addEventListener !== 'function') return;
  nav.addEventListener('navigate', (event) => {
    if (event.destination && event.destination.sameDocument) return;
    if (event.cancelable) event.preventDefault();
  });
})();`;

/**
 * A steppable virtual clock, installed before page scripts: performance.now, Date, timers and requestAnimationFrame
 * follow `window.__morphClock.advance(ms)` in 16 ms frames, and every CSS transition, CSS animation and Web Animation
 * is paused and seeked to the same virtual time. React, Vue and Svelte renders therefore land on the same frame, while
 * hovers and presses still animate when time is stepped.
 */
const CLOCK_SCRIPT = `(() => {
  const realTimeout = window.setTimeout.bind(window);
  const realRaf = window.requestAnimationFrame.bind(window);
  const BASE = 1700000000000;
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const frames = new Map();
  const started = new WeakMap();
  const RealDate = Date;
  performance.now = () => now;
  class VirtualDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(BASE + now); else super(...args); }
    static now() { return BASE + now; }
  }
  window.Date = VirtualDate;
  window.setTimeout = (fn, ms = 0, ...args) => { const id = nextId++; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn, args, every: null }); return id; };
  window.setInterval = (fn, ms = 0, ...args) => { const id = nextId++; const every = Math.max(1, Number(ms) || 0); timers.set(id, { at: now + every, fn, args, every }); return id; };
  window.clearTimeout = (id) => { timers.delete(id); };
  window.clearInterval = (id) => { timers.delete(id); };
  window.requestAnimationFrame = (cb) => { const id = nextId++; frames.set(id, cb); return id; };
  window.cancelAnimationFrame = (id) => { frames.delete(id); };
  // X6 (determinism): the other clocks a page can read are put on the virtual one too.
  // An event's timeStamp is on performance.now's scale: it reads the virtual time when it is first read (input that
  // arrives between two steps is at the time of the step before it), the same value every later read.
  const stamps = new WeakMap();
  Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get() { if (!stamps.has(this)) stamps.set(this, now); return stamps.get(this); } });
  // document.timeline is the clock Web Animations run on (sync below seeks each one); code that reads it reads virtual time
  if (window.AnimationTimeline) Object.defineProperty(AnimationTimeline.prototype, 'currentTime', { configurable: true, get() { return now; } });
  // the page's time origin is the virtual epoch Date counts from, not the real moment the page loaded
  Object.defineProperty(performance, 'timeOrigin', { configurable: true, get() { return BASE; } });
  // idle callbacks run on the virtual clock (a real idle period comes when the machine allows, not at a set frame)
  window.requestIdleCallback = (cb, opts) => window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 1);
  window.cancelIdleCallback = (id) => window.clearTimeout(id);
  // X6: random numbers are seeded, the same seed on every page (mulberry32 from RANDOM_SEED): Math.random,
  // crypto.getRandomValues and crypto.randomUUID. This makes each page's own sequence repeatable from run to run, and
  // makes two pages draw the same values only when they ask for random numbers in the same order, which a faithful
  // conversion does; one that asks in another order still draws other values, and verify shows it.
  const RANDOM_SEED = 0x9e3779b9;
  let seed = RANDOM_SEED >>> 0;
  const nextRandom = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = nextRandom;
  // X6: the entry calls this right before it mounts the component (verify/bundle.ts), after the page's imports ran: a
  // framework that draws random numbers when it loads (react-dom draws its internal keys) would otherwise have shifted
  // the sequence, so each framework's component code would start from a different value. Not covered: a framework that
  // draws during mount or render still shifts its page (measured: see tests/visual/sandbox-clock.test.ts and the report).
  window.__morphReseed = () => { seed = RANDOM_SEED >>> 0; };
  if (window.crypto) {
    const fill = function (array) {
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(nextRandom() * 256);
      return array;
    };
    Object.defineProperty(Crypto.prototype, 'getRandomValues', { configurable: true, writable: true, value: fill });
    Object.defineProperty(Crypto.prototype, 'randomUUID', {
      configurable: true,
      writable: true,
      value: function () {
        const b = fill(new Uint8Array(16));
        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;
        const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
        return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
      },
    });
  }
  // An image arrives when the network and decoder are done, in real time: its load or error event would reach the page
  // at whatever virtual frame is current then. Each image's events are held and handed over at the next step, after
  // the step has waited (real time, at most IMAGE_WAIT ms) for every image still loading, so the page meets its images at
  // the same virtual frame every run.
  const IMAGE_WAIT = 3000;
  const pendingImages = new Map();
  const heldImages = [];
  const watched = new WeakSet();
  const watchImage = (img) => {
    pendingImages.set(img, Date.prototype.getTime.call(new RealDate()));
    if (watched.has(img)) return;
    watched.add(img);
    const hold = (e) => {
      if (!e.isTrusted) return;
      e.stopImmediatePropagation();
      pendingImages.delete(img);
      heldImages.push([img, e.type]);
    };
    img.addEventListener('load', hold, true);
    img.addEventListener('error', hold, true);
  };
  const srcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  const srcsetDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'srcset');
  for (const [name, desc] of [['src', srcDesc], ['srcset', srcsetDesc]]) {
    if (!desc || !desc.set) continue;
    Object.defineProperty(HTMLImageElement.prototype, name, { configurable: true, enumerable: desc.enumerable, get: desc.get, set(v) { watchImage(this); desc.set.call(this, v); } });
  }
  const realSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (this instanceof HTMLImageElement && (String(name).toLowerCase() === 'src' || String(name).toLowerCase() === 'srcset')) watchImage(this);
    return realSetAttribute.call(this, name, value);
  };
  // A CSS background image (url(...) in a style) is fetched and decoded in real time too, and painted on whatever frame
  // it is ready: every element whose style or class changes, or that is added, is looked at on the next step, each new
  // url is decoded (real time, at most IMAGE_WAIT ms) and a real frame is let pass to paint it, before time moves.
  const touched = new Set();
  const decodes = new Map();
  // An image whose source arrives by HTML parsing (innerHTML, a cloned <template>, insertAdjacentHTML), setAttributeNS
  // or a <picture> <source> never meets the property and setAttribute paths above: the observer below watches it when
  // it is added or its source attributes change. The observer's callback is a microtask, run at the end of the task
  // that added the image, and an image's load or error event is always a later task, so the hold is in place before the
  // event (tests/visual/sandbox-clock.test.ts proves the three ways give the same virtual time). An image already
  // complete when first seen (loaded before, or served from memory at once) is not held.
  const IMAGE_ATTRS = ['src', 'srcset', 'sizes', 'href', 'xlink:href'];
  const watchFromDom = (el) => {
    if (el instanceof HTMLImageElement) {
      if ((el.getAttribute('src') || el.getAttribute('srcset')) && !el.complete) watchImage(el);
    } else if (window.SVGImageElement && el instanceof SVGImageElement) {
      if (!watched.has(el) && (el.getAttribute('href') || el.getAttribute('xlink:href'))) watchImage(el);
    } else if (el instanceof HTMLSourceElement && el.parentElement instanceof HTMLPictureElement) {
      const img = el.parentElement.querySelector('img');
      if (img && !img.complete) watchImage(img);
    }
  };
  const notice = (node) => {
    if (!node || node.nodeType !== 1) return;
    touched.add(node);
    watchFromDom(node);
    for (const el of node.querySelectorAll('*')) { touched.add(el); watchFromDom(el); }
  };
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') {
        touched.add(r.target);
        if (IMAGE_ATTRS.includes(r.attributeName)) watchFromDom(r.target);
      } else for (const n of r.addedNodes) notice(n);
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', ...IMAGE_ATTRS] });
  const urlsIn = (v) => {
    const out = [];
    const re = /url\\(\\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\\s*\\)/g;
    let m;
    while ((m = re.exec(v))) out.push(m[1] ?? m[2] ?? m[3] ?? '');
    return out;
  };
  const settleBackgrounds = async () => {
    const waits = [];
    for (const el of touched) {
      if (!el.isConnected) continue;
      const v = getComputedStyle(el).backgroundImage;
      if (!v || v.indexOf('url(') < 0) continue;
      for (const u of urlsIn(v)) {
        if (!u || decodes.has(u)) continue;
        const img = document.createElement('img');
        const done = { ready: false };
        decodes.set(u, done);
        srcDesc.set.call(img, u);
        waits.push(img.decode().then(() => undefined, () => undefined).then(() => { done.ready = true; }));
      }
    }
    touched.clear();
    if (!waits.length) return;
    await Promise.race([Promise.all(waits), new Promise((resolve) => realTimeout(resolve, IMAGE_WAIT))]);
    // the decoded image is painted on the next real frames
    await new Promise((resolve) => realRaf(() => resolve()));
    await new Promise((resolve) => realRaf(() => resolve()));
  };
  const settleImages = async () => {
    for (;;) {
      const nowReal = Date.prototype.getTime.call(new RealDate());
      // an image leaves the wait when its event is held (above), or after IMAGE_WAIT (one that never loads: lazy, offscreen)
      for (const [img, since] of pendingImages) if (nowReal - since > IMAGE_WAIT) pendingImages.delete(img);
      if (!pendingImages.size) break;
      await new Promise((resolve) => realTimeout(resolve, 5));
    }
    // a complete image's event may still be queued: one real turn lets it reach the hold
    await new Promise((resolve) => realTimeout(resolve, 0));
    for (const [img, type] of heldImages.splice(0)) run(() => img.dispatchEvent(new Event(type)), []);
  };
  // An animation whose virtual time has reached its end is finished, not held paused past it: its finish handlers run as
  // they would in a browser (Svelte removes an element after its out: transition, motion commits its final style and
  // cancels), so an exit completes on the virtual clock instead of never.
  const sync = () => {
    for (const a of document.getAnimations()) {
      if (!started.has(a)) started.set(a, now);
      const t = now - started.get(a);
      try {
        const end = a.effect ? a.effect.getComputedTiming().endTime : Infinity;
        if (a.playState !== 'finished' && a.playbackRate > 0 && Number.isFinite(end) && t >= end) {
          if (a.playState === 'paused') a.play();
          a.finish();
          continue;
        }
        if (a.playState === 'finished') continue;
        a.pause(); a.currentTime = t;
      } catch (e) { /* a finished, detached animation */ }
    }
  };
  // Observers report on virtual steps too: their real callbacks come on real frames, which arrive at a different virtual
  // time under load, so a component that waits to be on screen (or sized) would start a different number of frames in.
  const observers = new Set();
  const rectOf = (el) => el.getBoundingClientRect();
  const visible = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  const contentSize = (el) => {
    const cs = getComputedStyle(el);
    const w = Math.max(0, el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    const h = Math.max(0, el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
    return { w, h };
  };
  class VirtualIntersectionObserver {
    constructor(cb, options) { this.cb = cb; this.options = options || {}; this.root = this.options.root || null; this.rootMargin = this.options.rootMargin || '0px'; this.thresholds = [].concat(this.options.threshold ?? 0); this.seen = new Map(); observers.add(this); }
    observe(el) { if (!this.seen.has(el)) this.seen.set(el, null); }
    unobserve(el) { this.seen.delete(el); }
    disconnect() { this.seen.clear(); observers.delete(this); }
    takeRecords() { return []; }
    check() {
      const entries = [];
      for (const [el, was] of this.seen) {
        const r = rectOf(el);
        const is = visible(r);
        if (was === is) continue;
        this.seen.set(el, is);
        entries.push({ target: el, isIntersecting: is, intersectionRatio: is ? 1 : 0, boundingClientRect: r, intersectionRect: is ? r : new DOMRect(), rootBounds: new DOMRect(0, 0, innerWidth, innerHeight), time: now });
      }
      if (entries.length) run(this.cb, [entries, this]);
    }
  }
  class VirtualResizeObserver {
    constructor(cb) { this.cb = cb; this.seen = new Map(); observers.add(this); }
    observe(el) { if (!this.seen.has(el)) this.seen.set(el, null); }
    unobserve(el) { this.seen.delete(el); }
    disconnect() { this.seen.clear(); observers.delete(this); }
    check() {
      const entries = [];
      for (const [el, was] of this.seen) {
        const { w, h } = contentSize(el);
        if (was && was.w === w && was.h === h) continue;
        this.seen.set(el, { w, h });
        const r = rectOf(el);
        entries.push({ target: el, contentRect: new DOMRect(0, 0, w, h), borderBoxSize: [{ inlineSize: r.width, blockSize: r.height }], contentBoxSize: [{ inlineSize: w, blockSize: h }], devicePixelContentBoxSize: [{ inlineSize: w * devicePixelRatio, blockSize: h * devicePixelRatio }] });
      }
      if (entries.length) run(this.cb, [entries, this]);
    }
  }
  window.IntersectionObserver = VirtualIntersectionObserver;
  window.ResizeObserver = VirtualResizeObserver;
  // Shaders compiled in parallel finish on the GPU's own time; code that waits for them would start its animation a
  // real-time-dependent number of frames in. Without the extension a program is ready when linked, the same every run.
  for (const Ctx of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!Ctx) continue;
    const getExtension = Ctx.prototype.getExtension;
    const getSupported = Ctx.prototype.getSupportedExtensions;
    Ctx.prototype.getExtension = function (name) { return name === 'KHR_parallel_shader_compile' ? null : getExtension.call(this, name); };
    Ctx.prototype.getSupportedExtensions = function () { return (getSupported.call(this) || []).filter((n) => n !== 'KHR_parallel_shader_compile'); };
  }
  const run = (fn, args) => { try { if (typeof fn === 'function') fn(...args); } catch (e) { setTimeoutReport(e); } };
  const setTimeoutReport = (e) => realTimeout(() => { throw e; }, 0);
  const step = async (dt) => {
    // X6: images still loading are waited for, and their held events handed over, before time moves
    if (pendingImages.size || heldImages.length) await settleImages();
    now += dt;
    for (const o of [...observers]) o.check();
    for (;;) {
      let due = null;
      for (const [id, t] of timers) if (t.at <= now && (!due || t.at < due[1].at)) due = [id, t];
      if (!due) break;
      const [id, t] = due;
      if (t.every) t.at += t.every; else timers.delete(id);
      run(t.fn, t.args);
    }
    const batch = [...frames.entries()];
    frames.clear();
    for (const [, cb] of batch) run(cb, [now]);
    // X6: background images the page now shows are decoded and painted before the frame counts
    if (touched.size) await settleBackgrounds();
    await new Promise((resolve) => realRaf(() => resolve()));
    sync();
    await new Promise((resolve) => realTimeout(resolve, 0));
  };
  window.__morphClock = {
    async advance(ms) {
      let left = ms;
      if (left <= 0) { await step(0); return now; }
      while (left > 0) { const dt = Math.min(16, left); await step(dt); left -= dt; }
      return now;
    },
    // Jumps ms ahead firing only the timers due on the way, in order, each at its own time, and no frames: the unmount
    // check uses it to see whether a timeout re-arms without stepping seconds frame by frame. A few microtask turns
    // after each callback let a promise-based re-arm happen in its place.
    async elapse(ms) {
      const end = now + Math.max(0, ms);
      for (let fired = 0; fired < 100000; fired++) {
        let due = null;
        for (const [id, t] of timers) if (t.at <= end && (!due || t.at < due[1].at)) due = [id, t];
        if (!due) break;
        const [id, t] = due;
        now = Math.max(now, t.at);
        if (t.every) t.at += t.every; else timers.delete(id);
        run(t.fn, t.args);
        await null; await null; await null;
      }
      now = end;
      await new Promise((resolve) => realRaf(() => resolve()));
      sync();
      await new Promise((resolve) => realTimeout(resolve, 0));
      return now;
    },
    now: () => now,
  };
})();`;
