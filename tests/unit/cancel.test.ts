/**
 * An abort signal stops the work it was given to, wherever that is: a compile between its steps, a verify while its
 * browser starts or a page hangs, a gate, an assisted run. Each rejects with the signal's own reason, and what was
 * opened is closed. The browser is a stand-in: what is tested is the joining of the caller's signal to the run.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import { compile } from '../../src/index.js';
import { runRepair } from '../../src/ai/repair.js';
import { runGate } from '../../src/gate.js';
import { runVerify, verifyWith } from '../../src/verify/runner.js';
import type { SandboxBrowser } from '../../src/verify/sandbox.js';
import { cleanup } from '../../src/utils/cleanup.js';
import { STAMP, VUE_CORRECT, scripted } from '../assist-writers.js';
import { FIXTURES, tempProject } from '../helpers.js';

const BADGE = 'export function Badge({ text = "New" }: { text?: string }) {\n  return <span className="badge">{text}</span>;\n}\n';
const PRESS = join(FIXTURES, 'PressButton.tsx');
const TABS = join(FIXTURES, 'StepTabs.tsx');

const listeners = (signal: AbortSignal): number => getEventListeners(signal, 'abort').length;

/** Aborts on the next turn of the event loop the work leaves room for: nothing is heard before the work lets go. */
function abortSoon(): { signal: AbortSignal; reason: Error } {
  const stop = new AbortController();
  const reason = new Error('no longer wanted');
  setTimeout(() => stop.abort(reason), 1);
  return { signal: stop.signal, reason };
}

test('compile: an abort asked for while it runs is heard before the next target', { timeout: 120_000 }, async () => {
  const targets = ['vue', 'svelte', 'angular', 'react-native'] as const;
  // (formatting a file waits for modules to load, and so hears it by chance: the second time the files are at hand)
  await compile(TABS, { targets: [...targets] });
  const { signal, reason } = abortSoon();
  await assert.rejects(compile(TABS, { targets: [...targets], signal }), (error) => error === reason);
});

test('compile: two that take turns give what each gives alone', { timeout: 240_000 }, async () => {
  const targets = ['vue', 'svelte', 'angular', 'react-native'] as const;
  const alone = [await compile(TABS, { targets: [...targets] }), await compile(PRESS, { targets: [...targets] })];
  // with a signal each lets the other in between its steps
  const { signal } = new AbortController();
  const together = await Promise.all([compile(TABS, { targets: [...targets], signal }), compile(PRESS, { targets: [...targets], signal })]);
  assert.deepEqual(together.map((r) => r.targets), alone.map((r) => r.targets));
  assert.equal(listeners(signal), 0);
});

test('verify: a signal that has already aborted starts nothing', async () => {
  const reason = new Error('too late');
  await assert.rejects(runVerify(PRESS, { targets: ['vue'], signal: AbortSignal.abort(reason) }), (error) => error === reason);
  assert.equal(cleanup.size, 0);
});

test('verify: an abort while it compiles stops it before any browser is started', { timeout: 120_000 }, async () => {
  const { signal, reason } = abortSoon();
  await assert.rejects(runVerify(PRESS, { targets: ['vue'], signal }), (error) => error === reason);
  assert.equal(listeners(signal), 0);
  assert.equal(cleanup.size, 0);
});

/** A browser whose pages do what `goto` does; it counts how often it was closed. */
function standInBrowser(goto: (url: string) => Promise<void>): { opened: SandboxBrowser; closed: () => number } {
  const nothing = async (): Promise<void> => undefined;
  const page = { setDefaultTimeout: () => undefined, setDefaultNavigationTimeout: () => undefined, on: () => undefined, goto };
  const context = { route: nothing, routeWebSocket: nothing, addInitScript: nothing, newPage: async () => page, close: nothing };
  let closed = 0;
  // only what the sandbox asks of it
  const browser = { newContext: async () => context } as unknown as Browser;
  return {
    opened: {
      browser,
      pid: null,
      close: async () => {
        closed++;
      },
    },
    closed: () => closed,
  };
}

