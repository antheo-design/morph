import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { Browser, Page } from 'playwright-core';
import type { Diagnostic, InteractionState, LeakCounts, StateComparison, StateShot, StepComparison, StepStateMismatch, UnmountLeaks, VerifyOptions, VerifyResult, VerifyStep, WebTarget } from '../types.js';
import type { Project } from '../analyzer/deps.js';
import { makeProject } from '../analyzer/deps.js';
import { compileFile } from '../pipeline.js';
import { googleCarriedBy } from '../fonts/google.js';
import { onAbort } from '../utils/abort.js';
import { makeTempDir } from '../utils/cleanup.js';
import { bytesOf, writeInside } from '../utils/fs-safe.js';
import { MorphError } from '../utils/errors.js';
import { validateFiles } from '../validate.js';
import { compileAngular } from '../targets/angular/ngc.js';
import { bundleEntry, buildTailwind, themedAngularStyles, type Framework } from './bundle.js';
import { launchBrowser, newSandboxPage, startServer } from './sandbox.js';
import { boxDiff, changedRegion, compare, decodePng, htmlReport, variance } from './diff.js';
import { LEAK_PROBE_SCRIPT, describeLeaks, noLeaks, readLeakReport, subtractLeaks } from './leaks.js';
import { StepError, checkSteps, collectContent, collectFacts, describeMismatches, diffFacts, performStep, type StepFacts } from './steps.js';
import { discoverSteps, resolveMaxSteps } from './auto-steps.js';

/**
 * How many times as long a run may wait, for a machine that is busy or slow: `MORPH_VERIFY_PATIENCE=4`. It is about waiting
 * alone; what is compared, and how close it has to be, stays the same.
 */
const PATIENCE = Math.min(10, Math.max(1, Number(process.env['MORPH_VERIFY_PATIENCE']) || 1));
const MAX_PAGE_TIMEOUT = 10_000 * PATIENCE;
const MAX_TOTAL_TIMEOUT = 60_000 * PATIENCE;
/** virtual ms after unmount (past a few frames) for cleanups and one last timeout to run before the leak window opens */
const UNMOUNT_SETTLE_MS = 500;
/** the leak window lasts until every timeout pending when it opens is due, at most this many virtual ms */
const UNMOUNT_WINDOW_MS = 10_000;

