/**
 * The dead-code detector for generated Vue, Svelte and Angular files, shared by the self-contained test
 * (tests/unit/dead-code.test.ts, over the benchmark components) and the site test (tests/site/unit/dead-code-site.test.ts,
 * over real components of the maintainers' monorepo).
 *
 * It parses every emitted file of a validated target (script blocks with Babel, markup with the framework's own parser:
 * @vue/compiler-sfc, svelte/compiler, @angular/compiler) and reports what is declared or imported and never read, an empty
 * <style>, a leftover React import and a helper declared twice.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { parse as babelParse, parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import type { Node } from '@babel/types';
import type { NodePath } from '@babel/traverse';
import { parse as parseSfc } from '@vue/compiler-sfc';
import { parse as parseSvelte } from 'svelte/compiler';
import { parseTemplate, ImplicitReceiver, PropertyRead, SafePropertyRead } from '@angular/compiler';
import { compile } from '../src/index.js';
import { traverse } from '../src/analyzer/parse.js';
import type { EmittedFile, Target } from '../src/types.js';
import { PACKAGE_ROOT } from './helpers.js';

// ---------------------------------------------------------------------------------------------------------------------
// the detector

export type FindingKind =
  | 'unused-import'
  | 'unused-declaration'
  | 'unused-type'
  | 'unused-snippet'
  | 'unused-member'
  | 'empty-style'
  | 'react-import'
  | 'duplicate-declaration';

export interface Finding {
  kind: FindingKind;
  name: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;

/** Visits every object reachable from `root` (arrays included), each once. */
function walkObjects(root: unknown, visit: (o: Obj) => void): void {
  const seen = new Set<unknown>();
  const go = (v: unknown): void => {
    if (!isObj(v) || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const x of v) go(x);
      return;
    }
    visit(v);
    for (const key of Object.keys(v)) if (key !== 'loc' && key !== 'parent') go(v[key]);
  };
  go(root);
}

const PARSER_PLUGINS = ['typescript', 'decorators-legacy'] as const;
const parseModule = (code: string): t.File => babelParse(code, { sourceType: 'module', plugins: [...PARSER_PLUGINS], errorRecovery: false });

/** Identifiers that name something rather than read it, in TypeScript syntax Babel's isReferenced does not know. */
function isTsDeclarationIdentifier(node: t.Identifier, parent: Node, key: string | number | null | undefined): boolean {
  if (!parent.type.startsWith('TS')) return false;
  if (key === 'id' || key === 'parameters' || key === 'params' || key === 'parameterName' || key === 'label') return true;
  if (key === 'key' && (parent.type === 'TSPropertySignature' || parent.type === 'TSMethodSignature')) return !('computed' in parent && parent.computed);
  if (key === 'right' && parent.type === 'TSQualifiedName') return true;
  if (key === 'name' && (parent.type === 'TSTypeParameter' || parent.type === 'TSNamedTupleMember')) return true;
  void node;
  return false;
}

/**
 * Every name read in a parsed program: values (shadowed names left out) and types (named by their type references).
 * `topLevelOnly`: a name counts only when it resolves to the program scope or to nothing (a binding in another block).
 */
function referencedNames(ast: t.File): Set<string> {
  const names = new Set<string>();
  traverse(ast, {
    Identifier(path: NodePath<t.Identifier>) {
      const { node, parent, parentPath } = path;
      if (isTsDeclarationIdentifier(node, parent, path.key)) return;
      if (!t.isReferenced(node, parent, parentPath?.parent)) return;
      const binding = path.scope.getBinding(node.name);
      if (binding && !binding.scope.path.isProgram()) return;
      names.add(node.name);
      if (node.name.startsWith('$') && node.name.length > 1) names.add(node.name.slice(1));
    },
    // a name that is only assigned still has its writes in the file: they count as uses (removing the declaration would break them)
    AssignmentExpression(path: NodePath<t.AssignmentExpression>) {
      for (const name of Object.keys(t.getBindingIdentifiers(path.node.left))) {
        const binding = path.scope.getBinding(name);
        if (!binding || binding.scope.path.isProgram()) names.add(name);
      }
    },
  });
  return names;
}

