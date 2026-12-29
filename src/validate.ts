import { posix } from 'node:path';
import { compileScript, compileStyle, compileTemplate, invalidateTypeCache } from '@vue/compiler-sfc';
import { compile as compileSvelte, compileModule as compileSvelteModule } from 'svelte/compiler';
import { parse as babelParse } from '@babel/parser';
import type { Diagnostic, EmittedFile, Target, WebTarget } from './types.js';
import { BoundedCache, contentKey, textBytes } from './utils/bounded-cache.js';
import { errorMessage } from './utils/errors.js';
import { currentCompile } from './utils/freshness.js';
import { parseSfc } from './utils/vue-sfc.js';
import { transformTsForSvelte } from './targets/svelte/strip.js';
import { componentStyle } from './targets/shared/markup.js';
import { compileAngular } from './targets/angular/ngc.js';
import { checkNative } from './native-check/index.js';
import { isSheet } from './analyzer/sheets.js';

const VIRTUAL_ROOT = '/morph-out/';

function fail(file: EmittedFile, target: Target, message: string): Diagnostic {
  return { code: 'validation-failed', severity: 'error', message: `${file.path}: ${message}`, file: file.path, target };
}

/** Checks one emitted Vue SFC with the real @vue/compiler-sfc (script, types through the other emitted files, template). */
function validateVue(file: EmittedFile, all: Map<string, string>): string | null {
  const { descriptor, errors } = parseSfc(file.contents, { filename: VIRTUAL_ROOT + file.path });
  if (errors.length) return errors.map((e) => errorMessage(e)).join('; ');
  const fs = {
    fileExists: (f: string) => all.has(normalize(f)),
    readFile: (f: string) => all.get(normalize(f)),
  };
  const id = 'v' + Math.abs(hash(file.path)).toString(16);
  // a component that needs no script is a file with only a <template>: compileScript refuses a file without a script
  if (descriptor.script || descriptor.scriptSetup) {
    try {
      const script = compileScript(descriptor, { id, inlineTemplate: true, fs });
      if (!script.content) return 'empty script output';
    } catch (error) {
      return errorMessage(error);
    }
  } else if (!descriptor.template) {
    return 'the file has neither a script nor a template';
  }
  if (descriptor.template) {
    const result = compileTemplate({ source: descriptor.template.content, filename: file.path, id, compilerOptions: { isTS: true } });
    if (result.errors.length) return result.errors.map((e) => (typeof e === 'string' ? e : e.message)).join('; ');
  }
  for (const style of descriptor.styles) {
    const result = compileStyle({ source: style.content, filename: file.path, id: `data-v-${id}`, scoped: !!style.scoped });
    if (result.errors.length) return result.errors.map((e) => errorMessage(e)).join('; ');
  }
  return null;
}

