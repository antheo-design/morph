import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { launchBrowser, newSandboxPage, startServer, type SandboxBrowser } from '../../src/verify/sandbox.js';
import { performStep } from '../../src/verify/steps.js';
import { compile, verify } from '../../src/index.js';
import type { VerifyStep, WebTarget } from '../../src/types.js';
import { FIXTURES } from '../helpers.js';

// The `drag` step kind (X6) on verify's sandbox page with its virtual clock: what a page sees when a person drags.

let sandbox: SandboxBrowser;
const alive = (): void => undefined;

before(async () => {
  sandbox = await launchBrowser();
});

after(async () => {
  await sandbox.close();
});

/**
 * A page that logs, as a person's drag makes them: pointerdown, how many pointermoves while the button is down, and
 * pointerup, each with its page coordinates and the page's clock (performance.now, virtual in the sandbox); plus an
 * HTML5 draggable item and a drop zone that log dragstart, drop and dragend.
 */
async function dragPage(): Promise<{ page: Page; close: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'morph-drag-'));
  writeFileSync(
    join(dir, 'index.html'),
    [
      '<!doctype html><html><body style="margin:0">',
      '<div id="handle" style="position:absolute;left:20px;top:20px;width:40px;height:40px;background:#333">Handle</div>',
      '<div id="spot" style="position:absolute;left:220px;top:120px;width:40px;height:40px;background:#999">Spot</div>',
      '<div id="item" draggable="true" style="position:absolute;left:20px;top:200px;width:60px;height:30px;background:#c33">Item</div>',
      '<div id="zone" style="position:absolute;left:220px;top:200px;width:120px;height:60px;background:#3c3">Zone</div>',
      '<pre id="log" style="position:absolute;left:0;top:280px"></pre>',
      '<script src="log.js"></script></body></html>',
    ].join(''),
  );
  writeFileSync(
    join(dir, 'log.js'),
    [
      "const log = (s) => { document.getElementById('log').textContent += s + ';'; };",
      'let down = false;',
      'let moves = 0;',
      "const handle = document.getElementById('handle');",
      "handle.addEventListener('pointerdown', (e) => { down = true; moves = 0; handle.setPointerCapture(e.pointerId); log('down ' + e.clientX + ',' + e.clientY + ' t' + Math.round(performance.now())); });",
      "handle.addEventListener('pointermove', (e) => { if (down) { moves++; log('move ' + Math.round(e.clientX) + ',' + Math.round(e.clientY) + ' t' + Math.round(performance.now())); } });",
      "handle.addEventListener('pointerup', (e) => { down = false; log('up ' + Math.round(e.clientX) + ',' + Math.round(e.clientY) + ' moves ' + moves + ' t' + Math.round(performance.now())); });",
      "const item = document.getElementById('item');",
      "const zone = document.getElementById('zone');",
      "item.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', 'item'); log('dragstart'); });",
      "item.addEventListener('dragend', () => log('dragend'));",
      "zone.addEventListener('dragover', (e) => e.preventDefault());",
      "zone.addEventListener('drop', (e) => { e.preventDefault(); log('drop ' + e.dataTransfer.getData('text/plain')); });",
    ].join('\n'),
  );
  const server = await startServer(dir);
  const sp = await newSandboxPage(sandbox.browser, server.origin, 400, 400, 10_000);
  await sp.page.goto(`${server.origin}/index.html`, { waitUntil: 'load' });
  return {
    page: sp.page,
    close: async () => {
      await sp.context.close();
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const logOf = async (p: Page): Promise<string[]> => ((await p.locator('#log').textContent()) ?? '').split(';').filter(Boolean);
const clockAt = (p: Page): Promise<number> => p.evaluate(() => Math.round(performance.now()));

test('drag: real pointer input, pressed on the target, moved in even steps over virtual time, released at the offset', async () => {
  const { page: p, close } = await dragPage();
  try {
    const t0 = await clockAt(p);
    await performStep(p, { name: 'drag', action: 'drag', target: { text: 'Handle' }, to: { dx: 100, dy: 50 }, moves: 4, duration: 200 }, alive);
    const log = await logOf(p);
    console.log(`  ${log.join(' | ')}`);
    // the handle's centre is (40, 40); four moves of (25, 12.5) each, 50 virtual ms apart
    assert.equal(log[0], `down 40,40 t${t0}`);
    const moves = log.filter((l) => l.startsWith('move '));
    assert.deepEqual(moves.map((m) => m.replace(/ t\d+$/, '')), ['move 65,53', 'move 90,65', 'move 115,78', 'move 140,90']);
    // each move comes after its share of the duration has passed on the page's (virtual) clock
    assert.deepEqual(moves.map((m) => Number(/t(\d+)$/.exec(m)?.[1]) - t0), [50, 100, 150, 200]);
    assert.match(log[log.length - 1] ?? '', /^up 140,90 moves 4 t\d+$/);
  } finally {
    await close();
  }
});

test('drag: to another target ends on its centre', async () => {
  const { page: p, close } = await dragPage();
  try {
    await performStep(p, { name: 'drag', action: 'drag', target: { text: 'Handle' }, to: { text: 'Spot' }, moves: 2, duration: 0 }, alive);
    const log = await logOf(p);
    assert.equal(log[0]?.replace(/ t\d+$/, ''), 'down 40,40');
    assert.match(log[log.length - 1] ?? '', /^up 240,140 moves 2 /);
  } finally {
    await close();
  }
});

test('drag: a slider thumb dragged in React, Vue, Svelte and Angular matches at every step, unmount clean', { timeout: 300_000 }, async () => {
  const file = join(FIXTURES, 'DragSlider.tsx');
  const targets: WebTarget[] = ['vue', 'svelte', 'angular'];
  const compiled = await compile(file, { targets });
  for (const t of compiled.targets) assert.equal(t.status, 'clean', `${t.target}: ${JSON.stringify(t.diagnostics)}`);
  const steps: VerifyStep[] = [
    { name: 'drag right', action: 'drag', target: { role: 'slider', name: 'Volume' }, to: { dx: 80, dy: 0 } },
    { name: 'drag left past the start', action: 'drag', target: { role: 'slider', name: 'Volume' }, to: { dx: -200, dy: 6 }, moves: 8, duration: 240 },
  ];
  const r = await verify(file, { exportName: 'DragSlider', targets, compiled, steps, unmount: true });
  for (const s of r.steps ?? []) console.log(`  ${s.step} ${s.target}: ${(s.match * 100).toFixed(2)}% changedInReact=${s.changedInReact} changed ${s.changedMatch === null ? '-' : (s.changedMatch * 100).toFixed(2)}% state ${JSON.stringify(s.state)}${s.failure ? ` ${s.failure}` : ''}`);
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.pageErrors, []);
  assert.equal(r.steps?.length, steps.length * targets.length);
  for (const s of r.steps ?? []) {
    // each drag moves the thumb in React (a step that changes nothing would prove nothing)
    assert.equal(s.changedInReact, true, s.step);
    assert.equal(s.failure, undefined, `${s.target} ${s.step}`);
    assert.deepEqual(s.state, [], `${s.target} ${s.step}`);
    assert.ok(s.match >= 0.99, `${s.target} ${s.step}: ${s.match}`);
  }
  for (const l of r.leaks ?? []) assert.equal(l.clean, true, l.framework);
});

test('drag: HTML5 drag and drop from real input (whether the browser fires it is recorded)', async () => {
  const { page: p, close } = await dragPage();
  try {
    await performStep(p, { name: 'dnd', action: 'drag', target: { text: 'Item' }, to: { text: 'Zone' }, moves: 6, duration: 120 }, alive);
    const log = await logOf(p);
    console.log(`  HTML5 drag and drop: ${log.join(' | ') || '(no drag event fired)'}`);
    assert.deepEqual(log, ['dragstart', 'drop item', 'dragend']);
  } finally {
    await close();
  }
});
