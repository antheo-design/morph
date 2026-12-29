/** Public types shared by the analyzer, the emitters, verify and the CLI. */
import type { Rule } from './learns/rule.js';

export type Target = 'vue' | 'svelte' | 'angular' | 'react-native';
export const TARGETS: readonly Target[] = ['vue', 'svelte', 'angular', 'react-native'];
/** The targets morph holds to its full bar (compiled, type-checked, scored in a browser); the default. */
export const TIER_ONE: readonly Target[] = ['vue', 'svelte'];
/**
 * Targets asked for by name. Angular is checked by the Angular compiler in strict mode (strictTemplates) and needs the
 * optional @angular packages; React Native is experimental: not yet held to the full bar.
 */
export const EXPERIMENTAL: readonly Target[] = ['react-native'];
export type WebTarget = Exclude<Target, 'react-native'>;
export const WEB_TARGETS: readonly WebTarget[] = ['vue', 'svelte', 'angular'];
/** Targets whose output is single-file components (.vue, .svelte). */
export type SfcTarget = 'vue' | 'svelte';

export type Severity = 'error' | 'warning' | 'info';

/**
 * One finding. `error` blocks a clean conversion (the construct is not converted), `warning` means the output works
 * but differs from the React original in a stated way, `info` is a note that changes nothing visible.
 */
export interface Diagnostic {
  code: string;
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
  target?: Target;
}

/**
 * `bridged` (bridge mode only, opt-in): the compiler refused the file, and a thin wrapper in the target mounts the React
 * original with react-dom instead. It is not a conversion: never counted as clean, partial or supported.
 *
 * `assisted` (assisted mode only, opt-in): a model wrote the output, and it passed every gate (the target's compiler,
 * the strict type check, the browser harness against the React original, the unmount check). It is not the compiler's
 * conversion: never counted as clean or partial.
 */
export type Status = 'clean' | 'partial' | 'unsupported' | 'bridged' | 'assisted';

/** Counts by status: `bridged` is present only in a run with bridge mode on, `assisted` only in one with assisted mode on. */
export type StatusCounts = Record<Exclude<Status, 'bridged' | 'assisted'>, number> & { bridged?: number; assisted?: number };

export interface PropInfo {
  name: string;
  optional: boolean;
  hasDefault: boolean;
  kind: 'value' | 'children' | 'node' | 'event' | 'class' | 'style' | 'ref';
}

export interface ComponentInfo {
  name: string;
  exported: boolean;
  isDefault: boolean;
  props: PropInfo[];
  hooks: string[];
  usesMotion: boolean;
  usesCanvas: boolean;
  usesWebGL: boolean;
}

export interface Features {
  tailwind: boolean;
  framerMotion: boolean;
  canvas2d: boolean;
  webgl: boolean;
  glsl: boolean;
  svg: boolean;
  cssImports: string[];
  nextFont: boolean;
  customHooks: string[];
  effects: number;
}

export interface ModuleImport {
  source: string;
  kind: 'react' | 'motion' | 'local' | 'css' | 'next-font' | 'next-web' | 'next-app' | 'icons' | 'agnostic' | 'react-lib' | 'unsupported' | 'unknown';
  resolved?: string;
  names: string[];
}

export interface AnalyzeResult {
  file: string;
  components: ComponentInfo[];
  hooks: string[];
  imports: ModuleImport[];
  features: Features;
  diagnostics: Diagnostic[];
  /** every local file the entry pulls in, the entry first */
  graph: string[];
}

export interface EmittedFile {
  /** path relative to the output root, with forward slashes */
  path: string;
  contents: string;
  /** `web`: part of the page of a web view, in React Native output; it runs in a browser, not among the native files */
  kind: 'component' | 'module' | 'style' | 'core' | 'report' | 'web' | 'asset';
  /** how `contents` holds a file that is no text: a picture the code imports (`kind: 'asset'`). `bytesOf` gives it as it is */
  encoding?: 'base64';
}

export interface FidelityItem {
  feature: string;
  weight: number;
  detail: string;
}