/** The page each framework renders in: centred in the viewport, or, for a component that fills its box, given the whole viewport as its box. */
const PAGE_HTML = (framework: string, fill: boolean): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${framework}</title><link rel="stylesheet" href="tw.css"><link rel="stylesheet" href="${framework}.css"><style>html,body{margin:0;background:#ffffff}${fill ? '#root{position:fixed;inset:0;display:grid}' : '#root{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:32px;box-sizing:border-box}'}</style></head><body><div id="root"></div><script src="${framework}.js"></script></body></html>`;

interface Shot {
  png: Buffer;
  box: { x: number; y: number; width: number; height: number };
}

/** The box of the component on a page: its first element, or what a host that lays out as nothing holds. */
function componentBox(page: Page): Promise<Shot['box']> {
  return page.evaluate(() => {
    const root = document.getElementById('root');
    let el = (root?.firstElementChild as HTMLElement | null) ?? root;
    // a host element that lays out as nothing (Angular's, display: contents): measure what it holds
    while (el && el !== root && getComputedStyle(el).display === 'contents' && el.firstElementChild) el = el.firstElementChild as HTMLElement;
    const r = el?.getBoundingClientRect();
    return { x: r?.x ?? 0, y: r?.y ?? 0, width: r?.width ?? 0, height: r?.height ?? 0 };
  });
}

/** The viewport as a PNG, and the component's box. */
async function shootPage(page: Page, width: number, height: number): Promise<Shot> {
  return { png: await page.screenshot({ clip: { x: 0, y: 0, width, height }, animations: 'allow', caret: 'hide' }), box: await componentBox(page) };
}

function isBlank(shot: Shot, v: number): boolean {
  return v === 0 || shot.box.width === 0 || shot.box.height === 0;
}

/** What one framework's steps page did: a shot and the DOM facts after each step it ran, and the step it stopped at. */
interface StepRun {
  /** React only: the shot before the first step */
  start: Shot | null;
  shots: Map<number, Shot>;
  facts: Map<number, StepFacts>;
  /** with the content check (the gate's): what the page shows before the first step and after each step */
  startContent: StepFacts | null;
  content: Map<number, StepFacts>;
  /** the step that could not be carried out there (no later step ran) */
  failure: { index: number; kind: 'missing' | 'failed' | 'page'; message: string } | null;
}

declare global {
  interface Window {
    __morphReady?: boolean;
    __morphClock?: { advance: (ms: number) => Promise<number>; elapse: (ms: number) => Promise<number>; now: () => number };
    /** with `unmount`: unmounts the component the framework's own way */
    __morphUnmount?: () => unknown;
    /** with `unmount`: the leak probe (verify/leaks.ts) */
    __morphLeaks?: { mark: () => void; horizon: () => number; report: () => unknown };
  }
}

/**
 * Unmounts the component on a rendered page and returns what is still running: a few frames and a short settle let the
 * cleanups run (and one last frame or timeout fire), then the window opens and lasts until every pending timeout is due
 * (at most UNMOUNT_WINDOW_MS), then three more frames show which requestAnimationFrame loops are still going.
 */
async function measureUnmount(page: Page, run: VerifyRun): Promise<LeakCounts> {
  const advance = async (ms: number): Promise<void> => {
    await page.evaluate((m) => window.__morphClock?.advance(m), ms);
    run.alive();
  };
  const elapse = async (ms: number): Promise<void> => {
    await page.evaluate((m) => window.__morphClock?.elapse(m), ms);
    run.alive();
  };
  await page.evaluate(async () => {
    if (!window.__morphUnmount) throw new Error('the page has no unmount');
    await window.__morphUnmount();
  });
  run.alive();
  await advance(64);
  await elapse(UNMOUNT_SETTLE_MS);
  await advance(32);
  const horizon = await page.evaluate(() => {
    if (!window.__morphLeaks) throw new Error('the leak probe is not installed');
    window.__morphLeaks.mark();
    return window.__morphLeaks.horizon();
  });
  run.alive();
  await elapse(Math.min(Math.max(0, horizon), UNMOUNT_WINDOW_MS) + 1);
  await advance(48);
  const report = await page.evaluate(() => window.__morphLeaks?.report() ?? null);
  run.alive();
  return readLeakReport(report);
}

/** An empty component in each framework: what it leaves after unmount is the framework runtime's own. */
const EMPTY_COMPONENTS: Record<Framework, { path: string; contents: string }> = {
  react: { path: 'MorphEmpty.js', contents: "import { createElement } from 'react';\nexport function MorphEmpty() { return createElement('div'); }\n" },
  vue: { path: 'MorphEmpty.vue', contents: "<script setup lang=\"ts\">\ndefineOptions({ name: 'MorphEmpty' });\n</script>\n\n<template>\n  <div></div>\n</template>\n" },
  svelte: { path: 'MorphEmpty.svelte', contents: '<div></div>\n' },
  angular: { path: 'morph-empty.ts', contents: "import { ChangeDetectionStrategy, Component } from '@angular/core';\n\n@Component({ selector: 'morph-empty', changeDetection: ChangeDetectionStrategy.OnPush, template: '<div></div>' })\nexport class MorphEmpty {}\n" },
};

/** Each framework runtime's own leftovers (the same for every component, so measured once per process). */
const runtimeLeftovers = new Map<string, LeakCounts>();

interface BaselinePage {
  run: VerifyRun;
  temp: string;
  www: string;
  project: Project;
  browser: Browser;
  origin: string;
  pageTimeout: number;
  settle: number;
  step: number;
  states: InteractionState[];
  width: number;
  height: number;
  /** targets whose page also runs React (bridge mode wrappers): their baseline adds React runtime's page-wide leftovers */
  reactRuntime?: Set<Framework>;
}

/**
 * Mounts and unmounts an empty component in `framework`, driven the way the component's page was (settle, hover,
 * press), and measures what is left: the runtime's own listeners and timers, which are not the component's.
 */
async function runtimeBaseline(framework: Framework, b: BaselinePage): Promise<LeakCounts> {
  // driven like the component's page: with or without a hover and a press
  const key = `${framework}:${b.states.includes('hover') || b.states.includes('active') ? 'hover' : ''}${b.states.includes('active') ? 'active' : ''}`;
  const cached = runtimeLeftovers.get(key);
  if (cached) return cached;
  const empty = EMPTY_COMPONENTS[framework];
  const src = join(b.temp, `empty-src-${framework}`);
  let file = writeInside(src, empty.path, empty.contents);
  if (framework === 'angular') {
    const { outputs, problems } = await compileAngular([{ path: empty.path, contents: empty.contents, kind: 'component' }], true);
    b.run.alive();
    if (problems.length) throw new Error(`the empty Angular component did not compile: ${problems[0]?.message}`);
    for (const [rel, code] of outputs) writeInside(join(b.temp, 'empty-js-angular'), rel, code);
    file = join(b.temp, 'empty-js-angular', empty.path.replace(/\.ts$/, '.js'));
  }
  const dir = `empty-${framework}`;
  const out = join(b.www, dir);
  mkdirSync(out, { recursive: true });
  const { css } = await bundleEntry({ framework, file, exportName: 'MorphEmpty', props: {}, children: null, outDir: out, project: b.project, nextFonts: [], unmount: true, oneTimeWork: (phase) => b.run.excuse(phase) }, b.run.signal);
  b.run.alive();
  if (!css) writeFileSync(join(out, `${framework}.css`), '');
  writeFileSync(join(out, 'tw.css'), '');
  writeFileSync(join(out, `${framework}.html`), PAGE_HTML(framework, false));
  const sp = await newSandboxPage(b.browser, b.origin, b.width, b.height, b.pageTimeout, LEAK_PROBE_SCRIPT);
  const page = sp.page;
  // every step, then the run's check
  const then = async (step: Promise<unknown>): Promise<void> => {
    await step;
    b.run.alive();
  };
  const advance = (ms: number): Promise<void> => then(page.evaluate((m) => window.__morphClock?.advance(m), ms));
  try {
    b.run.alive();
    await then(page.goto(`${b.origin}/${dir}/${framework}.html`, { waitUntil: 'load' }));
    await then(page.waitForFunction(() => window.__morphReady === true, undefined, { timeout: b.pageTimeout }));
    await advance(b.settle);
    if (b.states.includes('hover') || b.states.includes('active')) {
      await then(page.mouse.move(b.width / 2, b.height / 2));
      await advance(b.step);
    }
    if (b.states.includes('active')) {
      await then(page.mouse.down());
      await advance(Math.round(b.step / 2));
      await then(page.mouse.up());
    }
    const counts = await measureUnmount(page, b.run);
    // a runtime baseline taken on a page that threw is no baseline
    if (sp.errors.length) throw new Error(`the empty ${framework} page reported errors: ${sp.errors.slice(0, 2).join(' | ')}`);
    runtimeLeftovers.set(key, counts);
    return counts;
  } finally {
    await sp.context.close().catch(() => undefined);
  }
}

/** The Angular file that declares a component class (Angular files hold every component of a source file). */
export function angularComponentFile(files: { path: string; contents: string; kind: string }[], exportName: string): string | null {
  const pattern = new RegExp(`\\bclass ${exportName}\\b`);
  return files.find((f) => f.path.endsWith('.ts') && pattern.test(f.contents))?.path ?? null;
}

/**
 * The text of each stylesheet the emitted Angular components name (`styleUrl: './theme.css'`, `styleUrls: [...]`),
 * resolved beside the component file, in the order they are named, each once; a name that is not an emitted file is
 * skipped (the Angular compiler reports it).
 */
export function angularStylesheets(files: { path: string; contents: string }[]): string[] {
  const byPath = new Map(files.map((f) => [f.path.replace(/\\/g, '/'), f.contents]));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of files) {
    if (!f.path.endsWith('.ts')) continue;
    const dir = dirname(f.path.replace(/\\/g, '/'));
    for (const m of f.contents.matchAll(/\bstyleUrls?\s*:\s*(\[[^\]]*\]|'[^']*'|"[^"]*")/g)) {
      for (const name of (m[1] ?? '').matchAll(/'([^']*)'|"([^"]*)"/g)) {
        const rel = name[1] ?? name[2] ?? '';
        const parts: string[] = [];
        for (const p of `${dir === '.' ? '' : `${dir}/`}${rel}`.split('/')) {
          if (p === '..') parts.pop();
          else if (p && p !== '.') parts.push(p);
        }
        const key = parts.join('/');
        const text = byPath.get(key);
        if (text === undefined || seen.has(key)) continue;
        seen.add(key);
        out.push(text);
      }
    }
  }
  return out;
}

