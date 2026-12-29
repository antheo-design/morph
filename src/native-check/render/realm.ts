import { elementClass } from './host.js';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { dirname, join, posix } from 'node:path';
import vm from 'node:vm';
import { transformSync, type Loader, type TransformFailure } from 'esbuild';
import type { EmittedFile } from '../../types.js';
import { ASSET, metroFile } from '../metro.js';
import { PHONE_GAPS } from '../gaps.js';
import { PHONE_GLOBALS } from '../phone.js';
import type { Clock } from './clock.js';
import { RenderError, messageOfThrown, stackOfThrown } from './errors.js';
import type { Exports } from './react.js';

/** A line the code wrote to the console, or a warning of React or a stand-in. */
export interface LogLine {
  level: 'log' | 'info' | 'warn' | 'error' | 'debug';
  text: string;
}

export interface RealmOptions {
  clock: Clock;
  platform: 'ios' | 'android';
  /** the emitted files */
  files: readonly EmittedFile[];
  /** folders whose node_modules hold real packages, nearest first */
  roots: readonly string[];
  /** packages answered by stand-ins, made when first imported */
  standIn: (name: string) => Exports | null;
  log: (line: LogLine) => void;
  /** what the app's build does to an emitted file before it runs */
  build: (code: string, path: string) => string;
  /** an installed file without its Flow types, or null when the app has nothing that takes them out */
  withoutFlow: (code: string, path: string) => string | null;
  /** a callback to run later, tied to the thread it was asked for on, and whether React has nothing to do with it */
  carry: (run: () => void) => { run: () => void; quiet: boolean };
  /** what the test answers to a question of the code (`fetch`), or the usual */
  ask: (name: string, args: unknown[], usual: () => unknown) => unknown;
}

/** An installed package whose own code runs, with the few files that reach for native answered here. */
export interface Library {
  name: string;
  /** the file it starts at, from its folder */
  entry: string;
  /** answers by file, from its folder; `load` gives another file of the package, `real` the one that is answered */
  files: Readonly<Record<string, (load: (file: string) => Exports, real: () => Exports) => Exports>>;
  /** packages it imports that are answered for it alone, by name */
  imports?: Readonly<Record<string, Exports>>;
}

/** Where an emitted file's code says it comes from, in a stack: no real path can start like this. */
const SCHEME = 'phone:/';

/** Builtins of Node's engine that Hermes, a phone's engine, does not have. */
const NOT_IN_HERMES = [
  'WebAssembly', 'SharedArrayBuffer', 'Atomics', 'Temporal',
  ...PHONE_GAPS.flatMap(({ use }) => (use.on === 'member' && use.of === 'Intl' ? use.names.map((name) => `Intl.${name}`) : [])),
];

/** Installed files never change while the process lives, so each is compiled once and run in every realm. */
const scripts = new Map<string, vm.Script>();
/** Installed files written as ES modules: a package may give those another file than it gives a `require`. */
const modules = new Set<string>();

/**
 * A file that only passes on what other files export, as an icon package's index does for each of its thousands of icons:
 * every name with the file it comes from. Null for a file that does anything itself.
 */
type Barrel = Map<string, { from: string; name: string }>;
const barrels = new Map<string, Barrel | null>();
const PASSED_ON = /^\s*export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"];?/gm;

function barrelOf(code: string): Barrel | null {
  if (!/^\s*export\s*\{[^}]*\}\s*from/m.test(code)) return null;
  const names: Barrel = new Map();
  const rest = code.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(PASSED_ON, (_, list: string, from: string) => {
    for (const part of list.split(',')) {
      const [name, as] = part.trim().split(/\s+as\s+/);
      if (name) names.set(as ?? name, { from, name });
    }
    return '';
  });
  return rest.trim() ? null : names;
}

interface Loaded {
  exports: unknown;
  id: string;
  require?: (id: string) => unknown;
}

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();

/** Where installed names lead: the disk does not change while the process lives, and is slow to ask. */
const resolved = new Map<string, string | null>();
function once(key: string, find: () => string | null): string | null {
  let found = resolved.get(key);
  if (found === undefined) resolved.set(key, (found = find()));
  return found;
}

