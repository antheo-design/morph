import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileScript, compileTemplate, parse, registerTS } from '@vue/compiler-sfc';
import ts from 'typescript';
import type { FormUnit } from '../../../src/form/types.js';
import { readVue } from '../../../src/readers/vue/index.js';
import { comparable, load, playUnits, RUNTIME, told, type Files, type Own, type Sample } from '../bundled.js';
import { PACKAGE, play, type Run } from '../side-by-side.js';

/**
 * A Vue component run as Vue runs it, and the form read from it run on React, with the same things done to both. Vue's own
 * compiler and runtime say what the file means here; the form says what the reader took it to mean.
 */

/** What React's side of the page uses where Vue's side uses a package made for Vue. */
const COUNTERPART: Record<string, string> = { '@lucide/vue': 'lucide-react', 'lucide-vue-next': 'lucide-react', 'motion-v': 'framer-motion', 'reka-ui': pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'reka-parts.js')).href, vue: RUNTIME };

// props whose type is in a package: Vue looks the type up in the files of the package, as it does in a project
registerTS(() => ts);
const ON_DISK = { fileExists: existsSync, readFile: (file: string): string | undefined => (existsSync(file) ? readFileSync(file, 'utf8') : undefined) };

/** A single file component as the module Vue's own tools make of it. */
function byVue(path: string, code: string): string {
  if (!path.endsWith('.vue')) return code;
  const filename = join(PACKAGE, 'sample', path).replace(/\\/g, '/');
  const whole = /<script/.test(code) ? code : `${code}\n<script setup>void 0</script>`;
  const { descriptor, errors } = parse(whole, { filename });
  if (errors.length) throw new Error(`${path}: ${errors[0]!.message}`);
  if (descriptor.scriptSetup) return compileScript(descriptor, { id: path, inlineTemplate: true, fs: ON_DISK }).content;
  // a component written with options has its template beside it
  const { content, bindings } = compileScript(descriptor, { id: path, genDefaultAs: '$component', fs: ON_DISK });
  if (!descriptor.template) return `${content}\nexport default $component;`;
  const made = compileTemplate({ source: descriptor.template.content, filename, id: path, compilerOptions: { ...(bindings ? { bindingMetadata: bindings } : {}), expressionPlugins: ['typescript'] } });
  if (made.errors.length) throw new Error(`${path}: ${String(made.errors[0])}`);
  return `${content}\n${made.code}\n$component.render = render;\nexport default $component;`;
}

/** The unit of every file, with nothing unread. */
export function unitsOf(files: Files): Map<string, FormUnit> {
  const all = new Map(Object.entries(files));
  const units = new Map<string, FormUnit>();
  for (const [file, code] of all) if (/\.(vue|ts|js)$/.test(file)) units.set(file, readVue({ file, code, files: all }));
  return units;
}

/** Runs the file as Vue does. */
export async function playVue({ files, main, props = {}, ownNames = {}, actions, settle, isDrawnFirst }: Sample): Promise<Run> {
  const component = (await load(files, main, { code: (path) => ({ contents: byVue(path, files[path]!), loader: 'ts' }), elsewhere: (path) => path, end: '.vue' })).default;
  const { createApp, h } = await import('vue');
  const { useLayoutEffect } = await import('react');
  const failed: Error[] = [];
  // Vue's app stands in the same place as React's root, so the two pages have the same shape
  const Host = (given: Record<string, unknown>): null => {
    useLayoutEffect(() => {
      const own: Record<string, unknown> = {};
      const slots: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(given)) {
        if (name === 'children') slots.default = () => value;
        else own[ownNames[name] ?? (name === 'className' ? 'class' : name)] = told(value);
      }
      const app = createApp({ render: () => h(component as never, own, slots as never) });
      app.config.warnHandler = () => {};
      app.config.errorHandler = (e) => void failed.push(e as Error);
      app.mount(document.querySelector('main')!);
      return () => app.unmount();
    }, []);
    return null;
  };
  const run = await play(Host, props, actions, settle, undefined, isDrawnFirst);
  if (failed.length) throw new Error(`${main} does not run in Vue: ${failed[0]!.message}`);
  return run;
}

/** Runs what was read, on React. */
export const playForm = (sample: Sample, units = unitsOf(sample.files)): Promise<Run> => playUnits(sample, units, { elsewhere: (path) => COUNTERPART[path] ?? path, end: '.vue' });

/** Vue numbers its ids (`v-0`), and its <Transition> puts names on while it plays, which is a matter of the style sheet. */
const OWN: Own = { ids: /\bv-\d+(?:-\d+)*\b/, classes: /\s*\b[\w-]+-(?:enter|leave|move|appear)(?:-(?:from|active|to))?\b/g };
export const plainly = (run: Run): Run => comparable(run, OWN);
