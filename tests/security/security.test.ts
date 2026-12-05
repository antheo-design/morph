import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { compile, verify } from '../../src/index.js';
import { MAX_INPUT_BYTES, assertSourceSize, readSourceFile, resolveInside } from '../../src/utils/fs-safe.js';
import { launchBrowser, newSandboxPage, startServer } from '../../src/verify/sandbox.js';
import { cleanup, makeTempDir } from '../../src/utils/cleanup.js';
import { FIXTURES, alive, morphTempDirs, processTree, sandboxBrowsers, tempProject } from '../helpers.js';

test('path traversal is refused', () => {
  const root = join(FIXTURES, '..');
  assert.throws(() => resolveInside(root, '../../package.json'), /outside the project root/);
  assert.throws(() => resolveInside(root, '/etc/passwd'), /outside the project root/);
  assert.throws(() => resolveInside(root, 'components/../../..'), /outside the project root/);
  assert.equal(resolveInside(root, 'components/PressButton.tsx'), join(root, 'components', 'PressButton.tsx'));
  assert.throws(() => readSourceFile(join(root, 'components'), '../tsconfig.json'), /outside the project root/);
});

test('imports may not leave the project root', async () => {
  const p = tempProject({ 'a/Leak.tsx': "import { secret } from '../../outside';\nexport function Leak() { return <b>{secret}</b>; }\n" });
  try {
    const r = await compile(p.file('a/Leak.tsx'), { root: join(p.dir, 'a'), targets: ['vue'] });
    assert.equal(r.status, 'unsupported');
    assert.ok(r.targets[0]?.diagnostics.some((d) => d.code === 'unresolved-import'));
  } finally {
    p.remove();
  }
});

test('inputs over 512 KB are refused', () => {
  assert.equal(MAX_INPUT_BYTES, 512 * 1024);
  assert.throws(() => assertSourceSize('x'.repeat(MAX_INPUT_BYTES + 1), 'big.tsx'), /limit is 512 KB/);
  const p = tempProject({ 'Big.tsx': `export const Big = () => <div>${'a'.repeat(MAX_INPUT_BYTES)}</div>;\n` });
  try {
    assert.throws(() => readSourceFile(p.dir, 'Big.tsx'), /limit is 512 KB/);
  } finally {
    p.remove();
  }
});

test('the sandbox blocks every request outside its own origin', { timeout: 60_000 }, async () => {
  const temp = makeTempDir();
  writeFileSync(join(temp.dir, 'index.html'), '<!doctype html><html><body><p id="x">sandbox</p></body></html>');
  const server = await startServer(temp.dir);
  const browser = await launchBrowser();
  try {
    const sp = await newSandboxPage(browser.browser, server.origin, 320, 200, 10_000);
    await sp.page.goto(`${server.origin}/index.html`);
    assert.equal(await sp.page.textContent('#x'), 'sandbox');
    // a navigation away is aborted by the route guard
    await assert.rejects(sp.page.goto('https://example.com/'), /ERR_BLOCKED_BY_CLIENT/);
    assert.ok(sp.blocked.includes('https://example.com/'));
    await sp.context.close();
    // in-page connections are refused (CSP connect-src 'none' and the route guard), on a fresh sandbox page
    const sp2 = await newSandboxPage(browser.browser, server.origin, 320, 200, 10_000);
    await sp2.page.goto(`${server.origin}/index.html`);
    const outcome = await sp2.page.evaluate(async () => {
      try {
        await fetch('https://example.org/data.json');
        return 'reached';
      } catch {
        return 'blocked';
      }
    });
    assert.equal(outcome, 'blocked');
    const csp = await sp2.page.evaluate(() => document.querySelector('p')?.textContent ?? '');
    assert.equal(csp, 'sandbox');
    const header = await (await fetch(`${server.origin}/index.html`)).headers.get('content-security-policy');
    assert.match(header ?? '', /connect-src 'none'/);
    // the server itself refuses paths outside its folder (raw, unnormalised request path)
    const status = await new Promise<number>((resolveStatus) => {
      const req = request(`${server.origin}/..%2f..%2fpackage.json`, (res) => resolveStatus(res.statusCode ?? 0));
      req.end();
    });
    assert.notEqual(status, 200);
    // malformed percent-encoding is a bad request, and the server keeps serving afterwards
    const malformed = await new Promise<number>((resolveStatus) => {
      const req = request(`${server.origin}/%E0%A4%A`, (res) => resolveStatus(res.statusCode ?? 0));
      req.end();
    });
    assert.equal(malformed, 400);
    assert.equal((await fetch(`${server.origin}/index.html`)).status, 200);
    await sp2.context.close();
  } finally {
    await browser.close();
    await server.close();
    await temp.dispose();
  }
});

