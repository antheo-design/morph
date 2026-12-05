import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { launchBrowser, newSandboxPage, startServer, type SandboxBrowser } from '../../src/verify/sandbox.js';
import { StepError, checkSteps, collectFacts, diffFacts, performStep, type StepFacts } from '../../src/verify/steps.js';

// The step checker's DOM facts and locators, on hand-written pages: what one framework renders against another.

let sandbox: SandboxBrowser;
let page: Page;
const alive = (): void => undefined;

before(async () => {
  sandbox = await launchBrowser();
  page = await sandbox.browser.newPage();
});

after(async () => {
  await sandbox.close();
});

async function factsOf(body: string, focus?: string): Promise<StepFacts> {
  await page.setContent(`<!doctype html><html><body>${body}</body></html>`);
  if (focus) await page.focus(focus);
  return collectFacts(page, alive);
}

/** A closed accordion item as Radix renders it: the closed panel is not in the DOM. */
const radixItem = (panel = ''): string =>
  `<div id="root"><div data-state="closed" data-orientation="vertical"><h3 data-state="closed"><button id="q" aria-expanded="false" data-state="closed">What are the shipping options?</button></h3>${panel}</div></div>`;

test('steps facts: text nobody meets does not change a name', async () => {
  const react = await factsOf(radixItem());
  assert.ok(react.some(([k]) => k === 'div "What are the shipping options?" data-state'), JSON.stringify(react));
  const kept = [
    '<div hidden data-state="closed">Standard shipping takes three days.</div>',
    '<div style="display:none">Standard shipping</div>',
    '<span aria-hidden="true">Standard shipping</span>',
    '<span style="visibility:hidden">Standard shipping</span>',
    '<div hidden="until-found">Standard shipping</div>',
    '<details><summary></summary>Standard shipping<p>takes three days</p></details>',
  ];
  for (const panel of kept) {
    const target = await factsOf(radixItem(panel));
    assert.deepEqual(diffFacts(react, target), [], panel);
  }
  // rendered after all, so the text counts: a hidden element a style shows again, a visible child of a
  // visibility: hidden parent, the content of an open <details>
  for (const [panel, text] of [
    ['<div hidden style="display:block">Standard shipping</div>', 'Standard shipping'],
    ['<div style="visibility:hidden">Hidden <span style="visibility:visible">Standard</span></div>', 'Standard'],
    ['<details open><summary></summary>Standard shipping</details>', 'Standard shipping'],
  ]) {
    const diff = diffFacts(react, await factsOf(radixItem(panel)));
    assert.ok(diff.some((m) => m.fact === `div "What are the shipping options?${text}" data-state`), `${panel}: ${JSON.stringify(diff)}`);
  }
});

test('steps facts: rendered text that differs still fails, screen-reader-only text included', async () => {
  const react = await factsOf(radixItem());
  for (const panel of ['<div>Standard shipping</div>', '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Standard shipping</span>']) {
    const diff = diffFacts(react, await factsOf(radixItem(panel)));
    assert.ok(diff.some((m) => m.fact.startsWith('div "What are the shipping options?Standard shipping"')), `${panel}: ${JSON.stringify(diff)}`);
  }
  const renamed = diffFacts(react, await factsOf(radixItem().replace('What are the shipping options?', 'What are the delivery options?')));
  assert.ok(renamed.length > 0);
  // a hidden element named through aria-labelledby is named by all its text, as the accessible name is
  const labelled = (word: string): string => `<div id="root"><span id="l" hidden>${word}</span><button aria-labelledby="l" aria-pressed="false">x</button></div>`;
  const a = await factsOf(labelled('Bold'));
  assert.deepEqual(a.filter(([k]) => k.startsWith('button')), [['button "Bold" aria-pressed', 'false']]);
  assert.ok(diffFacts(a, await factsOf(labelled('Italic'))).length > 0);
});