/** What an `exports` entry of a package.json gives a React Native bundler, for an import or for a require. */
function conditioned(entry: unknown, how: 'import' | 'require'): string | null {
  if (typeof entry === 'string') return entry;
  if (Array.isArray(entry)) return entry.map((e) => conditioned(e, how)).find((e) => e !== null) ?? null;
  if (typeof entry !== 'object' || entry === null) return null;
  for (const [condition, inner] of Object.entries(entry)) {
    const found = condition === 'react-native' || condition === how || condition === 'default' ? conditioned(inner, how) : null;
    if (found) return found;
  }
  return null;
}

/** The file of an installed package a name leads to, looked for as Metro looks. */
function installedFile(name: string, folders: readonly string[], platform: string, how: 'import' | 'require'): string | null {
  const parts = name.split('/');
  const pack = parts.slice(0, name.startsWith('@') ? 2 : 1).join('/');
  const rest = parts.slice(name.startsWith('@') ? 2 : 1).join('/');
  for (const folder of folders) {
    const dir = join(folder, 'node_modules', pack);
    if (!existsSync(join(dir, 'package.json'))) continue;
    const about = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { exports?: unknown; 'react-native'?: unknown; module?: string; main?: string };
    const subpath = rest ? `./${rest}` : '.';
    if (typeof about.exports === 'object' && about.exports !== null) {
      const map = about.exports as Record<string, unknown>;
      const listed = Object.keys(map).some((k) => k.startsWith('.')) ? map[subpath] : rest ? undefined : map;
      const file = conditioned(listed, how);
      if (file) return join(dir, file);
      const pattern = Object.entries(map).find(([k]) => k.endsWith('/*') && subpath.startsWith(k.slice(0, -1)));
      const target = pattern ? conditioned(pattern[1], how) : null;
      if (pattern && target) return metroFile(join(dir, target.replace('*', subpath.slice(pattern[0].length - 1))), platform, isFile);
    }
    const main = rest || (typeof about['react-native'] === 'string' ? about['react-native'] : (about.main ?? about.module ?? 'index.js'));
    const file = metroFile(join(dir, main), platform, isFile);
    if (file) return file;
  }
  return null;
}

/** A package's own name for one of its files (`#dev`), by the `imports` of the package the asking file is in, as Metro reads them. */
function ownFile(name: string, from: string, how: 'import' | 'require'): string | null {
  const home = above(from).find((dir) => existsSync(join(dir, 'package.json')));
  if (!home) return null;
  const { imports } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8')) as { imports?: Record<string, unknown> };
  const file = conditioned(imports?.[name], how);
  return file ? join(home, file) : null;
}

/** Folders from a file's own up to the drive's, for packages installed inside a package. */
function above(file: string): string[] {
  const out: string[] = [];
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    out.push(dir);
    if (dirname(dir) === dir) return out;
  }
}

/**
 * The JavaScript world of a rendered component: a realm of its own with a phone's globals and nothing of Node's, so
 * `document` throws here as it does there, `window.innerWidth` is undefined, and time stands still until it is moved.
 *
 * It keeps a component from seeing what a phone has not. It is no safe place for code one does not trust: Node's own
 * documentation says so of `vm`. Converting a component never comes here.
 */
export class Realm {
  readonly global: Record<string, unknown>;
  /** the Promise of this world: what code here awaits, and what its `instanceof` knows */
  readonly Promise: PromiseConstructor;
  /** the dice of this world, which fall the same way in every render */
  readonly random: () => number;
  private readonly modules = new Map<string, Loaded>();
  private readonly maps = new Map<string, { path: string; map: SourceMap }>();
  private readonly emitted: Map<string, EmittedFile>;
  /** folder of a package that runs with some of its files answered here → those answers */
  private readonly libraries = new Map<string, Library>();
  private readonly worklets = new Map<string, unknown>();

  constructor(private readonly options: RealmOptions) {
    this.emitted = new Map(options.files.map((f) => [f.path.replace(/\\/g, '/'), f]));
    this.global = vm.createContext({}) as Record<string, unknown>;
    this.Promise = vm.runInContext('Promise', this.global) as PromiseConstructor;
    this.furnish();
    this.random = vm.runInContext('Math.random', this.global) as () => number;
  }

