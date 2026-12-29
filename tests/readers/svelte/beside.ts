import { readFileSync } from 'node:fs';
import { transformSync, type Plugin } from 'esbuild';
import { compile, compileModule } from 'svelte/compiler';
import type { FormUnit } from '../../../src/form/types.js';
import { readSvelte } from '../../../src/readers/svelte/index.js';
import { comparable, load, playUnits, told, type Files, type Own, type Sample } from '../bundled.js';
import { clock } from '../page.js';
import { play, type Run } from '../side-by-side.js';

/**
 * A Svelte component run as Svelte runs it, and the form read from it run on React, with the same things done to both.
 * Svelte's own compiler and runtime say what the file means here; the form says what the reader took it to mean.
 */
const COUNTERPART: Record<string, string> = { '@lucide/svelte': 'lucide-react', 'lucide-svelte': 'lucide-react' };

/** The unit of every file. */
export function unitsOf(files: Files): Map<string, FormUnit> {
  const all = new Map(Object.entries(files));
  const units = new Map<string, FormUnit>();
  for (const [file, code] of all) if (/\.(svelte|ts|js)$/.test(file)) units.set(file, readSvelte({ file, code, files: all }));
  return units;
}

const quiet = { generate: 'client', dev: false, css: 'external', warningFilter: () => false } as const;

/**
 * Svelte asks a select for `:checked`, which the test page answers for boxes and not for options; here it is asked for the
 * options themselves.
 */
function onThisPage(path: string, code: string): string {
  if (!/bindings[\\/]select\.js$/.test(path)) return code;
  const out = code.replaceAll(/select\.(querySelector(?:All)?)\(query\)/g, (_, how: string) => `[...select.options].${how === 'querySelector' ? 'find' : 'filter'}((o) => (is_reset ? o.defaultSelected : o.selected))`);
  if (out === code) throw new Error('Svelte binds a select in another way now; see what it asks the page');
  return out;
}

/** Every icon of a package is built each time one is used, which is a second or more: once is enough. */
const built = new Map<string, string>();
const fromPackage = (path: string): string => built.get(path) ?? (built.set(path, bySvelte(path, readFileSync(path, 'utf8'))), built.get(path)!);

function bySvelte(path: string, code: string): string {
  if (path.endsWith('.svelte')) return compile(code, { ...quiet, filename: path }).js.code;
  const script = transformSync(code, { loader: 'ts', tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } } }).code;
  return /\.svelte\.[jt]s$/.test(path) ? compileModule(script, { generate: 'client', dev: false, filename: path }).js.code : script;
}

/** Packages that hold components have them as `.svelte` files. */
const components: Plugin = {
  name: 'components of packages',
  setup(b) {
    b.onLoad({ filter: /\.svelte$/, namespace: 'file' }, (a) => ({ contents: fromPackage(a.path), loader: 'js' }));
    b.onLoad({ filter: /bindings[\\/]select\.js$/, namespace: 'file' }, (a) => ({ contents: onThisPage(a.path, readFileSync(a.path, 'utf8')), loader: 'js' }));
    b.onLoad({ filter: /\.svelte\.js$/, namespace: 'file' }, (a) => ({ contents: fromPackage(a.path), loader: 'js' }));
  },
};

/**
 * Svelte plays its transitions with the browser's animations, which the test page has none of (page.ts says why). These keep
 * the time and end when it is up, and stand where Motion does not look for them.
 */
function withAnimations(): void {
  if ('animate' in HTMLElement.prototype) return;
  class Playing {
    onfinish: (() => void) | null = null;
    playState = 'running';
    private readonly from = clock.now;
    private readonly end: number;
    constructor(private readonly duration: number) {
      this.end = clock.set(() => {
        this.playState = 'finished';
        this.onfinish?.();
      }, duration);
    }
    get currentTime(): number {
      return Math.min(clock.now - this.from, this.duration);
    }
    cancel(): void {
      clock.clear(this.end);
      this.playState = 'idle';
    }
  }
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: (_: unknown, { duration = 0 }: { duration?: number }) => new Playing(duration) });
}

/** Gives the component its text between its tags, as another component would. */
const HOST = '$Host.svelte';
const host = (main: string): string => `<script>
import Main from './${main}';
let { given, text } = $props();
</script>
{#if text === undefined}<Main {...given} />{:else}<Main {...given}>{text}</Main>{/if}`;

/** Runs the file as Svelte does. */
export async function playSvelte({ files, main, props = {}, ownNames = {}, actions, settle, isDrawnFirst }: Sample): Promise<Run> {
  const all: Files = { ...files, [HOST]: host(main), '$entry.ts': `export { default } from './${HOST}'; export { mount, unmount, flushSync } from 'svelte';` };
  const loaded = await load(all, '$entry.ts', {
    code: (path) => ({ contents: bySvelte(path, all[path]!), loader: 'ts' }),
    elsewhere: (path) => path,
    end: '.svelte',
    options: { conditions: ['svelte', 'browser'] },
    inside: { packages: /^(?:svelte|@lucide\/svelte|esm-env)(?:\/|$)/, plugins: [components] },
  });
  const { default: component, mount, unmount, flushSync } = loaded as { default: unknown; mount(c: unknown, o: object): object; unmount(c: object): unknown; flushSync(): void };
  withAnimations();
  const { useLayoutEffect } = await import('react');
  const failed: unknown[] = [];
  // Svelte's component stands in the same place as React's root, so the two pages have the same shape
  const Host = (given: Record<string, unknown>): null => {
    useLayoutEffect(() => {
      const own: Record<string, unknown> = {};
      const events: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(given)) {
        const its = ownNames[name] ?? (name === 'className' ? 'class' : name);
        if (its.startsWith('on:')) events[its.slice(3)] = told(value);
        else if (name !== 'children') own[its] = told(value);
      }
      if (Object.keys(events).length) own.$$events = events;
      let made: object | null = null;
      try {
        made = mount(component, { target: document.querySelector('main')!, props: { given: own, text: given.children } });
        flushSync();
      } catch (e) {
        failed.push(e);
      }
      return () => void (made && unmount(made));
    }, []);
    return null;
  };
  const run = await play(Host, props, actions, settle, undefined, isDrawnFirst);
  if (failed.length) throw new Error(`${main} does not run in Svelte: ${String((failed[0] as Error).message)}`);
  return run;
}

/** Runs what was read, on React. */
export const playForm = (sample: Sample, units = unitsOf(sample.files)): Promise<Run> => playUnits(sample, units, { elsewhere: (path) => COUNTERPART[path] ?? path, end: '.svelte' });

/**
 * Svelte numbers its ids (`c1`), and its scoped styles and the icons made for it have a class of their own. Morph's layout action keeps its name on
 * the element, and Framer Motion writes down that an element which has come to rest is at rest.
 */
const OWN: Own = { ids: /\bc\d+\b/, classes: /\s*\b(?:lucide-icon|svelte-[a-z0-9]+)\b/g, left: { attributes: /^data-layout-id$/, styles: /^(?:opacity: 1|transform: none)$/ } };
export const plainly = (run: Run): Run => comparable(run, OWN);