/** Names read by an expression (or statements) written in a template attribute. */
function expressionNames(code: string): Set<string> {
  const wrap = (src: string): t.File => {
    try {
      return t.file(t.program([t.expressionStatement(parseExpression(src, { plugins: [...PARSER_PLUGINS] }))]));
    } catch {
      return babelParse(src, { sourceType: 'module', plugins: [...PARSER_PLUGINS] });
    }
  };
  try {
    return referencedNames(wrap(code));
  } catch {
    // an expression Babel cannot read: count every word, which can only hide a finding, never invent one
    return new Set(code.match(/[A-Za-z_$][\w$]*/g) ?? []);
  }
}

interface Declared {
  name: string;
  kind: 'unused-import' | 'unused-declaration' | 'unused-type';
}

const PROPS_CALLS = new Set(['defineProps', 'withDefaults', '$props', 'defineModel']);
const calleeName = (node: t.Expression | null | undefined): string | null => (node && t.isCallExpression(node) && t.isIdentifier(node.callee) ? node.callee.name : null);

function patternNames(pattern: t.Node, out: string[]): void {
  switch (pattern.type) {
    case 'Identifier':
      out.push(pattern.name);
      return;
    case 'ObjectPattern':
      for (const p of pattern.properties) patternNames(p.type === 'RestElement' ? p.argument : p.value, out);
      return;
    case 'ArrayPattern':
      for (const e of pattern.elements) if (e) patternNames(e, out);
      return;
    case 'AssignmentPattern':
      patternNames(pattern.left, out);
      return;
    case 'RestElement':
      patternNames(pattern.argument, out);
      return;
    default:
  }
}

/** Top-level names a program declares and does not export; plus the names it imports from React. */
function declaredNames(ast: t.File): { declared: Declared[]; reactImports: string[] } {
  const declared: Declared[] = [];
  const reactImports: string[] = [];
  const addDecl = (decl: t.Node | null | undefined): void => {
    if (!decl) return;
    if (t.isFunctionDeclaration(decl) && decl.id) declared.push({ name: decl.id.name, kind: 'unused-declaration' });
    else if (t.isClassDeclaration(decl) && decl.id) declared.push({ name: decl.id.name, kind: 'unused-declaration' });
    else if (t.isVariableDeclaration(decl)) {
      for (const d of decl.declarations) {
        const callee = calleeName(d.init);
        const wrapped = t.isCallExpression(d.init) && calleeName(d.init.arguments[0] as t.Expression | undefined);
        const isProps = (callee !== null && PROPS_CALLS.has(callee)) || (typeof wrapped === 'string' && PROPS_CALLS.has(wrapped));
        // a destructured props call is the component's public surface, not a variable of its own
        if (isProps && !t.isIdentifier(d.id)) continue;
        const names: string[] = [];
        patternNames(d.id, names);
        for (const name of names) declared.push({ name, kind: 'unused-declaration' });
      }
    } else if (t.isTSTypeAliasDeclaration(decl) || t.isTSInterfaceDeclaration(decl) || t.isTSEnumDeclaration(decl)) declared.push({ name: decl.id.name, kind: 'unused-type' });
  };
  for (const stmt of ast.program.body) {
    if (t.isImportDeclaration(stmt)) {
      const from = stmt.source.value;
      const isReact = from === 'react' || from === 'react-dom' || from.startsWith('react/') || from.startsWith('react-dom/');
      for (const spec of stmt.specifiers) {
        if (isReact) reactImports.push(spec.local.name);
        declared.push({ name: spec.local.name, kind: 'unused-import' });
      }
      if (isReact && stmt.specifiers.length === 0) reactImports.push('(side-effect)');
    } else if (t.isExportNamedDeclaration(stmt) || t.isExportDefaultDeclaration(stmt)) {
      // exported names are used by definition
    } else addDecl(stmt);
  }
  return { declared, reactImports };
}

/** What every part of one file reads, and what the parts declare. */
interface Parts {
  asts: t.File[];
  /** names read by markup (template, component tags, directives) */
  markup: Set<string>;
  snippets: { declared: string[]; used: Set<string> };
  emptyStyle: boolean;
  /** Angular: private and protected members nothing in their class or template reads */
  deadMembers: string[];
}

function memberProperty(node: Node): string | null {
  if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && !node.computed && t.isIdentifier(node.property)) return node.property.name;
  return null;
}

