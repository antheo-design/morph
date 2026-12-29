import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, type BuildOptions, type Plugin } from 'esbuild';
import type { FormUnit } from '../../src/form/types.js';
import { onReact } from './live-form.js';
import { openPage } from './page.js';
import { rebuild } from './rebuild.js';
import { PACKAGE, play, type Run, type Step } from './side-by-side.js';

/** Several files of one component, built and loaded: as their framework runs them, and as React runs the form of each. */
export type Files = Record<string, string>;

export interface Sample {
  files: Files;
  /** the file whose component is run */
  main: string;
  /** what the component is given, by the names the form gives its props; functions are written down when called */
  props?: Record<string, unknown>;
  /** the names the framework has for some of them (`onOpenChange` is `onUpdate:open` in Vue) */
  ownNames?: Record<string, string>;
  actions?: number | readonly Step[];
  isDrawnFirst?: boolean;
  /** how long to wait after each action (side-by-side.ts) */
  settle?: number;
}

const OUT = join(PACKAGE, `.test-build-beside-${process.pid}`);
process.on('exit', () => rmSync(OUT, { recursive: true, force: true }));
export const RUNTIME = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'live-runtime.js')).href;
let count = 0;

export interface Side {
  code(path: string): { contents: string; loader: 'ts' | 'tsx' };
  /** what an import that is no file of the sample is, when it is not the package it names */
  elsewhere(path: string): string;
  /** how the component files end */
  end: string;
  options?: BuildOptions;
  /** packages that are built in, so that their files go through these plugins too */
  inside?: { packages: RegExp; plugins: Plugin[] };
}

function find(files: Files, from: string, path: string, end: string): string {
  const base = path.replace(/^(?:@|\$lib)\//, '') === path ? posix.join(posix.dirname(from), path) : path.replace(/^(?:@|\$lib)\//, '');
  // a TypeScript file may be named by the JavaScript it becomes
  const hit = [...['', '.ts', '.js', end, '/index.ts'].map((e) => base + e), base.replace(/\.js$/, '.ts')].find((p) => p in files);
  if (!hit) throw new Error(`${from} imports ${path}, which is not among its files`);
  return hit;
}

const FILES = 'file of the sample';

function filesOf(files: Files, { code, elsewhere, end, inside }: Side): Plugin {
  return {
    name: 'files',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (a.kind === 'entry-point') return { path: a.path, namespace: FILES };
        if (a.path === '$live') return { path: RUNTIME, external: true };
        if (a.namespace === FILES && /^(?:\.|@\/|\$lib\/)/.test(a.path)) return { path: find(files, a.importer, a.path, end), namespace: FILES };
        if (inside && (a.namespace !== FILES || inside.packages.test(a.path))) return undefined;
        return { path: elsewhere(a.path), external: true };
      });
      b.onLoad({ filter: /.*/, namespace: FILES }, (a) => (a.path.endsWith('.css') ? { contents: '', loader: 'empty' as never } : { ...code(a.path), resolveDir: PACKAGE }));
    },
  };
}

/** A browser ignores `click()` on an element whose click is still going on (HTML, "click in progress flag"); happy-dom does not. */
function clickOnce(): void {
  const all = HTMLElement.prototype as HTMLElement & { once?: true };
  if (all.once) return;
  all.once = true;
  const { click } = all;
  const going = new WeakSet<HTMLElement>();
  all.click = function (this: HTMLElement): void {
    if (going.has(this)) return;
    going.add(this);
    try {
      click.call(this);
    } finally {
      going.delete(this);
    }
  };
}

