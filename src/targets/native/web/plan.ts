import * as t from '@babel/types';
import type ts from 'typescript';
import type { Diagnostic } from '../../../types.js';
import type { ModuleIR } from '../../../ir/model.js';
import type { GraphNode } from '../../../pipeline.js';
import { classifyImport, isAliased, resolveLocal, type Project } from '../../../analyzer/deps.js';
import { parseSource } from '../../../analyzer/parse.js';
import { bridgeComponents, bridgeProgram, classComponents, type BridgeComponent } from '../../../bridge/props.js';
import { isBuiltin } from 'node:module';

/**
 * The last step of the ladder. What a phone can show in no other way runs in a web view: a file of components, with its
 * own source, as an Expo DOM component. Data and functions reach it, markup does not, nor does React context. So a file
 * whose components take markup, or that hands its parents something other than components, cannot stand alone in one: then
 * the file that uses it goes instead, up to the file that was asked for.
 */

/** A file whose components run in a web view. */
export interface WebPartPlan {
  node: GraphNode;
  /** why, in one sentence */
  reason: string;
  parts: WebComponent[];
  /** what else the file exports: values, which stay on the page */
  others: string[];
}

export interface WebComponent extends BridgeComponent {
  size: 'content' | 'fill' | 'cover' | 'screen';
  /** the default export, which the file also exports under its own name */
  alsoNamed: boolean;
}

/** The parts by file, or why there can be none. */
export type WebChoice = { parts: Map<string, WebPartPlan> } | { refused: string };

/** What Next.js gives a page that has a stand-in on a page without Next.js (native-runtime/web-next.tsx). */
export const NEXT_ON_THE_WEB: Readonly<Record<string, string>> = { 'next/image': 'Image', 'next/link': 'Link', 'next/dynamic': 'dynamic' };

export interface Graph {
  /** dependencies first; the last is the file that was asked for */
  nodes: readonly GraphNode[];
  modules: ReadonlyMap<string, ModuleIR>;
  project: Project;
}

const programs = new WeakMap<readonly GraphNode[], ts.Program>();

/** The types of all files at once: a component library asks about many of them, one after the other. */
function programOf({ nodes, project }: Graph): ts.Program {
  let program = programs.get(nodes);
  if (!program) programs.set(nodes, (program = bridgeProgram(project, nodes.filter((n) => !n.css && !n.data).map((n) => n.file))));
  return program;
}

const trees = new WeakMap<GraphNode, t.File>();

/** A file as it is written, to be read and not changed. */
function astOf(node: GraphNode): t.File {
  let ast = trees.get(node);
  if (!ast) trees.set(node, (ast = parseSource(node.code, node.file)));
  return ast;
}

/** Chooses the files that go into a web view, given the ones that cannot be native and why. */
export function chooseWebParts(graph: Graph, cannot: ReadonlyMap<string, string>): WebChoice {
  const { nodes } = graph;
  const entry = nodes.at(-1);
  const parts = new Map<string, WebPartPlan>();
  const waiting = [...cannot];
  const seen = new Set<string>();
  while (waiting.length) {
    const [file, reason] = waiting.shift() ?? ['', ''];
    if (seen.has(file)) continue;
    seen.add(file);
    const node = nodes.find((n) => n.file === file);
    if (!node) return { refused: 'what is wrong stands in no file of the source' };
    const part = partOf(graph, node, reason);
    if ('plan' in part) {
      parts.set(file, part.plan);
      continue;
    }
    if (node === entry) return { refused: part.not };
    for (const user of nodes) if (user.deps.includes(file)) waiting.push([user.file, `it uses ${node.rel}: ${reason}`]);
  }
  // a part only other parts use is in their page already
  const native = nativeFiles(nodes, new Set(parts.keys()));
  for (const file of parts.keys()) if (!native.has(file)) parts.delete(file);
  return { parts };
}

/** The files the native output needs: reached from the entry without going through a web view. The parts themselves count. */
export function nativeFiles(nodes: readonly GraphNode[], parts: ReadonlySet<string>): Set<string> {
  const byFile = new Map(nodes.map((n) => [n.file, n]));
  const found = new Set<string>();
  const visit = (file: string): void => {
    if (found.has(file)) return;
    found.add(file);
    if (!parts.has(file)) for (const dep of byFile.get(file)?.deps ?? []) visit(dep);
  };
  const entry = nodes.at(-1);
  if (entry) visit(entry.file);
  return found;
}

