import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { DETERMINISTIC_RASTER, launchBrowser, newSandboxPage, startServer, type SandboxBrowser } from '../../src/verify/sandbox.js';

/** What these pages record, read back by the tests (page-side globals). */
declare global {
  interface Window {
    stamps?: number[];
    idle?: string[];
    loads?: string[];
    /** the clock script's reseed, which every verify entry calls right before it mounts the component */
    __morphReseed?: () => void;
  }
}

// X6: the clocks a page can read besides performance.now, Date, timers and frames are on verify's virtual clock too,
// so a render does not depend on when real things happen (one test per source moved).

let sandbox: SandboxBrowser;
let dir: string;
let server: Awaited<ReturnType<typeof startServer>>;

before(async () => {
  sandbox = await launchBrowser();
  dir = mkdtempSync(join(tmpdir(), 'morph-clock-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body style="margin:0"><button id="b" style="width:80px;height:40px">B</button><div id="bg" style="width:60px;height:60px"></div></body></html>');
  writeFileSync(join(dir, 'red.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="#ff0000"/></svg>');
  server = await startServer(dir);
});

after(async () => {
  await sandbox.close();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

async function clockPage(): Promise<{ page: Page; close: () => Promise<void> }> {
  const sp = await newSandboxPage(sandbox.browser, server.origin, 300, 200, 10_000);
  await sp.page.goto(`${server.origin}/index.html`, { waitUntil: 'load' });
  return { page: sp.page, close: () => sp.context.close() };
}

const advance = (p: Page, ms: number): Promise<number> => p.evaluate((m) => window.__morphClock?.advance(m) ?? Promise.resolve(-1), ms);
const realWait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('clock: an event\'s timeStamp is the virtual time, on the same scale as performance.now', async () => {
  const { page: p, close } = await clockPage();
  try {
    await p.evaluate(() => {
      const stamps: number[] = [];
      window.stamps = stamps;
      document.getElementById('b')?.addEventListener('pointerdown', (e) => stamps.push(e.timeStamp, e.timeStamp, performance.now()));
    });
    await advance(p, 48);
    await p.mouse.move(40, 20);
    await p.mouse.down();
    await p.mouse.up();
    await realWait(200);
    await advance(p, 100);
    await p.mouse.down();
    await p.mouse.up();
    const stamps = await p.evaluate(() => window.stamps);
    // read twice: the same value; equal to performance.now when it was dispatched; real time between them is invisible
    assert.deepEqual(stamps, [48, 48, 48, 148, 148, 148]);
  } finally {
    await close();
  }
});

test('clock: document.timeline.currentTime and performance.timeOrigin are virtual', async () => {
  const { page: p, close } = await clockPage();
  try {
    await advance(p, 160);
    const read = await p.evaluate(() => ({ timeline: document.timeline.currentTime, now: performance.now(), origin: performance.timeOrigin, date: Date.now() }));
    assert.equal(read.timeline, 160);
    assert.equal(read.now, 160);
    // the origin is the virtual epoch Date counts from, so origin + now is Date.now()
    assert.equal(read.origin + read.now, read.date);
  } finally {
    await close();
  }
});

test('clock: requestIdleCallback runs on a virtual step, not when the machine is idle', async () => {
  const { page: p, close } = await clockPage();
  try {
    await p.evaluate(() => {
      const idle: string[] = [];
      window.idle = idle;
      requestIdleCallback((d) => idle.push(`at ${performance.now()} left ${d.timeRemaining()} ${d.didTimeout}`));
      const cancelled = requestIdleCallback(() => idle.push('cancelled one ran'));
      cancelIdleCallback(cancelled);
    });
    await realWait(300);
    assert.deepEqual(await p.evaluate(() => window.idle), [], 'nothing runs in real time');
    await advance(p, 16);
    assert.deepEqual(await p.evaluate(() => window.idle), ['at 16 left 50 false']);
  } finally {
    await close();
  }
});

test('clock: an image\'s load event reaches the page at the next virtual step, however long it took in real time', async () => {
  const { page: p, close } = await clockPage();
  try {
    await p.evaluate((src) => {
      const loads: string[] = [];
      window.loads = loads;
      const img = new Image();
      img.onload = () => loads.push(`load at ${performance.now()}`);
      img.src = src;
      const bad = document.createElement('img');
      bad.addEventListener('error', () => loads.push(`error at ${performance.now()}`));
      bad.setAttribute('src', '/missing.png');
    }, `${server.origin}/red.svg`);
    // the files arrive in real time, but the page does not hear of them until time moves
    await realWait(400);
    assert.deepEqual(await p.evaluate(() => window.loads), []);
    await advance(p, 16);
    const loads = await p.evaluate(() => window.loads);
    assert.deepEqual([...(loads ?? [])].sort(), ['error at 0', 'load at 0']);
  } finally {
    await close();
  }
});

test('clock: an image is held the same way however it got its source: the property, innerHTML, a cloned <template>', async () => {
  const ways = ['property', 'innerHTML', 'template'] as const;
  const seen: Record<string, string[] | undefined> = {};
  for (const way of ways) {
    const { page: p, close } = await clockPage();
    try {
      await advance(p, 32);
      await p.evaluate(
        ([how, src]) => {
          const loads: string[] = [];
          window.loads = loads;
          const record = (e: Event): void => {
            loads.push(`${e.type} at ${performance.now()}`);
          };
          const box = document.createElement('div');
          document.body.append(box);
          if (how === 'property') {
            const img = new Image();
            img.addEventListener('load', record);
            img.src = src;
            box.append(img);
          } else if (how === 'innerHTML') {
            // parsed: no property or setAttribute call; the listener is added in the same task, as framework code does
            box.innerHTML = `<img src="${src}" alt="">`;
            box.querySelector('img')?.addEventListener('load', record);
          } else {
            // Svelte and Vue clone a static template
            const t = document.createElement('template');
            t.innerHTML = `<img src="${src}" alt="">`;
            const clone = t.content.cloneNode(true);
            const img = clone instanceof DocumentFragment ? clone.querySelector('img') : null;
            img?.addEventListener('load', record);
            box.append(clone);
          }
        },
        [way, `${server.origin}/red.svg?${way}`] as const,
      );
      // the image arrives in real time; the page hears of it only when time moves
      await realWait(400);
      assert.deepEqual(await p.evaluate(() => window.loads), [], `${way}: nothing before the step`);
      await advance(p, 16);
      seen[way] = await p.evaluate(() => window.loads);
    } finally {
      await close();
    }
  }
  assert.deepEqual(seen, { property: ['load at 32'], innerHTML: ['load at 32'], template: ['load at 32'] });
});

test('clock: an SVG <image href> and a <picture> <source> are held to the next step too', async () => {
  const seen: Record<string, string[] | undefined> = {};
  for (const way of ['svg-image', 'picture'] as const) {
    const { page: p, close } = await clockPage();
    try {
      await advance(p, 32);
      await p.evaluate(
        ([how, src]) => {
          const loads: string[] = [];
          window.loads = loads;
          const record = (e: Event): void => {
            loads.push(`${e.type} at ${performance.now()}`);
          };
          const box = document.createElement('div');
          document.body.append(box);
          if (how === 'svg-image') {
            box.innerHTML = `<svg width="60" height="60"><image href="${src}" width="60" height="60"/></svg>`;
            box.querySelector('image')?.addEventListener('load', record);
          } else {
            box.innerHTML = `<picture><source srcset="${src}" type="image/svg+xml"><img src="/missing.png" alt=""></picture>`;
            box.querySelector('img')?.addEventListener('load', record);
          }
        },
        [way, `${server.origin}/red.svg?${way}`] as const,
      );
      await realWait(400);
      assert.deepEqual(await p.evaluate(() => window.loads), [], `${way}: nothing before the step`);
      await advance(p, 16);
      seen[way] = await p.evaluate(() => window.loads);
    } finally {
      await close();
    }
  }
  assert.deepEqual(seen, { 'svg-image': ['load at 32'], picture: ['load at 32'] });
});

test('random: Math.random, crypto.getRandomValues and randomUUID are seeded: the same page twice gives the same values, and two pages asking in the same order get the same values', async () => {
  const draw = async (): Promise<{ math: number[]; bytes: number[]; uuid: string }> => {
    const { page: p, close } = await clockPage();
    try {
      return await p.evaluate(() => ({ math: [Math.random(), Math.random(), Math.random()], bytes: [...crypto.getRandomValues(new Uint8Array(4))], uuid: crypto.randomUUID() }));
    } finally {
      await close();
    }
  };
  const first = await draw();
  const second = await draw();
  assert.deepEqual(second, first, 'the same page twice');
  assert.ok(first.math.every((v) => v >= 0 && v < 1) && new Set(first.math).size === 3, JSON.stringify(first.math));
  assert.match(first.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  // another page (other markup, other work first) that asks in the same order draws the same values
  const { page: p, close } = await clockPage();
  try {
    await p.evaluate(() => {
      document.body.append(document.createElement('section'));
    });
    await advance(p, 48);
    const other = await p.evaluate(() => ({ math: [Math.random(), Math.random(), Math.random()], bytes: [...crypto.getRandomValues(new Uint8Array(4))], uuid: crypto.randomUUID() }));
    assert.deepEqual(other, first, 'two pages, same order');
    // and a page that asks in another order draws other values for the same call
    const reordered = await p.evaluate(() => Math.random());
    assert.notEqual(reordered, first.math[0]);
  } finally {
    await close();
  }
});

test('random: a page whose imports draw numbers at load and one whose imports draw none give the component the same first values (the entry reseeds before it mounts)', async () => {
  const firstValues = async (drawnAtLoad: number): Promise<number[]> => {
    const { page: p, close } = await clockPage();
    try {
      return await p.evaluate((n) => {
        // an imported module (a framework runtime) drawing numbers when it loads
        for (let i = 0; i < n; i++) Math.random();
        // what every verify entry does right before it mounts
        window.__morphReseed?.();
        // the component's own first draws
        return [Math.random(), Math.random(), Math.random()];
      }, drawnAtLoad);
    } finally {
      await close();
    }
  };
  const none = await firstValues(0);
  const some = await firstValues(37);
  assert.deepEqual(some, none);
});

test('clock: a CSS background image is decoded and painted before the step it appears on ends', async () => {
  const { page: p, close } = await clockPage();
  try {
    await advance(p, 16);
    await p.evaluate((src) => {
      const el = document.getElementById('bg');
      if (el) el.style.backgroundImage = `url("${src}")`;
    }, `${server.origin}/red.svg`);
    await advance(p, 16);
    const png = await p.screenshot({ clip: { x: 0, y: 40, width: 60, height: 60 } });
    // the middle of the box is the image's red, in the shot taken right after the step
    const { PNG } = await import('pngjs');
    const img = PNG.sync.read(png);
    const k = (30 * img.width + 30) * 4;
    assert.deepEqual([img.data[k], img.data[k + 1], img.data[k + 2]], [255, 0, 0]);
  } finally {
    await close();
  }
});

test('raster: Chrome rasters on the CPU (GPU raster of transformed photos differed between runs)', () => {
  assert.deepEqual(DETERMINISTIC_RASTER, ['--disable-gpu-rasterization']);
});