export interface FidelityReport {
  score: number;
  lost: FidelityItem[];
  kept: string[];
}

export interface TargetResult {
  target: Target;
  status: Status;
  files: EmittedFile[];
  diagnostics: Diagnostic[];
  /** whether every emitted file passed the target's real compiler or parser */
  validated: boolean;
  fidelity?: FidelityReport;
}

export interface CompileResult {
  file: string;
  status: Status;
  analysis: AnalyzeResult;
  targets: TargetResult[];
}

export interface ProjectOptions {
  /** project root: imports may not leave it; defaults to the nearest folder with a tsconfig.json or package.json */
  root?: string;
  /** import aliases, e.g. { '@/': '<root>/src/' }; defaults to tsconfig `paths` */
  aliases?: Record<string, string>;
}

export interface CompileOptions extends ProjectOptions {
  targets?: Target[];
  /** run the real target compilers over every emitted file (default true) */
  validate?: boolean;
  /**
   * type-check validated Vue and Svelte output, strict, as vue-tsc and svelte-check would (default true; it needs
   * `validate`). Errors come back as `type-error` warnings. React Native output is checked against the project's own
   * React Native, or the one in the folder MORPH_NATIVE_KIT names; not checked, for want of both or with `false`, it
   * carries `rn-not-type-checked` and is never `clean`.
   */
  typecheck?: boolean;
  /** stops the compile between steps (it rejects with the signal's reason) */
  signal?: AbortSignal;
  /** told what the source is before anything is converted, and each target's result as it is ready; the next step waits for the answer */
  progress?: { analysed?: (analysis: AnalyzeResult) => void | Promise<void>; ready?: (result: TargetResult) => void | Promise<void> };
  /**
   * React Native: a component no native writing exists for runs in a labelled web view (default true; warning `web-view`
   * with the reason). `false`: it is refused instead, with every error the native writer found.
   */
  webViews?: boolean;
  /**
   * React Native: the app turns on React Native's newer filters, with which iOS draws blur(), grayscale(), saturate(),
   * contrast(), hue-rotate() and drop-shadow() on any box from iOS 16.4 on (default: what the app.json at the root says). That is
   * `"ios": { "infoPlist": { "ReactNativeReleaseLevel": "canary" } }` in app.json, which turns on all of that level.
   */
  iosFilters?: boolean;
  /**
   * React Native: the app is built by itself (`npx expo run:ios`, EAS Build) and does not run in Expo Go (default false),
   * so what needs a native module Expo Go lacks, as Web Audio does, counts as there.
   */
  ownBuild?: boolean;
  /**
   * bridge mode (default off): for a web target the compiler refuses, emit a wrapper that mounts the React original with
   * react-dom (status `bridged`, diagnostic `bridged`), when every prop it needs can cross. Off: nothing changes.
   */
  bridge?: boolean;
  /**
   * next/font/google (default off): ask Google Fonts at conversion time for the CSS and files Next.js would ask for, and
   * carry them in the output as next/font/local's files are (src/fonts). Only https://fonts.googleapis.com and
   * https://fonts.gstatic.com are asked, and every URL is logged. Off: nothing is fetched and the call becomes a generic
   * family, as before.
   */
  fonts?: boolean | FontsOptions;
  /**
   * M6, extract-UI mode (default off): the entry's component is sliced from its app before it converts. What it read
   * from `next/navigation` (useRouter, usePathname, useSearchParams, useParams), from a zustand store hook, from a
   * `'use server'` action or by awaiting while it rendered becomes value and callback props (warning `ui-extracted`,
   * plus `<Component>.contract.ts` with the exact boundary). The result is never clean: its props are wider than the
   * source's. A shape it does not slice converts as without the option (note `ui-extract-skipped`). Off: nothing changes.
   */
  extractUi?: boolean;
  /**
   * learned rules (default none; src/learns): React Morph cannot convert, rewritten to React that does the same and that it
   * can. They are tried only for a target that refused the file, and only when the result is better; each use is an info
   * `rule` on the line it stands. `loadRules` reads a project's own and proves each before it is used.
   */
  rules?: readonly Rule[];
}