const camel = (s: string): string => s.replace(/-(\w)/g, (_m, c: string) => c.toUpperCase());
const pascal = (s: string): string => camel(s).replace(/^\w/, (c) => c.toUpperCase());

function vueParts(file: EmittedFile): Parts {
  const { descriptor, errors } = parseSfc(file.contents, { filename: file.path });
  if (errors.length) throw new Error(`${file.path}: ${errors.map((e) => e.message).join('; ')}`);
  const asts = [descriptor.script, descriptor.scriptSetup].filter((s): s is NonNullable<typeof s> => s !== null).map((s) => parseModule(s.content));
  const markup = new Set<string>();
  const add = (set: Set<string>): void => set.forEach((n) => markup.add(n));
  walkObjects(descriptor.template?.ast, (n) => {
    switch (n.type) {
      case 1: {
        // element: a component tag names a binding
        if (typeof n.tag === 'string' && n.tagType === 1) {
          for (const part of n.tag.split('.').slice(0, 1)) {
            markup.add(part);
            markup.add(camel(part));
            markup.add(pascal(part));
          }
        }
        break;
      }
      case 5: {
        const c = n.content;
        if (isObj(c) && typeof c.content === 'string') add(expressionNames(c.content));
        break;
      }
      case 6: {
        // a static `ref="x"` names a script-setup variable
        if (n.name === 'ref' && isObj(n.value) && typeof n.value.content === 'string') markup.add(n.value.content);
        break;
      }
      case 7: {
        if (typeof n.name === 'string' && !['bind', 'on', 'if', 'else', 'else-if', 'for', 'show', 'html', 'text', 'model', 'slot', 'once', 'pre', 'memo', 'cloak'].includes(n.name)) {
          markup.add(`v${pascal(n.name)}`);
        }
        const exp = n.exp;
        if (isObj(exp) && typeof exp.content === 'string') {
          if (n.name === 'for') {
            const m = /^[\s\S]*?\s+(?:in|of)\s+([\s\S]*)$/.exec(exp.content);
            add(expressionNames(m?.[1] ?? exp.content));
          } else if (n.name === 'slot') add(expressionNames(`(${exp.content}) => 0`));
          else add(expressionNames(exp.content));
        }
        const arg = n.arg;
        if (isObj(arg) && arg.isStatic === false && typeof arg.content === 'string') add(expressionNames(arg.content));
        break;
      }
      default:
    }
  });
  const emptyStyle = descriptor.styles.some((s) => s.content.trim() === '') || /<style[^>]*>\s*<\/style>/.test(file.contents);
  return { asts, markup, snippets: { declared: [], used: new Set() }, emptyStyle, deadMembers: [] };
}