/** A file and everything it imports, dependencies first. */
export function closureOf(nodes: readonly GraphNode[], node: GraphNode): GraphNode[] {
  const byFile = new Map(nodes.map((n) => [n.file, n]));
  const found = new Set<string>();
  const visit = (file: string): void => {
    if (found.has(file)) return;
    found.add(file);
    for (const dep of byFile.get(file)?.deps ?? []) visit(dep);
  };
  visit(node.file);
  return nodes.filter((n) => found.has(n.file));
}

function partOf(graph: Graph, node: GraphNode, reason: string): { plan: WebPartPlan } | { not: string } {
  const { nodes, modules, project } = graph;
  const module = modules.get(node.file);
  if (!module) return { not: `${node.rel} holds no component` };
  const isEntry = node === nodes.at(-1);
  const closure = closureOf(nodes, node);

  const missing = closure.flatMap((n) => (n.css || n.data ? [] : missingOnThePage(n, project)))[0];
  if (missing) return { not: missing };

  const program = programOf(graph);
  const wanted = [...module.components.filter((c) => c.exported).map((c) => ({ name: c.name, isDefault: c.isDefault })), ...classComponents(program, node.file)];
  if (!wanted.length) return { not: `${node.rel} holds no component` };
  const components = bridgeComponents(program, node.file, wanted, project.root).map((c) => ({ ...c, props: c.props.map((p) => (isMarkup(module, c.name, p.name) && p.plan === 'cross' ? { ...p, plan: 'text' as const } : p)) }));
  const names = new Set(components.flatMap((c) => [c.exportName, c.name]));

  const taken = isEntry ? [] : nodes.flatMap((user) => (user.deps.includes(node.file) ? valuesTaken(user, node.file, project) : [])).filter((name) => !names.has(name));
  if (taken.length) return { not: `${taken[0]} of ${node.rel} is used outside of it` };
  for (const c of components) {
    const required = c.props.find((p) => p.plan === 'refuse' || (p.result && !p.optional));
    if (required) return { not: `${c.name} needs ${required.name}, and ${required.plan === 'refuse' ? 'markup, refs and what holds them' : 'the result of a function'} cannot be handed to a web view` };
    const markup = c.props.find((p) => p.plan === 'text' && p.own);
    if (markup && (!isEntry || components.length > 1)) return { not: `${c.name} is given markup (${markup.name}), which cannot be handed to a web view` };
  }
  const shared = closure.flatMap((n) => contextsWithoutProvider(n, closure))[0];
  if (shared && (!isEntry || components.length > 1)) return { not: `${node.rel} reads ${shared}, a context that is provided outside of it` };

  const ast = astOf(node);
  const values = valuesExported(ast);
  const parts = components.map((c) => ({ ...c, line: declaredOn(ast, c.name) ?? c.line, size: sizeOf(ast, c.name), alsoNamed: c.exportName === 'default' && values.includes(c.name) }));
  return { plan: { node, reason, others: values.filter((name) => !names.has(name)), parts } };
}

/** A prop written as markup (`ReactNode`), also where React's types are not installed and TypeScript knows nothing of it. */
const isMarkup = (module: ModuleIR, component: string, prop: string): boolean => module.components.some((c) => c.name === component && c.props.some((p) => p.key === prop && (p.kind === 'children' || p.kind === 'node')));

const homes = new WeakMap<GraphNode, Map<string, string | null>>();

/** The file an import of another leads to. The folders are looked in once: a library that imports all of itself is asked about each of its files. */
function homeOf(node: GraphNode, source: string, project: Project): string | null {
  let known = homes.get(node);
  if (!known) homes.set(node, (known = new Map()));
  let found = known.get(source);
  if (found === undefined) known.set(source, (found = resolveLocal(node.file, source, project)));
  return found;
}

const lacks = new WeakMap<GraphNode, string[]>();

/** What a file imports that a page of its own does not have. Asked of every file that uses it, so it is looked up once. */
function missingOnThePage(node: GraphNode, project: Project): string[] {
  let found = lacks.get(node);
  if (!found) lacks.set(node, (found = missingFrom(node, project)));
  return found;
}

