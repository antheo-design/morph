import { posix } from 'node:path';
import { parse as parseSfc, compileScript, compileStyle, compileTemplate } from '@vue/compiler-sfc';
import { compile as compileSvelte, compileModule as compileSvelteModule } from 'svelte/compiler';
import { parse as babelParse } from '@babel/parser';
import * as t from '@babel/types';
import type { Diagnostic, EmittedFile, Target, WebTarget } from './types.js';
import { errorMessage } from './utils/errors.js';
import { transformTsForSvelte } from './targets/svelte/strip.js';
import { componentStyle } from './targets/shared/markup.js';
import { compileAngular } from './targets/angular/ngc.js';

const VIRTUAL_ROOT = '/morph-out/';

/** React Native: tags that are web-only and must not survive. */
const WEB_TAGS = new Set(['div', 'span', 'button', 'p', 'a', 'img', 'input', 'section', 'ul', 'li', 'label', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'svg', 'path', 'canvas', 'form', 'textarea', 'select', 'nav', 'header', 'footer', 'main', 'article', 'aside', 'strong', 'em', 'b', 'i', 'small', 'code', 'pre']);
const TEXT_HOSTS = new Set(['View', 'Pressable', 'Animated.View', 'AnimatedPressable', 'TouchableOpacity', 'ScrollView', 'SafeAreaView']);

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

function jsxName(n: t.JSXIdentifier | t.JSXMemberExpression | t.JSXNamespacedName): string {
  if (t.isJSXIdentifier(n)) return n.name;
  if (t.isJSXNamespacedName(n)) return `${n.namespace.name}:${n.name.name}`;
  return `${jsxName(n.object)}.${n.property.name}`;
}

/**
 * Checks a React Native file: it must parse, keep no web tags (<div>, <span>, <button>...), and hold no bare text
 * (string or text node) directly inside a View or Pressable.
 */
export function checkReactNative(code: string, path: string): string[] {
  const problems: string[] = [];
  let ast: t.File;
  try {
    ast = babelParse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  } catch (error) {
    return [errorMessage(error)];
  }
  t.traverseFast(ast, (node) => {
    if (!t.isJSXElement(node)) return;
    const name = jsxName(node.openingElement.name);
    if (WEB_TAGS.has(name)) problems.push(`web tag <${name}> left in ${path}`);
    if (!TEXT_HOSTS.has(name)) return;
    for (const child of node.children) {
      if (t.isJSXText(child) && child.value.trim()) problems.push(`bare text "${child.value.trim().slice(0, 30)}" inside <${name}>`);
      if (t.isJSXExpressionContainer(child) && (t.isStringLiteral(child.expression) || t.isTemplateLiteral(child.expression) || t.isNumericLiteral(child.expression))) {
        problems.push(`bare text expression inside <${name}>`);
      }
    }
  });
  return problems;
}

const angularCache = new Map<string, { path: string; message: string }[]>();

/**
 * Checks Angular output with the real Angular compiler: strict TypeScript and strict template type-checking over all
 * emitted files together. One diagnostic per failing file. With `projectRoot` (the React project the output came from),
 * the output's package imports resolve from that project, as they will once the files are copied into it; JSON data
 * the output imports is compiled with it.
 */
export async function validateAngular(files: EmittedFile[], projectRoot?: string): Promise<Diagnostic[]> {
  const code = files.filter((f) => f.path.endsWith('.ts') || f.path.endsWith('.css') || f.path.endsWith('.json'));
  if (!code.some((f) => f.path.endsWith('.ts'))) return [];
  const key = `${projectRoot ?? ''}\u0000${code.map((f) => `${f.path}\u0000${f.contents}`).join('\u0000\u0000')}`;
  let problems = angularCache.get(key);
  if (!problems) {
    try {
      problems = (await compileAngular(code, false, projectRoot)).problems;
    } catch (error) {
      problems = [{ path: '(project)', message: errorMessage(error) }];
    }
    if (angularCache.size > 2000) angularCache.clear();
    angularCache.set(key, problems);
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

/** Runs the target's real compiler or parser over every emitted file; returns one diagnostic per failing file. */
const validationCache = new Map<string, string | null>();

export function validateFiles(files: EmittedFile[], target: Target): Diagnostic[] {
  const all = new Map(files.map((f) => [f.path, f.contents]));
  const out: Diagnostic[] = [];
  for (const file of files) {
    if (file.kind === 'style' || file.kind === 'report') continue;
    // the same shared module is checked again for every entry: a .vue file's result also depends on the files it
    // imports types from, so components are keyed with the whole set, modules by their own text
    const key = `${target}\0${file.path}\0${file.contents}${target === 'vue' && file.path.endsWith('.vue') ? `\0${files.map((f) => f.path + f.contents.length).join('|')}` : ''}`;
    if (validationCache.has(key)) {
      const cached = validationCache.get(key) ?? null;
      if (cached) out.push(fail(file, target, cached));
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
    if (validationCache.size > 20000) validationCache.clear();
    validationCache.set(key, first);
    if (first) out.push(fail(file, target, first));
  }
  return out;
}