export async function load(files: Files, main: string, side: Side): Promise<Record<string, unknown>> {
  await openPage();
  clickOnce();
  mkdirSync(OUT, { recursive: true });
  const outfile = join(OUT, `m${count++}.mjs`);
  await build({ entryPoints: [main], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent', ...side.options, plugins: [filesOf(files, side), ...(side.inside?.plugins ?? [])] });
  if (!existsSync(outfile)) throw new Error('nothing was built');
  return (await import(pathToFileURL(outfile).href)) as Record<string, unknown>;
}

/** What a call was told of an event is its type; one is the browser's own on the framework's side, and may be React's on the other. */
export const told = (value: unknown): unknown => (typeof value === 'function' ? (...values: unknown[]) => (value as (...x: unknown[]) => unknown)(...values.map((v) => (v instanceof Event ? { nativeEvent: v, type: v.type } : v))) : value);

/** Runs what was read, on React. */
export const playUnits = (sample: Sample, units: ReadonlyMap<string, FormUnit>, side: Pick<Side, 'elsewhere' | 'end'>): Promise<Run> => onReactsPage(sample, (path) => rebuild(onReact(units.get(path)!)), side);

/** Runs React files as they are. */
export const playReact = (sample: Sample): Promise<Run> => onReactsPage(sample, (path) => sample.files[path]!, { elsewhere: (path) => path, end: '.tsx', options: { jsx: 'automatic' } });

async function onReactsPage({ files, main, props = {}, actions, settle, isDrawnFirst }: Sample, code: (path: string) => string, side: Omit<Side, 'code'>): Promise<Run> {
  const module = await load(files, main, { ...side, code: (path) => ({ contents: code(path), loader: 'tsx' }) });
  const { createElement } = await import('react');
  const Host = (given: Record<string, unknown>): unknown => createElement(module.default as never, Object.fromEntries(Object.entries(given).map(([name, value]) => [name, told(value)])));
  return play(Host, props, actions, settle, undefined, isDrawnFirst);
}

/** What only one framework has on its page: ids it makes, and names it puts in a class. */
export interface Own {
  ids: RegExp;
  classes: RegExp;
  /** attributes and styles its animations leave on an element, that change nothing about how it looks */
  left?: { attributes: RegExp; styles: RegExp };
}
const sorted = (style: string, left?: RegExp): string => style.split(/;(?![^(]*\))/).map((x) => x.trim()).filter((x) => x && !left?.test(x)).sort().join('; ');

/** A class named twice is one class: Svelte names it again for a directive that is on. */
const once = (classes: string): string => [...new Set(classes.split(/\s+/).filter(Boolean))].join(' ');

/**
 * A page without what two frameworks write differently and nobody sees: the comments that mark a place, the order of
 * attributes and of declarations in a style, generated ids, an empty class, and a field's first value as markup (the run
 * compares what the field holds).
 */
function plain(page: string, own: Own): string {
  const ids = new Map<string, string>();
  const id = (found: string): string => {
    if (!ids.has(found)) ids.set(found, `id${ids.size}`);
    return ids.get(found)!;
  };
  return page
    .replace(/<!--.*?-->/gs, '')
    .replace(/(<textarea[^>]*>)[^<]*/g, '$1')
    .replace(/<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>/g, (_, tag: string, attrs: string, end: string) => {
      const field = /^(input|textarea|select|option)$/i.test(tag);
      const all = [...attrs.matchAll(/\s+([^\s=>/]+)(?:="([^"]*)")?/g)].map(([, name, value = '']) => [name!, (name === 'class' ? once(value.replace(own.classes, '')) : name === 'style' ? sorted(value, own.left?.styles) : value).trim()] as const);
      const kept = all.filter(([name, value]) => {
        if (field && /^(value|checked|selected)$/.test(name)) return false;
        if ((name === 'style' || name === 'class') && value === '') return false;
        // Framer Motion says of a button that it can be reached, which it can anyway; Motion for Vue names its layout
        if (name === 'tabindex' && value === '0' && /^(button|a|input)$/i.test(tag)) return false;
        return name !== 'data-layout' && !own.left?.attributes.test(name) && !name.startsWith('data-v-');
      });
      return `<${tag}${kept.map(([name, value]) => ` ${name}="${value}"`).sort().join('')}${end}>`;
    })
    .replace(new RegExp(`_#id\\d+_|${own.ids.source}`, 'g'), id);
}

export const comparable = (run: Run, own: Own): Run => ({ log: run.log.map((l) => ({ ...l, page: plain(l.page, own) })) });