test('a component stuck in an infinite loop is stopped by the timeout and cleaned up', { timeout: 90_000 }, async () => {
  const tempBefore = new Set(morphTempDirs());
  const browsersBefore = new Set(sandboxBrowsers().map((p) => p.pid));
  const started = Date.now();
  await assert.rejects(verify(join(FIXTURES, 'Hung.tsx'), { pageTimeoutMs: 4000, totalTimeoutMs: 30_000, states: ['idle'] }), /did not render|took longer/);
  assert.ok(Date.now() - started < 45_000, 'stopped promptly');
  assert.deepEqual(morphTempDirs().filter((d) => !tempBefore.has(d)), [], 'no temp folders left');
  assert.deepEqual(sandboxBrowsers().filter((p) => !browsersBefore.has(p.pid)), [], 'no Chromium left');
  assert.equal(cleanup.size, 0, 'nothing left registered');
});

test('a verify stopped before its browser starts still closes that browser when it starts late', { timeout: 90_000 }, async () => {
  const tempBefore = new Set(morphTempDirs());
  const browsersBefore = new Set(sandboxBrowsers().map((p) => p.pid));
  // the limit fires while the run is still compiling: cleanup runs first, the run goes on and launches its browser after
  await assert.rejects(verify(join(FIXTURES, 'PressButton.tsx'), { totalTimeoutMs: 1, states: ['idle'] }), /took longer/);
  // the abandoned run finishes its launch in the background; whatever it starts must be closed on registration
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (!sandboxBrowsers().some((p) => !browsersBefore.has(p.pid)) && i > 20) break;
  }
  assert.deepEqual(sandboxBrowsers().filter((p) => !browsersBefore.has(p.pid)), [], 'no Chromium left');
  assert.deepEqual(morphTempDirs().filter((d) => !tempBefore.has(d)), [], 'no temp folders left');
});

test('verify leaves no temp folders, servers or Chromium processes behind', { timeout: 90_000 }, async () => {
  const tempBefore = new Set(morphTempDirs());
  const browsersBefore = new Set(sandboxBrowsers().map((p) => p.pid));
  const r = await verify(join(FIXTURES, 'PressButton.tsx'), { states: ['idle'] });
  assert.ok(r.minMatch >= 0.99);
  assert.deepEqual(morphTempDirs().filter((d) => !tempBefore.has(d)), []);
  assert.deepEqual(sandboxBrowsers().filter((p) => !browsersBefore.has(p.pid)), []);
  assert.equal(cleanup.size, 0);
});

test('every process of a sandbox browser is gone once it is closed', { timeout: 60_000 }, async () => {
  const browser = await launchBrowser();
  assert.ok(browser.pid);
  const page = await (await browser.browser.newContext()).newPage();
  await page.setContent('<p>renderer</p>');
  const tree = processTree(browser.pid);
  assert.ok(tree.length > 1, 'the browser runs child processes');
  await browser.close();
  // give the OS a moment to reap the children
  for (let i = 0; i < 40 && tree.some(alive); i++) await new Promise((r) => setTimeout(r, 250));
  assert.deepEqual(tree.filter(alive), []);
});

test('an interrupted process (SIGINT) still removes its browser and temp folder', { timeout: 60_000 }, () => {
  // beside this compiled test, whichever folder the tests were built to
  const script = join(dirname(fileURLToPath(import.meta.url)), 'interrupt-child.js');
  const out = execFileSync(process.execPath, [script], { encoding: 'utf8', timeout: 45_000 }).trim();
  const { dir, pid, exitCode } = JSON.parse(out.split('\n').pop() ?? '{}') as { dir: string; pid: number; exitCode: number };
  assert.ok(dir && pid);
  assert.equal(exitCode, 130);
  assert.ok(!morphTempDirs().some((d) => dir.endsWith(d)), 'temp folder removed');
  assert.equal(alive(pid), false, 'browser killed');
});