/** Runs `work` with a temporary folder of its own, so that what it leaves there can be seen. */
async function inOwnTemp(work: (temp: string) => Promise<void>): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), 'morph-cancel-'));
  const names = ['TEMP', 'TMP', 'TMPDIR'] as const;
  const saved = names.map((name) => process.env[name]);
  for (const name of names) process.env[name] = temp;
  try {
    await work(temp);
  } finally {
    for (const [i, name] of names.entries()) {
      const value = saved[i];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('verify: an abort while a page hangs closes the browser, the server and the temporary folder', { timeout: 120_000 }, async () => {
  await inOwnTemp(async (temp) => {
    const stop = new AbortController();
    const reason = new Error('the user pressed stop');
    let origin = '';
    let stoppedAt = 0;
    const { opened, closed } = standInBrowser((url) => {
      origin = new URL(url).origin;
      stoppedAt = Date.now();
      stop.abort(reason);
      return new Promise<void>(() => undefined);
    });
    await assert.rejects(verifyWith(async () => opened, PRESS, { targets: ['vue'], signal: stop.signal }), (error) => error === reason);
    assert.ok(Date.now() - stoppedAt < 5000, 'it did not wait for the page');
    assert.equal(closed(), 1);
    await assert.rejects(fetch(`${origin}/react.html`), 'the server is closed');
    assert.deepEqual(readdirSync(temp).filter((n) => n.startsWith('antheo-morph-')), []);
    assert.equal(listeners(stop.signal), 0);
  });
});

test('verify: a browser that is still starting when the run is aborted is closed once it has started', { timeout: 120_000 }, async () => {
  await inOwnTemp(async (temp) => {
    const stop = new AbortController();
    const reason = new Error('the user pressed stop');
    const { opened, closed } = standInBrowser(async () => undefined);
    let started = (_: SandboxBrowser): void => undefined;
    const run = verifyWith(
      () => {
        setTimeout(() => stop.abort(reason), 1);
        return new Promise<SandboxBrowser>((done) => (started = done));
      },
      PRESS,
      { targets: ['vue'], signal: stop.signal },
    );
    await assert.rejects(run, (error) => error === reason);
    assert.deepEqual(readdirSync(temp).filter((n) => n.startsWith('antheo-morph-')), []);
    assert.equal(closed(), 0);
    started(opened);
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(closed(), 1);
  });
});

test('gate: an abort is the end of the run, not a gate that failed', { timeout: 120_000 }, async () => {
  const p = tempProject({ 'Badge.tsx': BADGE });
  try {
    const own = (await compile(p.file('Badge.tsx'), { targets: ['vue'] })).targets[0]?.files.find((f) => f.kind === 'component');
    writeFileSync(p.file('Badge.vue'), own?.contents ?? '');
    const { signal, reason } = abortSoon();
    await assert.rejects(runGate(p.file('Badge.tsx'), [p.file('Badge.vue')], { target: 'vue', signal }), (error) => error === reason);
    assert.equal(listeners(signal), 0);
  } finally {
    p.remove();
  }
});

test('assisted: an abort ends the run without waiting for the writer, which is told', { timeout: 120_000 }, async () => {
  const stop = new AbortController();
  const reason = new Error('the user pressed stop');
  let told: unknown;
  const run = runRepair(STAMP, {
    target: 'vue',
    signal: stop.signal,
    writer: (request) => {
      setTimeout(() => stop.abort(reason), 1);
      request.signal?.addEventListener('abort', () => (told = request.signal?.reason), { once: true });
      return new Promise<string>(() => undefined);
    },
  });
  await assert.rejects(run, (error) => error === reason);
  assert.equal(told, reason);
});

test('assisted: an abort after the writer has answered is not counted as an attempt that failed', { timeout: 120_000 }, async () => {
  const stop = new AbortController();
  const reason = new Error('the user pressed stop');
  const { writer, calls } = scripted([VUE_CORRECT]);
  const run = runRepair(STAMP, {
    target: 'vue',
    signal: stop.signal,
    writer: async (request) => {
      const reply = await writer(request);
      setTimeout(() => stop.abort(reason), 1);
      return reply;
    },
  });
  await assert.rejects(run, (error) => error === reason);
  assert.equal(calls.length, 1);
  assert.equal(listeners(stop.signal), 0);
});