function missingFrom(node: GraphNode, project: Project): string[] {
  return sourcesIn(astOf(node)).flatMap(({ value, type }) => {
    if (type || homeOf(node, value, project)) return [];
    if (value.startsWith('.') || isAliased(value, project)) return [`${node.rel} imports ${value}, which was not found`];
    const kind = classifyImport(value);
    if (isBuiltin(value) || value === 'server-only') return [`${node.rel} runs on a server (it imports ${value})`];
    // a font of Google's is asked for by the page itself (write.ts); font files belong to the build of Next.js
    return value === 'next/font/local' || ((kind === 'next-app' || kind === 'next-web') && !NEXT_ON_THE_WEB[value]) ? [`${node.rel} imports ${value}, which works in a Next.js app only`] : [];
  });
}

export interface Source {
  value: string;
  node: t.StringLiteral;
  statement: t.Statement;
  /** it is gone once the types are */
  type: boolean;
}

/** Every module a file names: imports, exports from, `import('…')`, types named inline. */
export function sourcesIn(ast: t.File): Source[] {
  const found: Source[] = [];
  for (const statement of ast.program.body) {
    if ((t.isImportDeclaration(statement) || t.isExportNamedDeclaration(statement) || t.isExportAllDeclaration(statement)) && statement.source) {
      const type = t.isImportDeclaration(statement) ? statement.importKind === 'type' : statement.exportKind === 'type';
      found.push({ value: statement.source.value, node: statement.source, statement, type });
    }
    t.traverseFast(statement, (n) => {
      const inline = t.isCallExpression(n) && t.isImport(n.callee) ? n.arguments[0] : t.isImportExpression(n) ? n.source : t.isTSImportType(n) ? n.argument : null;
      if (t.isStringLiteral(inline)) found.push({ value: inline.value, node: inline, statement, type: t.isTSImportType(n) });
    });
  }
  return found;
}

/** The values a file takes from another by name; `*` when it takes all of them. */
function valuesTaken(user: GraphNode, from: string, project: Project): string[] {
  if (user.css || user.data) return [];
  return astOf(user).program.body.flatMap((s): string[] => {
    if (!(t.isImportDeclaration(s) || t.isExportNamedDeclaration(s) || t.isExportAllDeclaration(s)) || !s.source || homeOf(user, s.source.value, project) !== from) return [];
    if (t.isExportAllDeclaration(s)) return s.exportKind === 'type' ? [] : ['*'];
    if ((t.isImportDeclaration(s) ? s.importKind : s.exportKind) === 'type') return [];
    return s.specifiers.flatMap((one): string[] => {
      if (t.isImportDefaultSpecifier(one)) return ['default'];
      if (t.isImportSpecifier(one)) return one.importKind === 'type' ? [] : [t.isIdentifier(one.imported) ? one.imported.name : one.imported.value];
      if (t.isExportSpecifier(one)) return one.exportKind === 'type' ? [] : [one.local.name];
      return ['*'];
    });
  });
}

function valuesExported(ast: t.File): string[] {
  return ast.program.body.flatMap((s): string[] => {
    if (t.isExportDefaultDeclaration(s)) return ['default'];
    if (!t.isExportNamedDeclaration(s) || s.exportKind === 'type') return [];
    if (t.isVariableDeclaration(s.declaration) || t.isFunctionDeclaration(s.declaration) || t.isClassDeclaration(s.declaration)) return Object.keys(t.getBindingIdentifiers(s.declaration, false, true));
    return s.specifiers.flatMap((one) => (t.isExportSpecifier(one) && one.exportKind !== 'type' ? [t.isIdentifier(one.exported) ? one.exported.name : one.exported.value] : []));
  });
}