  /** Gives the realm the globals of PHONE_GLOBALS. */
  private furnish(): void {
    const { clock, platform, log, carry, ask } = this.options;
    const { global } = this;
    // the outer realm's names go in first: they become properties of the inner global object
    vm.runInContext(NOT_IN_HERMES.map((n) => `delete globalThis.${n};`).join(''), global);
    for (const name of ['window', 'self', 'global']) global[name] = vm.runInContext('globalThis', global);
    const later = (run: unknown, ms: unknown, args: unknown[], every = false): number => {
      const { run: due, quiet } = carry(() => (run as (...a: unknown[]) => void)(...args));
      return clock.after(Number(ms ?? 0), due, { every, quiet });
    };
    const line = (level: LogLine['level']) => (...parts: unknown[]): void => log({ level, text: written(parts) });
    const start = clock.now();
    const given: Record<string, unknown> = {
      __DEV__: true,
      HermesInternal: {},
      navigator: { product: 'ReactNative' },
      process: { env: { NODE_ENV: 'development', EXPO_OS: platform } },
      console: { log: line('log'), info: line('info'), warn: line('warn'), error: line('error'), debug: line('debug'), trace: line('debug'), table: line('log'), group: line('log'), groupCollapsed: line('log'), groupEnd: () => {}, assert: (ok: unknown, ...rest: unknown[]) => (ok ? undefined : line('error')('Assertion failed', ...rest)), time: () => {}, timeEnd: () => {} },
      setTimeout: (run: unknown, ms?: unknown, ...args: unknown[]) => later(run, ms, args),
      setInterval: (run: unknown, ms?: unknown, ...args: unknown[]) => later(run, ms, args, true),
      setImmediate: (run: unknown, ...args: unknown[]) => later(run, 0, args),
      requestAnimationFrame: (run: (time: number) => void) => {
        const { run: due, quiet } = carry(() => run(clock.elapsed));
        return clock.frame(due, quiet);
      },
      requestIdleCallback: (run: (deadline: object) => void) => clock.after(1, () => run({ didTimeout: false, timeRemaining: () => 10 })),
      queueMicrotask: (run: () => void) => queueMicrotask(carry(run).run),
      performance: { now: () => clock.elapsed, timeOrigin: start, mark: () => ({}), measure: () => ({}) },
      alert: (message?: unknown) => log({ level: 'info', text: `alert: ${String(message)}` }),
      // a test must not reach the network, so nobody answers unless the test does
      fetch: (...args: unknown[]) => this.Promise.resolve(ask('fetch', args, () => new this.Promise<never>(() => {}))).then(answered),
      structuredClone: vm.runInContext(CLONE, global) as unknown,
      XMLHttpRequest: refusing('XMLHttpRequest'),
      WebSocket: refusing('WebSocket'),
      FileReader: refusing('FileReader'),
      Node: elementClass('Node'),
      Element: elementClass('Element'),
      HTMLElement: elementClass('HTMLElement'),
      DOMRect: Rect,
      DOMRectReadOnly: Rect,
    };
    for (const name of ['clearTimeout', 'clearInterval', 'clearImmediate', 'cancelAnimationFrame', 'cancelIdleCallback']) given[name] = (id: unknown) => clock.cancel(id);
    for (const name of Object.keys(PHONE_GLOBALS)) {
      if (name in global || name === 'require' || name === 'module') continue;
      const value = given[name] ?? (globalThis as Record<string, unknown>)[name];
      if (value !== undefined) global[name] = value;
    }
    global['now'] = () => clock.now();
    // the date and the dice of a render are the same every time
    vm.runInContext(
      `{ const now = globalThis.now; delete globalThis.now;
         const Real = Date;
         globalThis.Date = class Date extends Real { constructor(...parts) { if (parts.length) super(...parts); else super(now()); } static now() { return now(); } };
         let seed = 0x9e3779b9;
         Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }`,
      global,
    );
  }

