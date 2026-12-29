import ts from 'typescript';
import { constructorParametersDownlevelTransform } from '@angular/compiler-cli/private/tooling';
import type { FormComponent, FormUnit } from '../../../src/form/types.js';
import { comparable, load, playUnits, told, type Files, type Own, type Sample } from '../bundled.js';
import { openPage } from '../page.js';
import { play, type Run } from '../side-by-side.js';
import { unitsOf } from './samples.js';

/**
 * An Angular component run as Angular runs it, and the form read from it run on React, with the same things done to both.
 * Angular's own compiler (the one it has for running in a browser) and its runtime say what the file means here; the form
 * says what the reader took it to mean.
 */
const FILES = '/sample/';

/** The files as Angular's own command line makes them for running without a build: signal inputs get their decorators here. */
function byAngular(files: Files): Files {
  const inlined = Object.fromEntries(Object.entries(files).filter(([f]) => f.endsWith('.ts')).map(([f, code]) => [f, code.replace(/templateUrl: '\.\/([^']+)'/, (_, at: string) => `template: ${JSON.stringify(files[at])}`)]));
  const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, experimentalDecorators: true, useDefineForClassFields: false, noLib: true, noResolve: true, importsNotUsedAsValues: undefined };
  const out: Files = {};
  const host: ts.CompilerHost = {
    ...ts.createCompilerHost(options),
    getSourceFile: (name, version) => (name.slice(FILES.length) in inlined ? ts.createSourceFile(name, inlined[name.slice(FILES.length)]!, version, true) : undefined),
    fileExists: (name) => name.slice(FILES.length) in inlined,
    readFile: (name) => inlined[name.slice(FILES.length)],
    writeFile: (name, text) => void (out[name.slice(FILES.length).replace(/\.js$/, '.ts')] = text),
    getCurrentDirectory: () => FILES,
  };
  const program = ts.createProgram(Object.keys(inlined).map((f) => FILES + f), options, host);
  program.emit(undefined, undefined, undefined, false, { before: [constructorParametersDownlevelTransform(program as never) as never] });
  return out;
}

const mainOf = (unit: FormUnit): FormComponent => unit.components.findLast((c) => c.exported) ?? unit.components.at(-1)!;

/** What Angular calls a prop of the form: an output has no `on` before its name. */
function given(component: FormComponent, file: string, props: Record<string, unknown>): { inputs: [string, unknown][]; outputs: [string, unknown][]; text: unknown } {
  const { children: text, ...rest } = props;
  // its own class: another one in the file may have an output of that name
  const code = file.slice(Math.max(0, file.search(new RegExp(`\\bclass ${component.name}\\b`)))).split(/\n\}/)[0]!;
  const [inputs, outputs]: [string, unknown][][] = [[], []];
  for (const [name, plain] of Object.entries(rest)) {
    const value = told(plain);
    const event = /^on[A-Z]/.test(name) ? name[2]!.toLowerCase() + name.slice(3) : name;
    const output = [event, name].find((n) => new RegExp(`\\b${n} = output\\b(?!<[^(]*>\\(\\{\\s*alias)|= output<[^(]*>\\(\\{\\s*alias: '${n}'`).test(code) || (n.endsWith('Change') && new RegExp(`\\b${n.slice(0, -6)} = model\\b`).test(code)));
    // Angular hands a listener `undefined` when nothing was emitted with it
    if (output) outputs!.push([output, (v: unknown) => (v === undefined ? (value as () => void)() : (value as (x: unknown) => void)(v))]);
    else if (component.props.some((p) => p.name === name) || new RegExp(`\\b${name} = input\\b`).test(code)) inputs!.push([name, value]);
    else throw new Error(`nothing in ${component.name} takes \`${name}\``);
  }
  return { inputs: inputs!, outputs: outputs!, text };
}

interface Angular {
  default: unknown;
  createApplication(options: object): Promise<{ injector: unknown; attachView(view: unknown): void; detachView(view: unknown): void; tick(): void; destroy(): void }>;
  createComponent(component: unknown, options: object): { location: { nativeElement: Element }; hostView: unknown; destroy(): void };
  inputBinding(name: string, value: () => unknown): unknown;
  outputBinding(name: string, heard: (value: unknown) => void): unknown;
  reflectComponentType(component: unknown): { ngContentSelectors: readonly string[] };
  ErrorHandler: unknown;
}