/** Where the fonts option keeps what it downloaded, and whether it may download at all. */
export interface FontsOptions {
  /** folder for downloaded CSS and files, reused between runs (default: a folder in the system temp directory) */
  cache?: string;
  /** a file each requested URL is appended to before it is requested (default: requests.log in the cache folder) */
  log?: string;
  /** read the cache only: a font not in it keeps its warning, nothing is requested */
  offline?: boolean;
}

export interface BatchEntry {
  file: string;
  status: Status;
  targets: Record<Target, { status: Status; validated: boolean; diagnostics: number; fidelity?: number }>;
  diagnostics: Diagnostic[];
}

export interface BatchReport {
  generatedAt: string;
  root: string;
  dirs: string[];
  totals: {
    files: number;
    byTarget: Record<Target, StatusCounts>;
    allTargets: StatusCounts;
    validationFailures: Record<Target, number>;
  };
  topCauses: { code: string; severity: Severity; count: number; files: number; example: string }[];
  entries: BatchEntry[];
  /**
   * Targets a run that named none left out, each with why (today: Angular when its optional packages are not installed).
   * Absent when every target ran. A target listed here has zero counts in `totals.byTarget` and no status in the entries.
   */
  skippedTargets?: { target: Target; reason: string }[];
}

export interface BatchOptions extends CompileOptions {
  /** write emitted files here (one folder per target) */
  outDir?: string;
  /** only these sub-folders of the input */
  include?: string[];
  exclude?: string[];
  /** the longest one file may take, ms (default 180000): a file that takes longer is stopped and reported as `compile-timeout` */
  fileTimeoutMs?: number;
}

export type InteractionState = 'idle' | 'hover' | 'active';

/**
 * Where a step acts, found the same way on the React page and on every target page, inside the component's root, first
 * match in document order: an ARIA role with an exact accessible name (the name is optional), an exact text, or a CSS
 * selector. A selector should name only what the component's own markup says (a tag, an attribute such as `type`,
 * `value`, `aria-*`, `data-*`, or its structure), never a generated class or a framework's attribute.
 */
export type StepLocator = { role: string; name?: string } | { text: string } | { selector: string };