  /** The exports of an emitted file, by its path. */
  file(path: string): Exports {
    return this.run(path.replace(/\\/g, '/')).exports as Exports;
  }

  /** The exports of an installed package, by name. */
  installed(name: string): Exports {
    const file = this.find(name, this.options.roots);
    if (!file) throw new RenderError('load', `${name} is not installed in ${this.options.roots.join(' or ')}`);
    return this.run(file).exports as Exports;
  }

  private find(name: string, folders: readonly string[], how: 'import' | 'require' = 'import'): string | null {
    const { platform } = this.options;
    return once(`${platform} ${how} ${name} ${folders.join()}`, () => installedFile(name, folders, platform, how));
  }

  /** The exports of an installed package that runs its own code, with some of its files answered here. */
  library(library: Library): Exports {
    const folder = this.options.roots.map((root) => join(root, 'node_modules', library.name)).find((dir) => existsSync(dir));
    if (!folder) throw new RenderError('load', `${library.name} is not installed in ${this.options.roots.join(' or ')}`);
    this.libraries.set(folder, library);
    return this.run(join(folder, library.entry)).exports as Exports;
  }

  /** A function from the code the worklets plugin wrote for the UI thread: made once, given its captured values by `this`. */
  worklet(code: string, map: string | undefined): unknown {
    let made = this.worklets.get(code);
    if (made === undefined) {
      const id = `worklet-${this.worklets.size + 1}`;
      if (map) {
        const parsed = JSON.parse(map) as { sources: string[] };
        const path = [...this.emitted.keys()].find((p) => parsed.sources[0]?.replace(/\\/g, '/').endsWith(p));
        if (path) this.maps.set(id, { path, map: new SourceMap(parsed as ConstructorParameters<typeof SourceMap>[0]) });
      }
      made = new vm.Script(code, { filename: SCHEME + id }).runInContext(this.global);
      this.worklets.set(code, made);
    }
    return made;
  }

  private run(id: string): Loaded {
    const known = this.modules.get(id);
    if (known) return known;
    const module: Loaded = { exports: {}, id };
    this.modules.set(id, module);
    const [folder, library] = this.libraryOf(id) ?? [];
    const answer = folder === undefined ? undefined : library?.files[id.slice(folder.length + 1).replace(/\\/g, '/')];
    if (answer && folder !== undefined) {
      const own = (): Exports => {
        const real: Loaded = { exports: {}, id };
        real.require = (name) => this.import(name, id);
        this.execute(real);
        return real.exports as Exports;
      };
      module.exports = Object.defineProperty(answer((file) => this.run(join(folder, file)).exports as Exports, own), '__esModule', { value: true });
      return module;
    }
    // a phone has no built-in modules; React looks for Node's timers to flush the work of act()
    module.require = (name) => (name === 'timers' ? { setImmediate } : this.import(name, id));
    if (id.endsWith('.json')) {
      module.exports = vm.runInContext(`(${this.read(id)})`, this.global);
      return module;
    }
    if (!this.emitted.has(id)) {
      let barrel = barrels.get(id);
      if (barrel === undefined) barrels.set(id, (barrel = barrelOf(this.read(id))));
      if (barrel) {
        // each file behind it is loaded when its name is first read: an app's bundler leaves the others out
        const exports = Object.defineProperty({}, '__esModule', { value: true });
        for (const [name, { from, name: there }] of barrel) Object.defineProperty(exports, name, { enumerable: true, get: () => (this.import(from, id) as Exports)[there] });
        module.exports = exports;
        return module;
      }
    }
    try {
      this.execute(module);
    } catch (error) {
      this.modules.delete(id);
      throw error;
    }
    return module;
  }

  private execute(module: Loaded): void {
    const wrapper = this.script(module.id).runInContext(this.global) as (...args: unknown[]) => void;
    wrapper.call(module.exports, module.exports, module.require, module);
  }

  private libraryOf(id: string): [string, Library] | undefined {
    for (const library of this.libraries) if (id.startsWith(library[0]) && /[\\/]/.test(id.charAt(library[0].length))) return library;
    return undefined;
  }

  private read(id: string): string {
    return this.emitted.get(id)?.contents ?? readFileSync(id, 'utf8');
  }