function normalize(f: string): string {
  const p = f.replace(/\\/g, '/');
  const i = p.indexOf(VIRTUAL_ROOT);
  return i >= 0 ? p.slice(i + VIRTUAL_ROOT.length) : posix.normalize(p).replace(/^\.?\//, '');
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

/** Checks one Svelte component (runes mode) or rune module with the real svelte/compiler. */
function validateSvelte(file: EmittedFile): string | null {
  try {
    if (file.path.endsWith('.svelte')) {
      compileSvelte(file.contents, { filename: file.path, runes: true, generate: 'client' });
    } else if (file.path.endsWith('.svelte.ts')) {
      compileSvelteModule(transformTsForSvelte(file.contents, file.path), { filename: file.path.replace(/\.ts$/, '.js'), generate: 'client' });
    } else return parseTs(file);
    return null;
  } catch (error) {
    return errorMessage(error);
  }
}

function parseTs(file: EmittedFile): string | null {
  try {
    babelParse(file.contents, { sourceType: 'module', plugins: file.path.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'] });
    return null;
  } catch (error) {
    return errorMessage(error);
  }
}

/** What stands in the way of reading written React files as TypeScript with JSX, one finding for each file that has any. */
export function validateReact(files: readonly EmittedFile[]): Diagnostic[] {
  return files.flatMap((f): Diagnostic[] => {
    const problem = /\.tsx?$/.test(f.path) ? parseTs(f) : null;
    return problem === null ? [] : [{ code: 'validation-failed', severity: 'error', message: `${f.path}: ${problem.split('\n')[0]}`, file: f.path }];
  });
}

/**
 * The errors of one React Native file read on its own (src/native-check), as messages; empty when a phone would run it.
 * The files it imports are not at hand, so nothing is said about those: a conversion checks all its files together.
 */
export function checkReactNative(code: string, path: string): string[] {
  const { findings } = checkNative([{ path, contents: code, kind: 'component' }], { types: false });
  return findings.filter((f) => f.severity === 'error' && f.code !== 'rn-missing-file').map((f) => f.message);
}

/** What the Angular compiler said of a set of files. */
const angularProblems = new BoundedCache<{ path: string; message: string }[]>(4 * 2 ** 20, (problems) => problems.reduce((sum, p) => sum + textBytes(p.path) + textBytes(p.message), 0));

/**
 * Checks Angular output with the real Angular compiler: strict TypeScript and strict template type-checking over all
 * emitted files together. One diagnostic per failing file. With `projectRoot` (the React project the output came from),
 * the output's package imports resolve from that project, as they will once the files are copied into it; JSON data
 * the output imports is compiled with it.
 */
export async function validateAngular(files: EmittedFile[], projectRoot?: string): Promise<Diagnostic[]> {
  const code = files.filter((f) => f.path.endsWith('.ts') || isSheet(f.path) || f.path.endsWith('.json'));
  if (!code.some((f) => f.path.endsWith('.ts'))) return [];
  // checked against a project's packages, the answer holds for this conversion: they may be upgraded before the next
  const against = projectRoot === undefined ? [] : [projectRoot, String(currentCompile())];
  const key = contentKey(...code.flatMap((f) => [f.path, f.contents]), ...against);
  let problems = angularProblems.get(key)?.value;
  if (!problems) {
    try {
      problems = (await compileAngular(code, false, projectRoot)).problems;
      angularProblems.set(key, problems);
    } catch (error) {
      // no answer from the compiler (it is not installed, say): asked again the next time
      problems = [{ path: '(project)', message: errorMessage(error) }];
    }
  }
  const byFile = new Map<string, string>();
  for (const p of problems) if (!byFile.has(p.path)) byFile.set(p.path, p.message);
  return [...byFile].map(([path, message]) => ({ code: 'validation-failed', severity: 'error' as const, message: `${path}: ${message}`, file: path, target: 'angular' as const }));
}

/** Whether the target's compiler takes a stylesheet as a component's own `<style>` (else it stays a file). */
export function styleInlinable(target: WebTarget, code: string): boolean {
  try {
    if (target === 'vue') return compileStyle({ source: code, filename: 'style.css', id: 'data-v-morph', scoped: false }).errors.length === 0;
    compileSvelte(componentStyle('svelte', [{ file: 'style.css', code }]), { filename: 'Style.svelte', runes: true, generate: 'client' });
    return true;
  } catch {
    return false;
  }
}

/** What a target's compiler said of a file: the first line of its message, null when it took the file. */
const fileProblems = new BoundedCache<string | null>(4 * 2 ** 20, (problem) => textBytes(problem ?? ''));

/** Runs the target's real compiler or parser over every emitted file; returns one diagnostic per failing file. */
export function validateFiles(files: EmittedFile[], target: Target): Diagnostic[] {
  const all = new Map(files.map((f) => [f.path, f.contents]));
  const out: Diagnostic[] = [];
  // the same shared module is checked again for every entry: a .vue file's result also depends on the files it imports
  // types from, so components are keyed with the whole set, modules by their own text
  let set: string | null = null;
  const wholeSet = (): string => (set ??= contentKey(...files.flatMap((f) => [f.path, f.contents])));
  for (const file of files) {
    if (file.kind === 'style' || file.kind === 'report') continue;
    const key = contentKey(target, file.path, file.contents, ...(target === 'vue' && file.path.endsWith('.vue') ? [wholeSet()] : []));
    const known = fileProblems.get(key);
    if (known) {
      if (known.value) out.push(fail(file, target, known.value));
      continue;
    }
    let problem: string | null = null;
    if (target === 'vue') problem = file.path.endsWith('.vue') ? validateVue(file, all) : parseTs(file);
    else if (target === 'svelte') problem = validateSvelte(file);
    else {
      const problems = checkReactNative(file.contents, file.path);
      problem = problems.length ? problems.join('; ') : null;
    }
    const first = problem ? (problem.split('\n')[0] ?? problem) : null;
    fileProblems.set(key, first);
    if (first) out.push(fail(file, target, first));
  }
  // Vue's compiler keeps the types it read from a file by the file's name, and every conversion has files of the same names
  if (target === 'vue') for (const file of files) invalidateTypeCache(VIRTUAL_ROOT + file.path);
  return out;
}