/** The contexts a file reads that no file of the page provides. */
function contextsWithoutProvider(node: GraphNode, page: readonly GraphNode[]): string[] {
  if (node.css || node.data || !/\b(?:useContext|use)\s*\(/.test(node.code)) return [];
  const read = new Set<string>();
  t.traverseFast(astOf(node).program, (n) => {
    if (t.isCallExpression(n) && t.isIdentifier(n.callee) && (n.callee.name === 'useContext' || n.callee.name === 'use') && t.isIdentifier(n.arguments[0]) && /^[A-Z]/.test(n.arguments[0].name)) read.add(n.arguments[0].name);
  });
  return [...read].filter((name) => !page.some((n) => new RegExp(`<${name}(?:\\.Provider)?[\\s>]`).test(n.code)));
}

/** How tall a component stands, from what its outermost element asks for. */
export function sizeOf(ast: t.File, component: string): WebComponent['size'] {
  let root: t.JSXElement | null = null;
  t.traverseFast(ast.program, (n) => {
    const named = (t.isFunctionDeclaration(n) && n.id?.name === component) || (t.isVariableDeclarator(n) && t.isIdentifier(n.id, { name: component }));
    if (named && !root) root = lastMarkup(n);
  });
  const opening = (root as t.JSXElement | null)?.openingElement;
  const words: string[] = [];
  for (const a of opening?.attributes ?? []) {
    if (!t.isJSXAttribute(a) || !a.value || (a.name.name !== 'className' && a.name.name !== 'style')) continue;
    if (t.isStringLiteral(a.value)) words.push(...a.value.value.split(/\s+/));
    else t.traverseFast(a.value, (n) => {
      if (t.isStringLiteral(n)) words.push(...n.value.split(/\s+/));
      else if (t.isTemplateElement(n)) words.push(...n.value.raw.split(/\s+/));
      if (t.isObjectProperty(n) && t.isIdentifier(n.key) && t.isStringLiteral(n.value)) words.push(`${n.key.name}:${n.value.value}`);
    });
  }
  const has = (...names: string[]): boolean => names.some((name) => words.includes(name));
  if (has('absolute', 'fixed', 'position:absolute', 'position:fixed') && has('inset-0', 'inset:0', 'size-full', 'h-full')) return 'cover';
  if (words.some((w) => /^(?:min-)?h-(?:screen|dvh|svh|lvh)$|^(?:minH|h)eight:100[dsl]?vh$/.test(w))) return 'screen';
  return has('h-full', 'size-full', 'min-h-full', 'height:100%', 'minHeight:100%') ? 'fill' : 'content';
}

/** The line of the code in hand that declares a name. The types know another when they come from the file as it is on the disk. */
function declaredOn(ast: t.File, name: string): number | null {
  for (const statement of ast.program.body) {
    const declaration = (t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement)) && statement.declaration ? statement.declaration : statement;
    const names = t.isVariableDeclaration(declaration) ? declaration.declarations.map((d) => d.id) : t.isFunctionDeclaration(declaration) || t.isClassDeclaration(declaration) ? [declaration.id] : [];
    const found = names.find((id) => t.isIdentifier(id, { name }));
    if (found) return found.loc?.start.line ?? null;
  }
  return null;
}

/** The markup a component returns last, not the one a function in it returns. */
function lastMarkup(node: t.Node): t.JSXElement | null {
  let found: t.JSXElement | null = null;
  const visit = (n: t.Node, depth: number): void => {
    if (t.isReturnStatement(n) && n.argument && depth <= 1) {
      const inside = t.isParenthesizedExpression(n.argument) ? n.argument.expression : n.argument;
      if (t.isJSXElement(inside)) found = inside;
      return;
    }
    const inner = t.isFunction(n) ? depth + 1 : depth;
    if (t.isArrowFunctionExpression(n) && inner === 1 && t.isJSXElement(n.body)) found = n.body;
    if (t.isJSX(n) || inner > 1) return;
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, inner);
    }
  };
  visit(node, 0);
  return found;
}

/** What the person who asked for the conversion is told about each part. */
export function partDiagnostics(plan: WebPartPlan): Diagnostic[] {
  const say = (code: string, line: number | null, message: string): Diagnostic => ({ code, severity: 'warning', message, file: plan.node.rel, target: 'react-native', ...(line ? { line } : {}) });
  const others = plan.others.length ? [say('web-view-export', null, `${plan.others.join(', ')} of ${plan.node.rel} stay${plan.others.length > 1 ? '' : 's'} with the page of the web view: the native file exports its components and types.`)] : [];
  return [...plan.parts.flatMap((c) => {
    const left = c.props.filter((p) => p.own && (p.plan === 'drop' || p.result));
    const text = c.props.filter((p) => p.own && p.plan === 'text' && !p.result);
    return [
      say('web-view', c.line, `${c.name} runs in a web view: ${plan.reason.replace(/\.$/, '')}. It looks and works as it does on the web, takes longer to start than native views, and what it opens (a menu, a tooltip) cannot leave its frame.`),
      ...left.map((p) => say('web-view-prop', c.line, `${c.name} is not given ${p.name}: ${p.plan === 'drop' ? 'markup, refs and what holds them cannot be handed to a web view' : 'a web view gets the result of a function too late to render with it'}.`)),
      ...text.map((p) => say('web-view-prop', c.line, `${p.name} of ${c.name} takes text only: markup cannot be handed to a web view.`)),
    ];
  }), ...others];
}