  private script(id: string): vm.Script {
    if (this.emitted.has(id)) {
      const { code, map } = translated(this.options.build(this.read(id), id), id, true);
      this.maps.set(id, { path: id, map: new SourceMap(JSON.parse(map)) });
      return wrapped(`"use strict"; ${code}`, SCHEME + id);
    }
    let script = scripts.get(id);
    if (!script) scripts.set(id, (script = this.installedScript(id)));
    return script;
  }

  /** An installed file as it is, when it is plain JavaScript; else translated, its Flow types taken out first. */
  private installedScript(id: string): vm.Script {
    const code = this.read(id);
    if (/\.c?js$/.test(id)) {
      try {
        return wrapped(code, id);
      } catch {
        // an ES module, or JSX, or types
      }
    }
    if (/^\s*(?:\*\/\s*)?(?:import|export)\b/m.test(code)) modules.add(id);
    try {
      return wrapped(translated(code, id, false).code, id);
    } catch (error) {
      const plain = /@flow|import type|\?:|: \?/.test(code) && id.endsWith('.js') ? this.options.withoutFlow(code, id) : null;
      if (plain === null) throw error;
      return wrapped(translated(plain, id, false).code, id);
    }
  }

  /** What `import … from name` gives the file `from`. */
  private import(name: string, from: string): unknown {
    const own = this.emitted.has(from);
    const has = (path: string): boolean => this.emitted.has(path);
    if (own && ASSET.test(name)) return { __esModule: true, default: 1 };
    if (own && /\.css$/.test(name)) return {};
    if (own) {
      // `@/lib/utils` and `~/lib/utils` name a file from the root of the output, or of its src folder
      const bases = name.startsWith('.') ? [posix.join(posix.dirname(from), name)] : /^[@~]\//.test(name) ? [name.slice(2), `src/${name.slice(2)}`] : [];
      for (const base of bases) {
        const file = metroFile(base, this.options.platform, has);
        if (file) return this.run(file).exports;
      }
      if (name.startsWith('.')) throw new RenderError('load', `${from} imports ${name}, which is not part of the output`, from);
    } else if (name.startsWith('.')) {
      const platform = this.libraryOf(from) ? null : this.options.platform;
      const base = join(dirname(from), name);
      const file = once(`${platform} ${base}`, () => metroFile(base, platform, isFile));
      if (file) return this.run(file).exports;
      throw new RenderError('load', `${from} imports ${name}, which is not there`);
    }
    const forIt = own ? undefined : this.libraryOf(from)?.[1].imports?.[name];
    if (forIt) return forIt;
    const standIn = this.options.standIn(name);
    if (standIn) return standIn;
    const how = own || modules.has(from) ? 'import' : 'require';
    const file = !own && name.startsWith('#') ? once(`${how} ${name} ${from}`, () => ownFile(name, from, how)) : this.find(name, own ? this.options.roots : [...above(from), ...this.options.roots], how);
    if (!file) throw new RenderError('load', `${name} is imported by ${own ? from : 'a package'} and is not installed`, own ? from : null);
    return this.run(file).exports;
  }

  /** The emitted file and line an error came from (`components/card.tsx:12`), read back through the source map. */
  locate(error: unknown): string | null {
    return this.linesIn(stackOfThrown(error))[0] ?? null;
  }

  /** Every place of the emitted files a stack names, innermost first. */
  linesIn(stack: string): string[] {
    return [...stack.matchAll(/phone:\/([^\s()]+?):(\d+):(\d+)/g)].flatMap(([, id, line, column]) => {
      const known = this.maps.get(id ?? '');
      const at = known ? writtenLine(known.map, Number(line) - 1, Number(column) - 1) : null;
      return known && at !== null ? [`${known.path}:${at + 1}`] : [];
    });
  }
}

/**
 * The 0-based line of the source a place in the generated code comes from. Code a Babel plugin adds has no source of its
 * own (a worklet starts by taking its names out of its closure), so the code before it on the line answers.
 */