/** The component file a target emitted for an export: the .vue/.svelte named after it, nearest the source. */
export function componentFile(files: { path: string; kind: string }[], exportName: string, ext: string, sourceRel: string): string | null {
  const wanted = `${exportName}${ext}`;
  const dir = dirname(sourceRel).replace(/\\/g, '/');
  // a source at the project root has dirname '.', which no emitted path starts with
  const prefix = dir === '.' ? '' : `${dir}/`;
  const matches = files.filter((f) => f.kind === 'component' && basename(f.path) === wanted && f.path.startsWith(prefix));
  matches.sort((a, b) => a.path.length - b.path.length);
  return matches[0]?.path ?? null;
}

/** next/font loader names anywhere in the compiled graph (the React bundle gets matching shims). */
export function nextFontNames(root: string, graph: string[]): string[] {
  const names = new Set<string>();
  for (const rel of graph) {
    if (rel.endsWith('.css')) continue;
    const code = readFileSync(join(root, rel), 'utf8');
    for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]next\/font\/google['"]/g)) {
      for (const part of (m[1] ?? '').split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0]?.trim();
        if (name) names.add(name);
      }
    }
  }
  return [...names];
}

/**
 * Renders the React original and its Vue 3 and Svelte 5 output in sandboxed headless Chrome, at rest and after a hover
 * and a press stepped on a virtual clock, and compares each against React pixel by pixel.
 */
export async function runVerify(file: string, options: VerifyOptions = {}): Promise<VerifyResult> {
  return verifyWith(launchBrowser, file, options);
}

/** `runVerify` with the browser it opens given (tests stand one in). */
export async function verifyWith(launch: typeof launchBrowser, file: string, options: VerifyOptions): Promise<VerifyResult> {
  options.signal?.throwIfAborted();
  const pageTimeout = Math.min(options.pageTimeoutMs ?? MAX_PAGE_TIMEOUT, MAX_PAGE_TIMEOUT);
  const totalTimeout = Math.min(options.totalTimeoutMs ?? MAX_TOTAL_TIMEOUT, MAX_TOTAL_TIMEOUT);
  const run = new VerifyRun();
  let cancel: (() => void) | undefined;
  const timeout = new Promise<never>((_, reject) => {
    cancel = armTotalClock(totalTimeout, MAX_EXCUSED_MS, () => run.takeExcused(), (message) => {
      const error = new MorphError('verify-timeout', message);
      // stopped before the caller hears of it: the run's next step (and any build in flight) sees it first
      run.stop(error);
      reject(error);
    });
  });
  // the caller's signal stops the run as its own clock does
  let release = (): void => undefined;
  const aborted = new Promise<never>((_, reject) => {
    release = onAbort(options.signal, (reason) => {
      run.stop(reason);
      reject(reason);
    });
  });
  let result: VerifyResult | undefined;
  try {
    result = await Promise.race([verifyInner(launch, file, options, pageTimeout, run), timeout, aborted]);
    return result;
  } finally {
    cancel?.();
    release();
    const failures = await run.close();
    // a cleanup that failed stays registered with the process-exit cleanup (utils/cleanup), which tries it again; a
    // finished run also says so in its result. A failed or stopped run already rejects with its own error.
    if (failures.length && result) result.diagnostics.push({ code: 'cleanup-failed', severity: 'warning', message: `verify could not close everything it opened: ${failures.join('; ')}` });
  }
}

/**
 * The most a run's total clock leaves out for waits on once-per-process work (VerifyRun.excuse). Measured worst cases:
 * linking `@lucide/angular` held the main thread 32.6 s on a cold start, and took 66 s on the linker's own thread on a
 * loaded machine; 180 s is a generous multiple of both. Past it the clock fires as before, so a linker thread that is
 * alive but never answers cannot hang verify.
 */
export const MAX_EXCUSED_MS = 180_000;

/**
 * Starts a run's total clock: after `totalMs`, `fire` is called with the timeout's message, unless `takeExcused` reports
 * time the run waited on once-per-process work, which postpones it by that much, up to `allowanceMs` in all. Returns a
 * function that stops the clock.
 */
export function armTotalClock(totalMs: number, allowanceMs: number, takeExcused: () => number, fire: (message: string) => void): () => void {
  let granted = 0;
  let exhausted = false;
  let timer: NodeJS.Timeout | undefined;
  const arm = (ms: number): void => {
    timer = setTimeout(() => {
      const asked = takeExcused();
      const grant = Math.min(asked, allowanceMs - granted);
      if (grant > 0) {
        granted += grant;
        arm(grant);
        return;
      }
      if (asked > 0) exhausted = true;
      fire(
        exhausted
          ? `verify took longer than ${totalMs / 1000}s and was stopped: the wait on once-per-process work (the Angular linker) exceeded its allowance of ${allowanceMs / 1000}s`
          : `verify took longer than ${totalMs / 1000}s and was stopped`,
      );
    }, ms);
  };
  arm(totalMs);
  return () => {
    if (timer) clearTimeout(timer);
  };
}

/**
 * One verify run and everything it opened. A timeout or an abort cannot halt code that is running, so the abandoned run
 * goes on in the background until its next step: every step checks `alive()` first (and bundles get the abort signal,
 * which cancels the build in flight), so after `stop` it writes nothing and starts nothing. Whatever it had already
 * started when it was stopped (a browser still launching, a server) is closed the moment it is handed to `own`.
 */
class VerifyRun {
  private readonly controller = new AbortController();
  private readonly disposers: (() => Promise<void>)[] = [];
  private closed = false;
  private excused = 0;
  private waits = 0;
  private waitingSince = 0;

  /**
   * Leaves a wait out of the run's total clock, from 'start' to 'end': time a build waits on work done once per process,
   * whoever asks first (the Angular linker's first link of a library, over 30 s for `@lucide/angular` on a cold start).
   * The page clocks never include it: every bundle is built before its pages load.
   */
  excuse(phase: 'start' | 'end'): void {
    if (phase === 'start') {
      if (this.waits++ === 0) this.waitingSince = Date.now();
    } else if (this.waits > 0 && --this.waits === 0) this.excused += Date.now() - this.waitingSince;
  }