function svelteParts(file: EmittedFile): Parts {
  const root = parseSvelte(file.contents, { modern: true, filename: file.path });
  const asts: t.File[] = [];
  for (const script of [root.module, root.instance]) {
    if (!script) continue;
    const content = script.content;
    if (!('start' in content) || !('end' in content) || typeof content.start !== 'number' || typeof content.end !== 'number') throw new Error(`${file.path}: a script without a source range`);
    asts.push(parseModule(file.contents.slice(content.start, content.end)));
  }
  const markup = new Set<string>();
  const snippetDeclared: string[] = [];
  const snippetUsed = new Set<string>();
  const addName = (name: string): void => {
    markup.add(name);
    snippetUsed.add(name);
    if (name.startsWith('$') && name.length > 1) {
      markup.add(name.slice(1));
      snippetUsed.add(name.slice(1));
    }
  };
  // the identifier that declares a snippet is not a read of it
  const declaring = new Set<unknown>();
  walkObjects(root.fragment, (n) => {
    if (n.type === 'SnippetBlock' && isObj(n.expression) && typeof n.expression.name === 'string') {
      snippetDeclared.push(n.expression.name);
      declaring.add(n.expression);
    }
    // a snippet written directly inside a component's tag is that component's prop of its name (a UI SDK part's `render`)
    if ((n.type === 'Component' || n.type === 'RegularComponent') && isObj(n.fragment) && Array.isArray(n.fragment.nodes)) {
      for (const child of n.fragment.nodes) if (isObj(child) && child.type === 'SnippetBlock' && isObj(child.expression) && typeof child.expression.name === 'string') snippetUsed.add(child.expression.name);
    }
  });
  const skipKeys = new Set<unknown>();
  walkObjects(root.fragment, (n) => {
    // non-computed member properties and object keys are not reads
    if ((n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && n.computed === false && isObj(n.property)) skipKeys.add(n.property);
    if (n.type === 'Property' && n.computed === false && n.shorthand !== true && isObj(n.key)) skipKeys.add(n.key);
  });
  walkObjects(root.fragment, (n) => {
    if (n.type === 'Identifier' && typeof n.name === 'string' && !skipKeys.has(n) && !declaring.has(n)) addName(n.name);
    else if ((n.type === 'RegularComponent' || n.type === 'Component') && typeof n.name === 'string') addName(n.name.split('.')[0] ?? n.name);
    else if (typeof n.type === 'string' && /Directive$/.test(n.type) && typeof n.name === 'string') addName(n.name.split('.')[0] ?? n.name);
  });
  const emptyStyle = /<style[^>]*>\s*<\/style>/.test(file.contents);
  return { asts, markup, snippets: { declared: snippetDeclared, used: snippetUsed }, emptyStyle, deadMembers: [] };
}

/** The `template` and `styles` a component decorator gives. */
function decoratorFacts(decorator: t.Decorator): { template: string; emptyStyle: boolean } {
  let template = '';
  let emptyStyle = false;
  const call = decorator.expression;
  const arg = t.isCallExpression(call) ? call.arguments[0] : undefined;
  if (!arg || !t.isObjectExpression(arg)) return { template, emptyStyle };
  for (const p of arg.properties) {
    if (!t.isObjectProperty(p)) continue;
    const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '';
    const value = p.value;
    if (key === 'template') {
      if (t.isStringLiteral(value)) template += value.value;
      else if (t.isTemplateLiteral(value)) template += value.quasis.map((q) => q.value.cooked ?? q.value.raw).join('${}');
    }
    // (M5: a host binding or listener reads the component as its template does: `host: { '[class]': 'cn(…)' }`; read as
    // a binding of one element written after the template)
    if (key === 'host' && t.isObjectExpression(value)) {
      const bound = value.properties.flatMap((h) => {
        if (!t.isObjectProperty(h) || !t.isStringLiteral(h.value)) return [];
        const name = t.isStringLiteral(h.key) ? h.key.value : '';
        if (!/^[[(]/.test(name)) return [];
        const attribute = name.startsWith('(') ? `(on${name.slice(1, -1).replace(/[^\w]/g, '')})` : `[p${name.slice(1, -1).replace(/[^\w]/g, '')}]`;
        return [`${attribute}="${h.value.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`];
      });
      if (bound.length) template += `<div ${bound.join(' ')}></div>`;
    }
    if (key === 'styles') {
      const blank = (e: t.Node | null): boolean => (t.isStringLiteral(e) && e.value.trim() === '') || (t.isTemplateLiteral(e) && e.quasis.every((q) => (q.value.cooked ?? '').trim() === ''));
      if (blank(value) || (t.isArrayExpression(value) && (value.elements.length === 0 || value.elements.every(blank)))) emptyStyle = true;
    }
  }
  return { template, emptyStyle };
}

/** The names a template reads from its component (a call or read on the implicit receiver). */
function templateReads(template: string): Set<string> {
  const reads = new Set<string>();
  if (!template) return reads;
  const parsed = parseTemplate(template, 'component.html', { preserveWhitespaces: true });
  walkObjects(parsed.nodes, (n) => {
    if ((n instanceof PropertyRead || n instanceof SafePropertyRead) && n.receiver instanceof ImplicitReceiver) reads.add(n.name);
  });
  return reads;
}

const BUILDS_VALUES = new Set(['signal', 'computed', 'linkedSignal', 'viewChild', 'viewChildren', 'contentChild', 'contentChildren', 'input', 'model', 'matchMedia']);

/** Whether evaluating the node runs a call that may do more than build a value (functions it merely holds do not run). */
function mayRunCode(node: t.Node | null | undefined): boolean {
  if (!node || t.isFunction(node)) return false;
  if (t.isCallExpression(node) || t.isNewExpression(node)) {
    const name = t.isIdentifier(node.callee) ? node.callee.name : '';
    const builtin = t.isNewExpression(node) && ['Set', 'Map', 'Date', 'RegExp', 'Array'].includes(name);
    if (!BUILDS_VALUES.has(name) && !builtin) return true;
  }
  return (t.VISITOR_KEYS[node.type] ?? []).some((key) => {
    const child: unknown = Reflect.get(node, key);
    return Array.isArray(child) ? child.some((c) => t.isNode(c) && mayRunCode(c)) : t.isNode(child) && mayRunCode(child);
  });
}

function angularParts(file: EmittedFile): Parts {
  const ast = parseModule(file.contents);
  let emptyStyle = false;
  const deadMembers: string[] = [];
  traverse(ast, {
    ClassDeclaration(path: NodePath<t.ClassDeclaration>) {
      const component = (path.node.decorators ?? []).find((d) => t.isCallExpression(d.expression) && t.isIdentifier(d.expression.callee, { name: 'Component' }));
      if (!component) return;
      const facts = decoratorFacts(component);
      if (facts.emptyStyle) emptyStyle = true;
      const reads = templateReads(facts.template);
      // what this class's own code reads as `this.x`, `obj.x` or `this.#x`
      path.traverse({
        MemberExpression(inner: NodePath<t.MemberExpression>) {
          const p = memberProperty(inner.node);
          if (p) reads.add(p);
          if (t.isPrivateName(inner.node.property)) reads.add(inner.node.property.id.name);
        },
        OptionalMemberExpression(inner: NodePath<t.OptionalMemberExpression>) {
          const p = memberProperty(inner.node);
          if (p) reads.add(p);
        },
      });
      for (const m of path.node.body.body) {
        let name: string | null = null;
        if ((t.isClassProperty(m) || t.isClassMethod(m)) && t.isIdentifier(m.key) && !m.computed) {
          const hidden = m.accessibility === 'private' || m.accessibility === 'protected';
          const decorated = Array.isArray(m.decorators) && m.decorators.length > 0;
          if (hidden && !decorated && m.key.name !== 'constructor' && !/^ng[A-Z]/.test(m.key.name)) name = m.key.name;
        } else if (t.isClassPrivateProperty(m) || t.isClassPrivateMethod(m)) name = m.key.id.name;
        // a member whose initializer runs code stays: the call is the point, not the member
        const effect = t.isClassProperty(m) && mayRunCode(m.value);
        if (name !== null && !reads.has(name) && !effect) deadMembers.push(name);
      }
    },
  });
  return { asts: [ast], markup: new Set(), snippets: { declared: [], used: new Set() }, emptyStyle, deadMembers };
}

/** Every finding in one emitted file (Vue .vue, Svelte .svelte, any .ts). */
export function detect(file: EmittedFile): Finding[] {
  const findings: Finding[] = [];
  let parts: Parts;
  if (file.path.endsWith('.vue')) parts = vueParts(file);
  else if (file.path.endsWith('.svelte')) parts = svelteParts(file);
  else if (file.path.endsWith('.ts') && /@Component\(/.test(file.contents)) parts = angularParts(file);
  else if (file.path.endsWith('.ts')) parts = { asts: [parseModule(file.contents)], markup: new Set(), snippets: { declared: [], used: new Set() }, emptyStyle: false, deadMembers: [] };
  else return findings;

  const reads = new Set<string>(parts.markup);
  const declaredAll: Declared[] = [];
  for (const ast of parts.asts) {
    for (const n of referencedNames(ast)) reads.add(n);
    const { declared, reactImports } = declaredNames(ast);
    declaredAll.push(...declared);
    for (const name of reactImports) findings.push({ kind: 'react-import', name });
  }
  const seen = new Map<string, number>();
  for (const d of declaredAll) seen.set(d.name, (seen.get(d.name) ?? 0) + 1);
  for (const [name, count] of seen) if (count > 1) findings.push({ kind: 'duplicate-declaration', name });
  for (const d of declaredAll) if (!reads.has(d.name)) findings.push({ kind: d.kind, name: d.name });
  for (const name of parts.snippets.declared) if (!parts.snippets.used.has(name)) findings.push({ kind: 'unused-snippet', name });
  for (const name of parts.deadMembers) findings.push({ kind: 'unused-member', name });
  if (parts.emptyStyle) findings.push({ kind: 'empty-style', name: '<style>' });
  return findings;
}

/**
 * The Svelte motion action is one file per conversion (motion-action.ts): there only when a component imports it, once,
 * and exporting only names a component of the conversion imports (the exit transition only where an exit plays).
 */
export function helperFileFindings(files: EmittedFile[]): Finding[] {
  const helpers = files.filter((f) => /^motion-action\d*\.ts$/.test(f.path));
  const imported = new Set<string>();
  for (const f of files) {
    for (const m of f.contents.matchAll(/import \{([^}]*)\} from '(?:\.{1,2}\/)+motion-action\d*'/g)) for (const name of (m[1] ?? '').split(',')) if (name.trim()) imported.add(name.trim());
  }
  const findings: Finding[] = [];
  if (helpers.length > 1) findings.push({ kind: 'duplicate-declaration', name: helpers.map((h) => h.path).join(' and ') });
  if (!helpers.length && imported.size) findings.push({ kind: 'unused-import', name: `${[...imported].join(', ')} from a motion-action.ts the conversion lacks` });
  for (const h of helpers) {
    const exported = [...h.contents.matchAll(/^export function (\w+)/gm)].map((m) => m[1] ?? '');
    if (!imported.size) findings.push({ kind: 'unused-declaration', name: `${h.path}, which no file imports` });
    for (const name of exported) if (imported.size && !imported.has(name)) findings.push({ kind: 'unused-declaration', name: `${h.path}: ${name}` });
  }
  return findings;
}

const TARGETS: Target[] = ['vue', 'svelte', 'angular'];

interface Row {
  file: string;
  target: Target;
  path: string;
  findings: Finding[];
}

/** Files named in DEAD_CODE_EXTRA (compiled and reported, never asserted). */
export const extraFiles = (): string[] => (process.env.DEAD_CODE_EXTRA ?? '').split(',').filter(Boolean);

/**
 * Compiles each file to Vue, Svelte and Angular and runs the detector over every emitted file of a validated target.
 * Returns one line per finding in a file of `asserted`, and how many files of each target were inspected.
 * Debugging aids (never needed to pass): DEAD_CODE_ONLY=a.tsx,b.tsx checks just those instead of `files`;
 * DEAD_CODE_REPORT=path writes every finding as JSON (to path with `.<tag>` before the extension); DEAD_CODE_DUMP=dir writes
 * every emitted file there.
 */
export async function inspectFiles(tag: string, files: string[], asserted: string[]): Promise<{ lines: string[]; inspected: { vue: number; svelte: number; angular: number } }> {
  const label = (file: string): string => relative(PACKAGE_ROOT, file).split(sep).join('/');
  const rows: Row[] = [];
  const statuses: { file: string; target: Target; status: string; validated: boolean }[] = [];
  const inspected = { vue: 0, svelte: 0, angular: 0 };
  const only = (process.env.DEAD_CODE_ONLY ?? '').split(',').filter(Boolean);
  for (const file of only.length ? only : files) {
    const result = await compile(file, { targets: TARGETS });
    for (const target of result.targets) {
      statuses.push({ file: label(file), target: target.target, status: target.status, validated: target.validated });
      if (!target.validated || !TARGETS.includes(target.target)) continue;
      for (const emitted of target.files) {
        const findings = detect(emitted);
        const dump = process.env.DEAD_CODE_DUMP;
        if (dump) {
          const out = join(dump, target.target, emitted.path);
          mkdirSync(dirname(out), { recursive: true });
          writeFileSync(out, emitted.contents);
        }
        inspected[target.target as 'vue' | 'svelte' | 'angular'] += 1;
        rows.push({ file: label(file), target: target.target, path: emitted.path, findings });
      }
      if (target.target === 'svelte') rows.push({ file: label(file), target: target.target, path: '(conversion)', findings: helperFileFindings(target.files) });
    }
  }
  const report = process.env.DEAD_CODE_REPORT;
  if (report) {
    const ext = extname(report);
    writeFileSync(join(dirname(report), `${basename(report, ext)}.${tag}${ext}`), JSON.stringify({ inspected, statuses, rows }, null, 1));
  }
  const assertedFiles = new Set(asserted.map(label));
  const bad = rows.filter((r) => r.findings.length > 0 && assertedFiles.has(r.file));
  return { lines: bad.flatMap((r) => r.findings.map((f) => `${r.target} ${r.path} (from ${r.file}): ${f.kind} ${f.name}`)), inspected };
}