/** Runs the file as Angular does. */
export async function playAngular(sample: Sample, units: ReadonlyMap<string, FormUnit> = unitsOf(sample.files)): Promise<Run> {
  const { files, main, props = {}, actions, settle, isDrawnFirst } = sample;
  await openPage();
  const component = mainOf(units.get(main)!);
  const made = byAngular(files);
  const entry = `import '@angular/compiler';\nexport { ${component.name} as default } from './${main.replace(/\.ts$/, '')}';\nexport { createApplication } from '@angular/platform-browser';\nexport { createComponent, inputBinding, outputBinding, reflectComponentType, ErrorHandler } from '@angular/core';\n`;
  const loaded = await load({ ...made, '$entry.ts': entry }, '$entry.ts', { code: (path) => ({ contents: path === '$entry.ts' ? entry : made[path]!, loader: 'ts' }), elsewhere: (path) => path, end: '.ts' });
  const { default: type, createApplication, createComponent, inputBinding, outputBinding, reflectComponentType, ErrorHandler } = loaded as unknown as Angular;
  const failed: unknown[] = [];
  const app = await createApplication({ providers: [{ provide: ErrorHandler, useValue: { handleError: (e: unknown) => void failed.push(e) } }] });
  const { useLayoutEffect } = await import('react');
  // Angular's component stands in the same place as React's root, so the two pages have the same shape
  const Host = (now: Record<string, unknown>): null => {
    useLayoutEffect(() => {
      const { inputs, outputs, text } = given(component, files[main]!, now);
      const words = reflectComponentType(type).ngContentSelectors.map(() => [document.createTextNode(String(text ?? ''))]);
      try {
        const ref = createComponent(type, {
          environmentInjector: (app as unknown as { injector: unknown }).injector,
          projectableNodes: text === undefined ? [] : words,
          bindings: [...inputs.map(([name, value]) => inputBinding(name, () => value)), ...outputs.map(([name, value]) => outputBinding(name, value as never))],
        });
        document.querySelector('main')!.append(ref.location.nativeElement);
        app.attachView(ref.hostView);
        app.tick();
        return () => {
          app.detachView(ref.hostView);
          ref.location.nativeElement.remove();
          ref.destroy();
        };
      } catch (e) {
        failed.push(e);
        return undefined;
      }
    }, []);
    return null;
  };
  const run = await play(Host, props, actions, settle, undefined, isDrawnFirst);
  app.destroy();
  if (failed.length) throw new Error(`${main} does not run in Angular: ${String((failed[0] as Error).stack ?? failed[0])}`);
  return run;
}

const COUNTERPART: Record<string, string> = { '@lucide/angular': 'lucide-react' };

/** Runs what was read, on React. */
export function playForm(sample: Sample, units: ReadonlyMap<string, FormUnit> = unitsOf(sample.files)): Promise<Run> {
  const unit = units.get(sample.main)!;
  const shown = mainOf(unit);
  // a page is asked for the file's default, which no file of Angular needs to have
  const all = new Map(units).set(sample.main, { ...unit, components: unit.components.map((c) => (c === shown ? { ...c, isDefault: true } : c)) });
  return playUnits(sample, all, { elsewhere: (path) => COUNTERPART[path] ?? path, end: '.ts' });
}

/**
 * The page without the elements Angular puts around a component: the form leaves them out, and says so. A parent makes one
 * a block (\`[style.display]="'block'"\`) where space between its children needs a box to stand on.
 */
function withoutHosts(page: string): string {
  const open: boolean[] = [];
  const left: boolean[] = [];
  const out = page.replace(/<(\/?)([a-z][\w-]*)([^>]*)>/gi, (tag, end: string, name: string, attrs: string) => {
    const isHost = /^ui-/.test(name);
    if (end) return isHost && open.pop() ? '' : tag;
    const isBoxless = isHost && /style="display: (?:contents|block);?"/.test(attrs);
    if (isHost) open.push(isBoxless);
    left.push(isBoxless);
    return isBoxless ? '' : tag;
  });
  // the element with the focus is told by its number among all of the page
  return out.replace(/(\nfocus [\w-]+ )(\d+)/, (_, what: string, n: string) => `${what}${Number(n) - left.slice(0, Number(n)).filter(Boolean).length}`);
}

/** Angular writes the names of a bound class in the order of the alphabet, which says nothing: a page looks the same for every order. */
const inOrder = (page: string): string => page.replace(/ class="([^"]*)"/g, (_, names: string) => ` class="${names.split(/\s+/).filter(Boolean).sort().join(' ')}"`);

/** A directive stands on its element with the name it is chosen by. */
const OWN: Own = { ids: /\b(?:ng|panel)-\d+\b/, classes: /\s*\b(?:lucide-icon|ng-star-inserted|ng-tns-[\w-]+)\b/g, left: { attributes: /^(?:data-layout-id|controlled|lucide\w*|ui[a-z]\w*|motion\w*|_ng(?:host|content)-.*|ng-(?:version|reflect-.*))$/i, styles: /^(?:opacity: 1|transform: none)$/ } };
export const plainly = (run: Run): Run => {
  const { log } = comparable({ log: run.log.map((l) => ({ ...l, page: withoutHosts(l.page) })) }, OWN);
  return { log: log.map((l) => ({ ...l, page: inOrder(l.page) })) };
};