  /** The time excused since the last call; during a wait, at least a second (the clock looks again then). */
  takeExcused(): number {
    let ms = this.excused;
    this.excused = 0;
    if (this.waits > 0) {
      const now = Date.now();
      ms = Math.max(1000, ms + now - this.waitingSince);
      this.waitingSince = now;
    }
    return ms;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  stop(reason: unknown): void {
    if (!this.controller.signal.aborted) this.controller.abort(reason);
  }

  /** Throws the reason the run was stopped; call it after every await, before the next step touches disk or starts anything. */
  alive(): void {
    this.controller.signal.throwIfAborted();
  }

  /** Registers something to close when the run ends (closed newest first); after the end, closes it at once. */
  own(dispose: () => Promise<void>): void {
    if (!this.closed) {
      this.disposers.push(dispose);
      return;
    }
    // the run was over before this finished starting: nobody is left to use it
    void dispose().catch(() => undefined);
  }

  /**
   * Stops the run (if it is still going) and closes what it opened, newest first: browser, then server, then the
   * temporary folder. Returns what could not be closed.
   */
  async close(): Promise<string[]> {
    this.stop(new MorphError('verify-stopped', 'verify had already ended'));
    this.closed = true;
    const failures: string[] = [];
    for (const dispose of this.disposers.splice(0).reverse()) {
      await dispose().catch((error: unknown) => {
        failures.push(error instanceof Error ? error.message : String(error));
      });
    }
    return failures;
  }
}

/**
 * Takes each framework runtime's own leftovers off what its page left, then holds every target to React: a target is
 * clean when it leaves nothing React does not leave for the same component. What React leaves is the original's own
 * (its source's, or a library's that keeps one listener per page), and is said so, never hidden.
 */
/** `a` with the page-wide leftovers of `b` added (listeners not on an element, observers, frames and timers). */
function addPageWide(a: LeakCounts, b: LeakCounts): LeakCounts {
  const pageWide = (target: string): boolean => target === 'window' || target === 'document' || target === 'visualViewport' || target.startsWith('matchMedia(');
  const listeners = a.listeners.map((l) => ({ ...l }));
  for (const l of b.listeners) {
    if (!pageWide(l.target)) continue;
    const same = listeners.find((x) => x.target === l.target && x.type === l.type);
    if (same) same.count += l.count;
    else listeners.push({ ...l });
  }
  const observers = a.observers.map((o) => ({ ...o }));
  for (const o of b.observers) {
    const same = observers.find((x) => x.kind === o.kind);
    if (same) same.count += o.count;
    else observers.push({ ...o });
  }
  return { raf: a.raf + b.raf, intervals: a.intervals + b.intervals, timeouts: a.timeouts + b.timeouts, listeners, observers };
}

async function unmountLeaks(leftovers: Map<Framework, LeakCounts>, b: BaselinePage, diagnostics: Diagnostic[], unmountFailed: (framework: Framework, message: string) => void): Promise<UnmountLeaks[]> {
  const measured = new Map<Framework, { counts: LeakCounts; runtime: LeakCounts }>();
  for (const [framework, raw] of leftovers) {
    try {
      let runtime = await runtimeBaseline(framework, b);
      b.run.alive();
      // a page that also runs React (bridge mode: a wrapper mounts the React original) carries React's runtime too: its
      // page-wide leftovers (on window, document, visualViewport, matchMedia), as measured for React's own page
      if (framework !== 'react' && b.reactRuntime?.has(framework)) {
        runtime = addPageWide(runtime, await runtimeBaseline('react', b));
        b.run.alive();
      }
      measured.set(framework, { counts: subtractLeaks(raw, runtime), runtime });
    } catch (error) {
      b.run.alive();
      unmountFailed(framework, `the ${framework} runtime's own leftovers could not be measured: ${(error instanceof Error ? error.message : String(error)).split('\n').slice(0, 2).join(' ')}`);
    }
  }
  const react = measured.get('react')?.counts ?? null;
  const out: UnmountLeaks[] = [];
  for (const [framework, { counts, runtime }] of measured) {
    if (framework === 'react') {
      const clean = noLeaks(counts);
      if (!clean) diagnostics.push({ code: 'react-unmount-leak', severity: 'warning', message: `the React original itself leaves this running after unmount (its source, or a library it uses, never tears it down; not the conversion's doing): ${describeLeaks(counts)}` });
      out.push({ framework, ...counts, runtime, beyondReact: null, clean });
      continue;
    }
    const beyondReact = react ? subtractLeaks(counts, react) : null;
    const clean = beyondReact !== null && noLeaks(beyondReact);
    if (beyondReact && !clean) diagnostics.push({ code: 'unmount-leak', severity: 'error', message: `${framework} leaves this running after unmount that React does not: ${describeLeaks(beyondReact)}`, target: framework });
    if (!react) diagnostics.push({ code: 'unmount-unmeasured', severity: 'error', message: `${framework}: React could not be measured after unmount, so nothing can be held to it`, target: framework });
    out.push({ framework, ...counts, runtime, beyondReact, clean });
  }
  return out;
}

async function verifyInner(launch: typeof launchBrowser, file: string, options: VerifyOptions, pageTimeout: number, run: VerifyRun): Promise<VerifyResult> {
  const entry = resolve(file);
  const project = makeProject(entry, options);
  const targets: WebTarget[] = options.targets ?? ['vue', 'svelte'];
  const states: InteractionState[] = options.states ?? ['idle', 'hover', 'active'];
  const width = options.width ?? 480;
  const height = options.height ?? 320;
  const settle = options.settleMs ?? 800;
  const step = options.stepMs ?? 300;
  const leakCheck = options.unmount === true;
  let steps: VerifyStep[] = options.steps ?? [];
  // a script is checked before anything is compiled or rendered: a bad one is the caller's error, not a target's
  if (steps.length) checkSteps(steps);
  // auto-steps (v0.2 M1): only without a given script; its option is checked up front like a script
  const autoMax = options.steps === undefined ? resolveMaxSteps(options.autoSteps) : 0;
  const props = { ...(options.props ?? {}) };
  const children = typeof props['children'] === 'string' ? (props['children'] as string) : null;
  delete props['children'];

  const temp = makeTempDir();
  run.own(temp.dispose);
  const reuse = options.compiled && targets.every((t) => options.compiled?.targets.some((x) => x.target === t)) ? options.compiled : null;
  // verify measures pixels: the output must pass its compiler (validate), but the type check is not needed here, and its
  // cold start (TypeScript, Volar, svelte2tsx) would come out of the render budget
  const compiled = reuse ? { ...reuse, targets: reuse.targets.filter((x) => (targets as string[]).includes(x.target)) } : await compileFile(entry, { ...options, targets, validate: true, typecheck: false, signal: run.signal });
  run.alive();
  const googleFonts = options.fonts ? googleCarriedBy(compiled.analysis) : undefined;
  const diagnostics: Diagnostic[] = compiled.targets.flatMap((tr) => tr.diagnostics.filter((d) => d.severity === 'error'));
  const exportName = options.exportName ?? compiled.analysis.components.find((c) => c.isDefault)?.name ?? compiled.analysis.components.find((c) => c.exported)?.name ?? compiled.analysis.components[0]?.name;
  if (!exportName) throw new MorphError('no-component', `${compiled.file} has no component to render.`);

  const www = join(temp.dir, 'www');
  mkdirSync(www, { recursive: true });
  const nextFonts = nextFontNames(project.root, compiled.analysis.graph);
  const frameworks: { framework: Framework; file: string }[] = [{ framework: 'react', file: entry }];
  // targets whose files mount React themselves (bridge mode): their leak baseline includes React's runtime
  const reactRuntime = new Set<Framework>();
  // the stylesheets the Angular components name (styleUrl), which the Angular compiler inlines as they are written
  let angularSheets: string[] = [];
  for (const tr of compiled.targets) {
    if (tr.target === 'react-native') continue;
    const out = join(temp.dir, tr.target);
    const override = options.files?.[tr.target];
    const files = override ?? tr.files;
    // Angular files given in place of the output are checked by the Angular compiler below (validateFiles has no
    // Angular check: it would read them as React Native code)
    const validated = override ? tr.target === 'angular' || validateFiles(override, tr.target).length === 0 : tr.validated;
    if (files.some((f) => /from ['"]react-dom\/client['"]/.test(f.contents))) reactRuntime.add(tr.target);
    for (const f of files) writeInside(out, f.path, bytesOf(f));
    const path = tr.target === 'angular' ? angularComponentFile(files, exportName) : componentFile(files, exportName, tr.target === 'vue' ? '.vue' : '.svelte', compiled.file);
    if (!path || !validated) {
      diagnostics.push({ code: 'verify-skipped', severity: 'error', message: `${tr.target}: ${path ? 'the output did not pass its compiler' : `no ${exportName} component was emitted`}, so it was not rendered.`, target: tr.target });
      continue;
    }
    if (tr.target === 'angular') {
      // Angular renders ahead-of-time compiled code: the real compiler's output is what gets bundled
      const { outputs, problems } = await compileAngular(files, true, project.root);
      run.alive();
      if (problems.length) {
        diagnostics.push({ code: 'verify-skipped', severity: 'error', message: `angular: ${problems[0]?.path}: ${problems[0]?.message}`, target: 'angular' });
        continue;
      }
      const js = join(temp.dir, 'angular-js');
      for (const [rel, code] of outputs) writeInside(js, rel, code);
      frameworks.push({ framework: 'angular', file: join(js, path.replace(/\.ts$/, '.js')) });
      angularSheets = angularStylesheets(files);
      continue;
    }
    frameworks.push({ framework: tr.target, file: join(out, path) });
  }
  const bundles: string[] = [];
  // one framework that fails to build or render is that target's failure, reported, not the end of the run: the others
  // (and React, which every comparison needs) still render. Only React failing stops verify.
  const failed = new Set<string>();
  const fail = (framework: string, message: string): void => {
    if (framework === 'react') throw new MorphError('render-failed', message);
    failed.add(framework);
    diagnostics.push({ code: 'render-failed', severity: 'error', message, target: framework as WebTarget });
  };
  for (const fw of frameworks) {
    try {
      const { js, css } = await bundleEntry({ framework: fw.framework, file: fw.file, exportName, props, children, outDir: www, project, nextFonts, ...(options.probe ? { probe: options.probe } : {}), ...(leakCheck ? { unmount: true } : {}), ...(googleFonts ? { fonts: googleFonts } : {}), oneTimeWork: (phase) => run.excuse(phase) }, run.signal);
      run.alive();
      bundles.push(readFileSync(js, 'utf8'));
      if (!css) writeFileSync(join(www, `${fw.framework}.css`), '');
      // an Angular stylesheet with a Tailwind `@theme` gets the Tailwind build every other bundle's CSS gets (an Angular
      // CLI build with Tailwind compiles component stylesheets too); one without `@theme` changes nothing
      if (fw.framework === 'angular' && !css) {
        const themed = await themedAngularStyles(angularSheets, readFileSync(js, 'utf8'));
        run.alive();
        if (themed !== null) writeFileSync(join(www, 'angular.css'), themed);
      }
      writeFileSync(join(www, `${fw.framework}.html`), PAGE_HTML(fw.framework, options.fill ?? false));
    } catch (error) {
      // a build that ended because the run was stopped is the stop, not that target's failure
      run.alive();
      if (error instanceof MorphError) throw error;
      fail(fw.framework, `${fw.framework} did not build: ${(error instanceof Error ? error.message : String(error)).split('\n').slice(0, 2).join(' ')}`);
    }
  }
  const tailwind = await buildTailwind(bundles);
  run.alive();
  writeFileSync(join(www, 'tw.css'), tailwind);

  // owned before the check: a server or browser that finished starting after the stop is closed, not left running
  const server = await startServer(www, options.assetsDir ? resolve(options.assetsDir) : null);
  run.own(server.close);
  run.alive();
  const browser = await launch(options.executablePath);
  run.own(browser.close);
  run.alive();

  const shots = new Map<string, Shot>();
  const blocked: string[] = [];
  const pageErrors: string[] = [];
  let discoveredSteps: VerifyStep[] | null = null;
  if (autoMax > 0) {
    // the script is discovered on a fresh React page of its own; the pages that are compared never see discovery
    const sp = await newSandboxPage(browser.browser, server.origin, width, height, pageTimeout);
    try {
      run.alive();
      try {
        await sp.page.goto(`${server.origin}/react.html`, { waitUntil: 'load' });
        run.alive();
        await sp.page.waitForFunction(() => window.__morphReady === true, undefined, { timeout: pageTimeout });
        run.alive();
      } catch (error) {
        run.alive();
        fail('react', `react: the auto-steps page did not render within ${pageTimeout / 1000}s: ${sp.errors.length ? sp.errors.slice(0, 3).join(' | ') : firstLine(error)}`);
      }
      await sp.page.evaluate((m) => window.__morphClock?.advance(m) ?? Promise.resolve(0), settle);
      run.alive();
      const found = await discoverSteps(sp, { maxSteps: autoMax, stepMs: step, width, height, alive: () => run.alive() });
      discoveredSteps = found.steps;
      // what discovery found is held to the same check as a script given by hand
      if (found.steps.length) checkSteps(found.steps);
      steps = found.steps;
      diagnostics.push(
        found.steps.length
          ? { code: 'auto-steps', severity: 'info', message: `${found.steps.length} step(s) discovered on the React page (${found.attempts} tried${found.animated ? '; the page moves on its own, so a change was judged on the DOM facts alone' : ''}).` }
          : { code: 'auto-steps-none', severity: 'warning', message: `no control on the React page changed its render or its DOM state (${found.attempts} tried), so no step was discovered.` },
      );
    } finally {
      blocked.push(...sp.blocked);
      pageErrors.push(...sp.errors.map((e) => `react: auto-steps: ${e}`));
      await sp.context.close().catch(() => undefined);
    }
  }
  // with the leak check: what each framework's page still runs after unmount, before the runtime's share is taken off
  const leftovers = new Map<Framework, LeakCounts>();
  const unmountFailed = (framework: Framework, message: string): void => {
    diagnostics.push({ code: 'unmount-failed', severity: 'error', message: `${framework}: the unmount leak check could not run: ${message}`, ...(framework === 'react' ? {} : { target: framework }) });
  };
  // with steps: each framework's run of the script, and how many steps React itself could carry out (a step React
  // cannot carry out is the script's error, and no target is asked to do it)
  const stepRuns = new Map<Framework, StepRun>();
  // the content check (the gate's): what each page shows, at rest and after each step, against React
  const wantContent = options.content === true;
  let reactSteps = steps.length;
  const alive = (): void => run.alive();
  /**
   * Runs the script on a fresh page (the fixed states have already hovered and pressed the main one): load, settle,
   * then for each step its action, its virtual wait, a shot and the DOM facts. It stops at the first step that cannot
   * be carried out there.
   */
  const runSteps = async (framework: Framework): Promise<void> => {
    const record: StepRun = { start: null, shots: new Map(), facts: new Map(), startContent: null, content: new Map(), failure: null };
    stepRuns.set(framework, record);
    const limit = framework === 'react' ? steps.length : reactSteps;
    // with the content check the page is opened even with no step, for what it shows at rest
    if (!limit && !wantContent) return;
    const sp = await newSandboxPage(browser.browser, server.origin, width, height, pageTimeout);
    let i = 0;
    try {
      run.alive();
      try {
        await sp.page.goto(`${server.origin}/${framework}.html`, { waitUntil: 'load' });
        run.alive();
        await sp.page.waitForFunction(() => window.__morphReady === true, undefined, { timeout: pageTimeout });
        run.alive();
      } catch (error) {
        run.alive();
        const why = sp.errors.length ? sp.errors.slice(0, 3).join(' | ') : firstLine(error);
        throw new Error(`the steps page did not render within ${pageTimeout / 1000}s: ${why}`);
      }
      const advance = async (ms: number): Promise<void> => {
        await sp.page.evaluate((m) => window.__morphClock?.advance(m) ?? Promise.resolve(0), ms);
        run.alive();
      };
      await advance(settle);
      if (framework === 'react') {
        record.start = await shootPage(sp.page, width, height);
        run.alive();
      }
      if (wantContent) record.startContent = await collectContent(sp.page, alive);
      for (; i < limit; i++) {
        const current = steps[i];
        if (!current) break;
        try {
          await performStep(sp.page, current, alive);
        } catch (error) {
          run.alive();
          if (!(error instanceof StepError)) throw error;
          record.failure = { index: i, kind: error.kind, message: error.message };
          break;
        }
        await advance(current.wait ?? step);
        record.shots.set(i, await shootPage(sp.page, width, height));
        run.alive();
        record.facts.set(i, await collectFacts(sp.page, alive));
        if (wantContent) record.content.set(i, await collectContent(sp.page, alive));
      }
    } catch (error) {
      // a page that broke because the run was stopped is the stop
      run.alive();
      record.failure = { index: i, kind: 'page', message: firstLine(error) };
    } finally {
      blocked.push(...sp.blocked);
      pageErrors.push(...sp.errors.map((e) => `${framework}: steps: ${e}`));
      await sp.context.close().catch(() => undefined);
    }
    run.alive();
    if (framework !== 'react' || !record.failure) return;
    const { index, kind, message } = record.failure;
    // React's steps page failing to load is React failing to render, as on the main page
    if (kind === 'page') fail('react', `react: ${message}`);
    reactSteps = index;
    const name = steps[index]?.name ?? String(index + 1);
    diagnostics.push({ code: 'step-script', severity: 'error', message: `step "${name}": ${kind === 'missing' ? `${message} in React, so the script is wrong here` : `it could not be carried out in React (${message})`}; it and the ${steps.length - index - 1} step(s) after it were not run anywhere.` });
  };
  for (const fw of frameworks) {
    if (failed.has(fw.framework)) continue;
    run.alive();
    const sp = await newSandboxPage(browser.browser, server.origin, width, height, pageTimeout, leakCheck ? LEAK_PROBE_SCRIPT : undefined);
    try {
      try {
        await sp.page.goto(`${server.origin}/${fw.framework}.html`, { waitUntil: 'load' });
      } catch (error) {
        const why = sp.errors.length ? sp.errors.slice(0, 3).join(' | ') : error instanceof Error ? (error.message.split('\n')[0] ?? error.message) : String(error);
        throw new MorphError('render-failed', `${fw.framework} did not render within ${pageTimeout / 1000}s: ${why}`);
      }
      try {
        await sp.page.waitForFunction(() => window.__morphReady === true, undefined, { timeout: pageTimeout });
      } catch (error) {
        const why = sp.errors.length ? sp.errors.slice(0, 3).join(' | ') : error instanceof Error ? error.message.split('\n')[0] : String(error);
        throw new MorphError('render-failed', `${fw.framework} did not render within ${pageTimeout / 1000}s: ${why}`);
      }
      const advance = (ms: number): Promise<number> => sp.page.evaluate((m) => window.__morphClock?.advance(m) ?? Promise.resolve(0), ms);
      const box = (): Promise<Shot['box']> => componentBox(sp.page);
      const shoot = (): Promise<Shot> => shootPage(sp.page, width, height);
      await advance(settle);
      shots.set(`idle:${fw.framework}`, await shoot());
      const b = await box();
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      if (states.includes('hover') || states.includes('active')) {
        await sp.page.mouse.move(cx, cy);
        await advance(step);
        if (states.includes('hover')) shots.set(`hover:${fw.framework}`, await shoot());
      }
      if (states.includes('active')) {
        await sp.page.mouse.down();
        await advance(Math.round(step / 2));
        shots.set(`active:${fw.framework}`, await shoot());
        await sp.page.mouse.up();
      }
      if (leakCheck) {
        // the renders stand whatever the unmount does: a failed check is reported on its own
        try {
          run.alive();
          leftovers.set(fw.framework, await measureUnmount(sp.page, run));
        } catch (error) {
          run.alive();
          unmountFailed(fw.framework, error instanceof Error ? (error.message.split('\n')[0] ?? error.message) : String(error));
        }
      }
    } catch (error) {
      // a page that broke because the run was stopped (its browser closed) is the stop, not that target's failure
      run.alive();
      // a target that fails part way has no comparison at all (no state is compared on a half run)
      for (const state of states) shots.delete(`${state}:${fw.framework}`);
      fail(fw.framework, error instanceof Error ? (error.message.split('\n')[0] ?? error.message) : String(error));
    } finally {
      blocked.push(...sp.blocked);
      pageErrors.push(...sp.errors.map((e) => `${fw.framework}: ${e}`));
      await sp.context.close().catch(() => undefined);
    }
    // with the content check the steps page opens with no step too, for what it shows at rest
    if ((steps.length || wantContent) && !failed.has(fw.framework)) {
      run.alive();
      await runSteps(fw.framework);
    }
  }

  const leaks = leakCheck ? await unmountLeaks(leftovers, { run, temp: temp.dir, www, project, browser: browser.browser, origin: server.origin, pageTimeout, settle, step, states, width, height, reactRuntime }, diagnostics, unmountFailed) : null;
  run.alive();

  const result: VerifyResult = { file: compiled.file, exportName, comparisons: [], shots: [], blocked, pageErrors, minMatch: 0, diagnostics, ...(leaks ? { leaks } : {}), ...(discoveredSteps ? { discoveredSteps } : {}) };
  const diffs = new Map<string, Buffer>();
  const blank = new Set<string>();
  for (const [key, shot] of shots) {
    const [state, framework] = key.split(':') as [InteractionState, StateShot['framework']];
    const v = variance(decodePng(shot.png));
    result.shots.push({ state, framework, png: shot.png, box: { width: shot.box.width, height: shot.box.height }, variance: v });
    if (v === 0 || shot.box.width === 0 || shot.box.height === 0) blank.add(key);
  }
  // two blank renders match perfectly and prove nothing: a comparison with a blank side scores 0
  const blankSides = (state: InteractionState, framework: string) => [`${state}:react`, `${state}:${framework}`].filter((k) => blank.has(k)).map((k) => k.split(':')[1]);
  const idleReact = shots.get('idle:react');
  // each target's idle comparison, for the content check at rest (its mask of differing pixels)
  const idleDiffs = new Map<string, ReturnType<typeof compare>>();
  for (const state of states) {
    const react = shots.get(`${state}:react`);
    if (!react) continue;
    const changed = state === 'idle' || !idleReact ? null : compare(idleReact.png, react.png).diffPixels > 0;
    for (const fw of frameworks) {
      if (fw.framework === 'react') continue;
      const other = shots.get(`${state}:${fw.framework}`);
      if (!other) continue;
      const d = compare(react.png, other.png);
      if (state === 'idle') idleDiffs.set(fw.framework, d);
      diffs.set(`${state}:${fw.framework}`, d.png);
      const empty = blankSides(state, fw.framework);
      if (empty.length) diagnostics.push({ code: 'verify-blank', severity: 'error', message: `${state}: ${empty.length === 2 ? 'both renders are' : `the ${empty[0]} render is`} blank, so it cannot count as a match.`, target: fw.framework });
      const comparison: StateComparison = { state, target: fw.framework, match: empty.length ? 0 : d.match, diffPixels: d.diffPixels, totalPixels: d.totalPixels, changedFromIdle: changed, cluster: d.cluster };
      result.comparisons.push(comparison);
    }
  }
  if (steps.length) {
    const compared = compareSteps(steps, reactSteps, stepRuns, diagnostics, diffs);
    result.steps = compared.comparisons;
    result.stepShots = compared.shots;
  }
  if (wantContent) {
    // what each target shows at rest against React (the content check, the gate's)
    const reactStart = stepRuns.get('react')?.startContent;
    result.contentStart = [];
    for (const [framework, record] of stepRuns) {
      if (framework === 'react' || !reactStart || !record.startContent) continue;
      const reactIdle = shots.get('idle:react');
      const theirIdle = shots.get(`idle:${framework}`);
      result.contentStart.push({ target: framework, mismatches: contentCheck(reactStart, record.startContent, reactIdle?.png ?? null, theirIdle?.png ?? null, idleDiffs.get(framework)) });
    }
  }
  // steps count only when there are any: without them minMatch is the fixed states' alone, as it always was
  const matches = [...result.comparisons.map((c) => c.match), ...(result.steps ?? []).map((c) => c.match)];
  result.minMatch = matches.length ? Math.min(...matches) : 0;
  run.alive();
  if (options.reportDir) {
    const dir = resolve(options.reportDir);
    mkdirSync(dir, { recursive: true });
    const name = `${exportName}.verify.html`;
    writeFileSync(join(dir, name), htmlReport(result, diffs));
    result.reportPath = join(dir, name);
  }
  return result;
}

function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split('\n')[0] ?? message;
}

/**
 * An icon whose box differs from React's by more than this share of its pixels is a different icon (or none). Measured
 * (December 2026) over the visual suite's correct conversions: of 1,491 icon boxes, 1,485 at 0% and the rest at 8.6% at
 * most (an icon caught mid-transition); a wrong icon 25%, a missing one 32%.
 */
export const ICON_DIFF_LIMIT = 0.15;

/**
 * The content check (the gate's): the text the target shows against React's, and each icon React draws (its box, from
 * React's page) compared pixel by pixel inside its box in the two shots. Without both shots only the text is compared.
 */
function contentCheck(react: StepFacts, actual: StepFacts, reactPng: Buffer | null, actualPng: Buffer | null, diff?: ReturnType<typeof compare>): StepStateMismatch[] {
  const text = (f: StepFacts): string | undefined => f.find(([k]) => k === 'content text')?.[1];
  const out: StepStateMismatch[] = [];
  const [ours, theirs] = [text(react), text(actual)];
  if (ours !== theirs) out.push({ fact: 'content text', react: ours ?? null, actual: theirs ?? null });
  const boxes = (react.find(([k]) => k === 'content icons')?.[1] ?? '')
    .split(';')
    .filter(Boolean)
    .map((b) => {
      const [x = 0, y = 0, width = 0, height = 0] = b.split(',').map(Number);
      return { x, y, width, height };
    });
  if (reactPng && actualPng && boxes.length) {
    const shares = boxDiff(reactPng, actualPng, boxes, diff);
    for (const [i, share] of shares.entries()) {
      const b = boxes[i];
      if (b && share > ICON_DIFF_LIMIT) out.push({ fact: 'content icon', react: `the icon at ${b.x},${b.y} (${b.width}x${b.height})`, actual: `${Math.round(share * 100)}% of its pixels differ` });
    }
  }
  return out;
}

/**
 * Compares each step's shot in every target with React's after the same step (the pixel rule and the blank rule of the
 * fixed states), and its DOM facts with React's. A step a target could not carry out scores 0 and says why, and so does
 * every step after it (they were not run there).
 */
function compareSteps(steps: VerifyStep[], reactSteps: number, runs: Map<Framework, StepRun>, diagnostics: Diagnostic[], diffs: Map<string, Buffer>): { comparisons: StepComparison[]; shots: NonNullable<VerifyResult['stepShots']> } {
  const shots: NonNullable<VerifyResult['stepShots']> = [];
  const variances = new Map<Shot, number>();
  const varianceOf = (shot: Shot): number => {
    let v = variances.get(shot);
    if (v === undefined) variances.set(shot, (v = variance(decodePng(shot.png))));
    return v;
  };
  for (const [framework, record] of runs) {
    for (const [i, shot] of record.shots) shots.push({ step: steps[i]?.name ?? String(i + 1), framework, png: shot.png, box: { width: shot.box.width, height: shot.box.height }, variance: varianceOf(shot) });
  }
  const comparisons: StepComparison[] = [];
  const react = runs.get('react');
  if (!react) return { comparisons, shots };
  let before = react.start;
  for (let i = 0; i < reactSteps; i++) {
    const step = steps[i];
    const ours = react.shots.get(i);
    if (!step || !ours) break;
    const previous = before;
    const changedInReact = previous ? compare(previous.png, ours.png).diffPixels > 0 : true;
    before = ours;
    if (isBlank(ours, varianceOf(ours))) {
      diagnostics.push({ code: 'step-script', severity: 'error', message: `step "${step.name}": the React shot after it is blank, so nothing can be compared on this step.` });
      continue;
    }
    for (const [framework, record] of runs) {
      if (framework === 'react') continue;
      const base = { step: step.name, index: i, target: framework, changedInReact };
      const failure = record.failure;
      if (failure && failure.index <= i) {
        const message =
          failure.index < i
            ? `not run: step "${steps[failure.index]?.name ?? failure.index + 1}" could not be carried out before it`
            : failure.kind === 'missing'
              ? `${failure.message} in ${framework} (it does in React)`
              : failure.kind === 'failed'
                ? `it could not be carried out in ${framework}: ${failure.message}`
                : `the ${framework} steps page failed: ${failure.message}`;
        if (failure.index === i) diagnostics.push({ code: failure.kind === 'missing' ? 'step-missing' : 'step-failed', severity: 'error', message: `step "${step.name}": ${message}${i + 1 < reactSteps ? `; the ${reactSteps - i - 1} step(s) after it were not run` : ''}.`, target: framework });
        comparisons.push({ ...base, match: 0, diffPixels: 0, totalPixels: 0, changedPixels: 0, changedMatch: null, state: [], failure: message });
        continue;
      }
      const theirs = record.shots.get(i);
      if (!theirs) continue;
      const d = compare(ours.png, theirs.png);
      diffs.set(`step:${i}:${framework}`, d.png);
      // judged on the whole shot and on the pixels the step changed in React, whichever is lower
      const region = previous ? changedRegion(previous.png, ours.png, theirs.png) : { changedPixels: 0, match: null };
      const match = Math.min(d.match, region.match ?? 1);
      const changed = { changedPixels: region.changedPixels, changedMatch: region.match };
      const state = diffFacts(react.facts.get(i) ?? [], record.facts.get(i) ?? []);
      const content = react.content.has(i) && record.content.has(i) ? contentCheck(react.content.get(i) ?? [], record.content.get(i) ?? [], ours.png, theirs.png, d) : [];
      if (state.length) diagnostics.push({ code: 'step-state', severity: 'warning', message: `step "${step.name}": ${framework} differs from React in ${describeMismatches(state)}.`, target: framework });
      if (isBlank(theirs, varianceOf(theirs))) {
        diagnostics.push({ code: 'step-blank', severity: 'error', message: `step "${step.name}": the ${framework} shot after it is blank, so it cannot count as a match.`, target: framework });
        comparisons.push({ ...base, match: 0, diffPixels: d.diffPixels, totalPixels: d.totalPixels, ...changed, state, failure: `the ${framework} shot is blank` });
        continue;
      }
      comparisons.push({ ...base, match, diffPixels: d.diffPixels, totalPixels: d.totalPixels, cluster: d.cluster, ...changed, state, ...(content.length ? { content } : {}) });
    }
  }
  return { comparisons, shots };
}