function writtenLine(map: SourceMap, line: number, column: number): number | null {
  for (let at = column; at >= 0; ) {
    const found = map.findEntry(line, at);
    if (!('generatedColumn' in found) || found.generatedLine !== line) return null;
    if (typeof found.originalLine === 'number') return found.originalLine;
    at = found.generatedColumn - 1;
  }
  return null;
}

/** The code of a module inside a function, on one line with its first, so a stack counts the code's own lines. */
const wrapped = (code: string, filename: string): vm.Script => new vm.Script(`(function (exports, require, module) { ${code}\n})`, { filename });

/** TypeScript, JSX and ES modules as the JavaScript a realm runs. */
function translated(code: string, id: string, map: boolean): { code: string; map: string } {
  const typed = /\.([jt]sx?)$/.exec(id)?.[1] ?? 'js';
  try {
    // esbuild reads a default import of an .mjs file as Node does, where Metro reads __esModule; `import()` is a promise of `require`, as Metro makes it
    return transformSync(code, { loader: (typed === 'js' ? 'jsx' : typed) as Loader, format: 'cjs', jsx: 'automatic', target: 'esnext', supported: { 'dynamic-import': false }, sourcemap: map ? 'external' : false, sourcefile: id.replace(/\.mjs$/, '.js') });
  } catch (error) {
    const [first] = (error as TransformFailure).errors ?? [];
    throw new RenderError('load', first?.text ?? messageOfThrown(error), first?.location ? `${id}:${first.location.line}` : id);
  }
}

/** A class of the network a test must not reach. */
const refusing = (name: string): unknown =>
  class {
    constructor() {
      throw new RenderError('stand-in', `The render check has no ${name}: give the component its data as props.`);
    }
  };

/** What a test gives for a request, as `fetch` gives it: a body, or `{ status, body }`; a Response as it is. */
function answered(given: unknown): unknown {
  if (given instanceof Response) return given;
  const { status = 200, body = given } = (typeof given === 'object' && given !== null && 'status' in given ? given : {}) as { status?: number; body?: unknown };
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

/** structuredClone for the realm: Node's own would give objects of another realm, which are no `instanceof Date` there. */
const CLONE = `(value) => {
  const seen = new Map();
  const copy = (v) => {
    if (typeof v === 'function' || typeof v === 'symbol') throw new TypeError(String(v) + ' could not be cloned.');
    if (typeof v !== 'object' || v === null) return v;
    if (seen.has(v)) return seen.get(v);
    if (v instanceof Date) return new Date(v.getTime());
    if (v instanceof RegExp) return new RegExp(v.source, v.flags);
    if (v instanceof ArrayBuffer) return v.slice(0);
    if (ArrayBuffer.isView(v)) return new v.constructor(v);
    const made = Array.isArray(v) ? new Array(v.length) : v instanceof Map ? new Map() : v instanceof Set ? new Set() : v instanceof Error ? new Error(v.message) : {};
    seen.set(v, made);
    if (v instanceof Map) for (const [k, x] of v) made.set(copy(k), copy(x));
    else if (v instanceof Set) for (const x of v) made.add(copy(x));
    else for (const k of Object.keys(v)) made[k] = copy(v[k]);
    return made;
  };
  return copy(value);
}`;

class Rect {
  constructor(readonly x = 0, readonly y = 0, readonly width = 0, readonly height = 0) {}
  get left(): number { return this.x; }
  get top(): number { return this.y; }
  get right(): number { return this.x + this.width; }
  get bottom(): number { return this.y + this.height; }
}

/** What a console call prints: `%s` and its kin filled in, the rest after a space. */
function written(parts: unknown[]): string {
  const [first, ...rest] = parts;
  const show = (v: unknown): string => {
    if (typeof v === 'string') return v;
    if (typeof v === 'object' && v !== null && 'message' in v) return messageOfThrown(v);
    try {
      return JSON.stringify(v) ?? String(v);
    } catch {
      return String(v);
    }
  };
  if (typeof first !== 'string') return parts.map(show).join(' ');
  const text = first.replace(/%[sdifoOc]/g, (slot) => (slot === '%c' ? (rest.shift(), '') : rest.length ? show(rest.shift()) : slot));
  return [text, ...rest.map(show)].join(' ');
}