test('steps facts: a state difference still fails', async () => {
  const react = await factsOf(radixItem());
  const expanded = diffFacts(react, await factsOf(radixItem().replace('aria-expanded="false"', 'aria-expanded="true"')));
  assert.deepEqual(expanded, [{ fact: 'button "What are the shipping options?" aria-expanded', react: 'false', actual: 'true' }]);
  const state = diffFacts(react, await factsOf(radixItem().replace('<div data-state="closed"', '<div data-state="open"')));
  assert.deepEqual(state, [{ fact: 'div "What are the shipping options?" data-state', react: 'closed', actual: 'open' }]);
  const two = '<div id="root"><button id="a">One</button><button id="b">Two</button></div>';
  const focused = diffFacts(await factsOf(two, '#a'), await factsOf(two, '#b'));
  assert.deepEqual(focused, [{ fact: 'focus', react: 'button "One"', actual: 'button "Two"' }]);
  const role = diffFacts(react, await factsOf(radixItem().replace('<button id="q"', '<button role="tab" id="q"')));
  assert.ok(role.length > 0);
});

/** A trigger in #root and its menu portalled to the end of <body>, as Radix, reka-ui and bits-ui render a dropdown. */
const portalMenu = (items: string[]): string =>
  `<div id="root"><button aria-haspopup="menu" aria-expanded="true" data-state="open">Options</button></div>` +
  `<div data-portal><div role="menu" data-state="open">${items.map((label) => `<div role="menuitemcheckbox" aria-checked="false" data-state="unchecked" tabindex="-1" onclick="this.setAttribute('aria-checked','true');this.dataset.state='checked'">${label}</div>`).join('')}</div></div>`;

test('steps: a step clicks an item inside a portalled menu, and its facts are compared', async () => {
  await page.setContent(`<!doctype html><html><body>${portalMenu(['Show bookmarks', 'Show full URLs'])}</body></html>`);
  const before = await collectFacts(page, alive);
  assert.ok(before.some(([k, v]) => k === 'menuitemcheckbox "Show full URLs" aria-checked' && v === 'false'), JSON.stringify(before));
  await performStep(page, { name: 'check', action: 'click', target: { role: 'menuitemcheckbox', name: 'Show full URLs' } }, alive);
  const afterClick = await collectFacts(page, alive);
  assert.deepEqual(diffFacts(before, afterClick), [
    { fact: 'menuitemcheckbox "Show full URLs" aria-checked', react: 'false', actual: 'true' },
    { fact: 'menuitemcheckbox "Show full URLs" data-state', react: 'unchecked', actual: 'checked' },
    // the click focuses the item (tabindex -1), and focus inside the portal is named like any other
    { fact: 'focus', react: 'nothing', actual: 'menuitemcheckbox "Show full URLs"' },
  ]);
  await performStep(page, { name: 'bookmarks', action: 'click', target: { text: 'Show bookmarks' } }, alive);
  assert.ok((await collectFacts(page, alive)).some(([k, v]) => k === 'menuitemcheckbox "Show bookmarks" aria-checked' && v === 'true'));
});

test('steps: a target that matches more than one element is an error, not the first of them', async () => {
  await page.setContent(`<!doctype html><html><body>${portalMenu(['Copy', 'Copy'])}</body></html>`);
  await assert.rejects(
    performStep(page, { name: 'copy', action: 'click', target: { role: 'menuitemcheckbox', name: 'Copy' } }, alive),
    (error: unknown) => error instanceof StepError && error.kind === 'failed' && /matched 2 elements/.test(error.message),
  );
  const facts = await collectFacts(page, alive);
  assert.ok(facts.every(([k, v]) => !k.includes('aria-checked') || v === 'false'), 'nothing was clicked');
  await assert.rejects(
    performStep(page, { name: 'none', action: 'click', target: { role: 'menuitemcheckbox', name: 'Paste' } }, alive),
    (error: unknown) => error instanceof StepError && error.kind === 'missing',
  );
});