/** The keys a `press` step may send: these, or any single printable character (`/`, `,`, `a`). */
export const STEP_KEYS = ['Escape', 'Enter', 'Space', 'Tab', 'Shift+Tab', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'] as const;

/**
 * One user action, then a shot named by the step, compared with React's shot after the same step. `wait` is virtual
 * time (ms, default `stepMs`, at most 5000) stepped after the action so transitions finish before the shot.
 *
 * - `click`: the pointer moves to the centre of the target, presses and releases (a real click, hit-tested);
 * - `hover`: the pointer moves to the centre of the target; `leave`: the pointer moves to the page's top-left corner;
 * - `focus`: the target is focused;
 * - `type`: the target is focused with the caret at the end (or its text selected and deleted, with `clear`), then the
 *   text is typed key by key;
 * - `press`: one key, sent to the target (focused first) or, without one, to whatever has focus; with `hold`, the key
 *   is held down for that many virtual ms before it is released (as a person's finger holds it), so timers a key-down
 *   starts run while the key is still down, as they do for a user; without it, down and up come in the same instant;
 * - `right-click`: the pointer moves to the centre of the target and presses and releases its right button (the
 *   browser fires `contextmenu` as it does for a person's right click);
 * - `drag` (X6): the pointer moves to the centre of the target and presses the left button, then moves in `moves`
 *   even steps (default 5) to `to` (an offset `{ dx, dy }` in CSS px from where it pressed, or the centre of another
 *   target), with `duration` virtual ms (default 160) spread evenly between the moves, as a hand drags, then releases.
 *   Every event is real browser input; the target is found once, before the press;
 * - `wait`: nothing but time.
 */
export type VerifyStep =
  | { name: string; action: 'click' | 'hover' | 'focus'; target: StepLocator; wait?: number }
  | { name: string; action: 'type'; target: StepLocator; text: string; clear?: boolean; wait?: number }
  | { name: string; action: 'press'; key: string; target?: StepLocator; wait?: number; hold?: number }
  | { name: string; action: 'right-click'; target: StepLocator; wait?: number }
  | { name: string; action: 'drag'; target: StepLocator; to: { dx: number; dy: number } | StepLocator; moves?: number; duration?: number; wait?: number }
  | { name: string; action: 'leave' | 'wait'; wait?: number };

export interface VerifyOptions extends ProjectOptions {
  /**
   * the content check (the gate turns it on): what the page shows at rest and after each step (its rendered text and
   * the shapes it draws in SVG) compared with React's, in `contentStart` and each step's `content`
   */
  content?: boolean;
  /** stops the run wherever it is: it rejects with the signal's reason and closes what it opened (browser, server, temporary folder) */
  signal?: AbortSignal;
  /** the named export to render; default: the file's default export, else its first exported component */
  exportName?: string;
  props?: Record<string, unknown>;
  states?: InteractionState[];
  targets?: WebTarget[];
  /** the component fills the box it is given (a background): it gets the whole viewport as its box, not a centred spot */
  fill?: boolean;
  /** viewport, CSS px */
  width?: number;
  height?: number;
  /** virtual ms to let the idle state settle, and to step after each interaction */
  settleMs?: number;
  stepMs?: number;
  /** where to write the HTML report and PNGs; nothing is written without it */
  reportDir?: string;
  /** Chrome or Chromium executable; default: the installed Chrome channel */
  executablePath?: string;
  /** per-page render timeout, ms (max 10000) */
  pageTimeoutMs?: number;
  /** whole run timeout, ms (max 60000) */
  totalTimeoutMs?: number;
  /** for tests: extra code bundled into each page before the component (e.g. a network probe) */
  probe?: string;
  /** render these files for a target instead of the compiler's output (the repair loop scores candidates this way) */
  files?: Partial<Record<WebTarget, EmittedFile[]>>;
  /** a folder of static files the component loads by absolute path (a site's public folder: `/photos/1.jpg`), served on the sandbox origin */
  assetsDir?: string;
  /** an existing compile of the same file (with every target asked for): verify renders it instead of compiling again */
  compiled?: CompileResult;
  /**
   * after the renders, unmount the component the framework's own way and report what it left running (frames, timers,
   * listeners on things that outlive it, observers) in `VerifyResult.leaks`. Off by default: without it verify is unchanged.
   */
  unmount?: boolean;
  /**
   * scripted user actions, run on a fresh page in React and in every target after the fixed states: each step's shot is
   * compared with React's, and a few framework-neutral DOM facts with React's (in `VerifyResult.steps`). Without steps
   * verify is unchanged.
   */
  steps?: VerifyStep[];
  /**
   * with no `steps`: discover a script on the React page alone (at most `maxSteps`, default 12, at most 24) and run it
   * through the steps runner exactly as a given script (`VerifyResult.discoveredSteps`). Ignored when `steps` is given.
   */
  autoSteps?: boolean | { maxSteps?: number };
  /** as CompileOptions.fonts: the React page then loads the very Google font files the output carries */
  fonts?: boolean | FontsOptions;
}

/** One DOM fact that differs from React's after a step (null: the fact is missing on that side). */
export interface StepStateMismatch {
  /** `focus`, or what and which attribute: `switch "Email notifications" aria-checked`, `textbox "Topics" value` */
  fact: string;
  react: string | null;
  actual: string | null;
}

export interface StepComparison {
  step: string;
  /** the step's place in the script, from 0 */
  index: number;
  target: WebTarget;
  /** the lower of the whole-shot match and `changedMatch`: a step is judged on the whole page and on what it changed */
  match: number;
  diffPixels: number;
  totalPixels: number;
  /**
   * the largest patch of differing pixels (pixels within 2 px of one another) and its box, null when none differs;
   * it says where the shot differs most (not a verdict: text placed a fraction of a pixel off makes patches this size too)
   */
  cluster?: { pixels: number; x: number; y: number; width: number; height: number } | null;
  /** whether the step visibly changed the React render (its shot differs from React's shot before the step) */
  /** with `content`: how what the target shows after the step differs from React (absent when it does not) */
  content?: StepStateMismatch[];
  changedInReact: boolean;
  /** how many pixels the step changed in React */
  changedPixels: number;
  /**
   * of the pixels the step changed in React, the share where the target matches React after it (null when React
   * changed nothing). A step usually changes a small part of the page, so a target that ignores it can still match
   * most of the shot: this is what catches it.
   */
  changedMatch: number | null;
  /** the DOM facts that differ from React's after the step (state the pixels may not show) */
  state: StepStateMismatch[];
  /** why this target could not be compared on this step (its target matched nothing, the action failed, a blank shot, an earlier step failed); match is 0 */
  failure?: string;
}

/** The page after one step, in one framework. */
export interface StepShot {
  /** the step's name */
  step: string;
  framework: 'react' | WebTarget;
  png: Buffer;
  box: { width: number; height: number };
  variance: number;
}

export interface LeakListener {
  /** `window`, `document`, `html`, `body`, an element still in the document (`div#root`), `visualViewport`, `matchMedia(<query>)`, or another target's class name */
  target: string;
  type: string;
  count: number;
}

export interface LeakObserver {
  /** `ResizeObserver`, `IntersectionObserver` or `MutationObserver` */
  kind: string;
  count: number;
}

/** What is still running after an unmount. */
export interface LeakCounts {
  /** requestAnimationFrame loops still requesting frames after the settle time */
  raf: number;
  /** intervals never cleared */
  intervals: number;
  /** timeouts still pending at the end of the window: re-armed after unmount, or longer than the window */
  timeouts: number;
  listeners: LeakListener[];
  /** observers still observing something */
  observers: LeakObserver[];
}

export interface UnmountLeaks extends LeakCounts {
  framework: 'react' | WebTarget;
  /**
   * what is left after mounting and unmounting an empty component in the same framework, driven the same way: the
   * framework runtime's own (React's root listeners, Angular's devtools hook) and the browser harness's. Already
   * subtracted from the counts.
   */
  runtime: LeakCounts;
  /** a target: what it leaves that React does not leave for the same component (null for React, or when React could not be measured) */
  beyondReact: LeakCounts | null;
  /** React: it leaves nothing. A target: it leaves nothing React does not (and React was measured). */
  clean: boolean;
}

export interface StateShot {
  state: InteractionState;
  framework: 'react' | WebTarget;
  png: Buffer;
  box: { width: number; height: number };
  variance: number;
}

export interface StateComparison {
  state: InteractionState;
  target: WebTarget;
  match: number;
  diffPixels: number;
  totalPixels: number;
  /** for hover and active: whether the React render differs from idle */
  changedFromIdle: boolean | null;
  /**
   * the largest patch of differing pixels (pixels within 2 px of one another) and its box, null when none differs;
   * it says where the shot differs most (not a verdict: text placed a fraction of a pixel off makes patches this size too)
   */
  cluster?: { pixels: number; x: number; y: number; width: number; height: number } | null;
}

export interface VerifyResult {
  file: string;
  exportName: string;
  comparisons: StateComparison[];
  shots: StateShot[];
  blocked: string[];
  pageErrors: string[];
  minMatch: number;
  /** with `content`: for each target, how what it shows at rest differs from React (empty when it does not) */
  contentStart?: { target: WebTarget; mismatches: StepStateMismatch[] }[];
  reportPath?: string;
  diagnostics: Diagnostic[];
  /** with `unmount`: one entry per framework that rendered and unmounted (React first) */
  leaks?: UnmountLeaks[];
  /** with `steps`: one entry per step and target, in script order (folded into `minMatch`) */
  steps?: StepComparison[];
  /** with `steps`: the shot after every step in React and in every target (the images behind `steps`; the HTML report in `reportDir` shows them) */
  stepShots?: StepShot[];
  /** with `autoSteps` (and no `steps`): the script discovered on the React page, which `steps` then compares */
  discoveredSteps?: VerifyStep[];
}