/**
 * A page on verify's sandbox (its virtual clock installed) that logs what a person's key and right button do: a
 * key-down starts a 0 ms timer that records whether the key is still down when it runs (Radix's roving focus moves
 * focus in such a timer and checks a radio only while an arrow key is down), and a right click records its mouse
 * events and the contextmenu event it causes.
 */
async function clockPage(): Promise<{ page: Page; close: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'morph-steps-'));
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><html><body><button id="b">Target</button><pre id="log"></pre><script src="log.js"></script></body></html>',
  );
  writeFileSync(
    join(dir, 'log.js'),
    [
      "const log = (s) => { document.getElementById('log').textContent += s + ';'; };",
      'let down = false;',
      "addEventListener('keydown', (e) => { down = true; setTimeout(() => log('timer ' + e.key + (down ? ' while down' : ' after up')), 0); });",
      "addEventListener('keyup', () => { down = false; });",
      "const b = document.getElementById('b');",
      "b.addEventListener('mousedown', (e) => log('mousedown ' + e.button));",
      "b.addEventListener('mouseup', (e) => log('mouseup ' + e.button));",
      "b.addEventListener('click', () => log('click'));",
      "b.addEventListener('contextmenu', (e) => { e.preventDefault(); log('contextmenu'); });",
    ].join('\n'),
  );
  const server = await startServer(dir);
  const sp = await newSandboxPage(sandbox.browser, server.origin, 400, 300, 10_000);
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

const logOf = async (p: Page): Promise<string> => (await p.locator('#log').textContent()) ?? '';
const advance = (p: Page, ms: number): Promise<number> => p.evaluate((m) => window.__morphClock?.advance(m) ?? Promise.resolve(-1), ms);

test('steps: a held press keeps the key down while the timers its key-down started run, as a person does', async () => {
  const { page: p, close } = await clockPage();
  try {
    assert.ok((await advance(p, 16)) >= 0, 'the virtual clock is installed');
    // without hold: down and up in one instant, so a 0 ms timer from the key-down runs after the key is up
    await performStep(p, { name: 'quick', action: 'press', key: 'ArrowDown', target: { text: 'Target' } }, alive);
    await advance(p, 16);
    assert.equal(await logOf(p), 'timer ArrowDown after up;');
    // with hold: the timer runs while the key is still down, and the key is up after the step
    await performStep(p, { name: 'held', action: 'press', key: 'ArrowDown', hold: 50 }, alive);
    await advance(p, 16);
    assert.equal(await logOf(p), 'timer ArrowDown after up;timer ArrowDown while down;');
    // a combination is held together and released in reverse
    await performStep(p, { name: 'back', action: 'press', key: 'Shift+Tab', hold: 50 }, alive);
    await advance(p, 16);
    assert.match(await logOf(p), /timer Shift while down;timer Tab while down;$/);
    assert.throws(() => checkSteps([{ name: 'x', action: 'press', key: 'Enter', hold: 0 }]), /hold is virtual ms/);
    assert.throws(() => checkSteps([{ name: 'x', action: 'press', key: 'Enter', hold: 6000 }]), /hold is virtual ms/);
  } finally {
    await close();
  }
});

test('steps: a right click presses and releases the right button on the target, and the browser fires contextmenu', async () => {
  const { page: p, close } = await clockPage();
  try {
    await performStep(p, { name: 'menu', action: 'right-click', target: { role: 'button', name: 'Target' } }, alive);
    await advance(p, 16);
    const log = await logOf(p);
    // a person's right click: button 2 down and up, one contextmenu, and no (left) click
    assert.deepEqual(log.split(';').filter(Boolean).sort(), ['contextmenu', 'mousedown 2', 'mouseup 2'], log);
    assert.throws(() => checkSteps([{ name: 'x', action: 'right-click', target: { text: '' } }]), /non-empty string/);
  } finally {
    await close();
  }
});
