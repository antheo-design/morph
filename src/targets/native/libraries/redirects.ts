import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { resolveLocal } from '../../../analyzer/deps.js';
import { traverse } from '../../../analyzer/parse.js';
import { functionName, isComponentName, ownerOf } from '../browser/file.js';
import { viewOf } from '../elements/file.js';
import type { NativeContext } from '../plan.js';
import { namesIn } from '../tree.js';
import { wrapComponents } from '../wrap.js';

/**
 * Next's `redirect()` and `notFound()` never come back to their caller: they throw, and Next catches that. Here a component that may throw
 * so while it renders, itself or through a hook or function it calls, is put inside `leaves`, which catches it. In a
 * handler or an effect nothing is around to catch it, so the call goes there at once and ends the function.
 */
interface Redirects {
  /** offsets of the components to put inside `leaves` */
  held: Set<number>;
  /** calls that are made outside of rendering, by their statement or by the arrow function they are the body of */
  turned: Set<t.CallExpression>;
  /** the names other files import that redirect when they are called */
  exported: Set<string>;
}

interface Caller {
  name: string;
  start: number;
  isComponent: boolean;
  redirects: boolean;
  /** the functions it calls while it renders, or while it runs when it is a plain function */
  calls: Set<string>;
}

const found = new WeakMap<NativeContext, Redirects>();

/** Files are analysed dependencies first, so what an import does is known when its importer is looked at. */
export function findRedirects(ctx: NativeContext): void {
  const view = viewOf(ctx);
  const callers = new Map<number, Caller>();
  const redirecting = importedThat(ctx);
  const late: { name: string; path: NodePath<t.CallExpression> }[] = [];
  const all: Redirects = { held: new Set(), turned: new Set(), exported: new Set() };
  traverse(ctx.ast, {
    CallExpression(path) {
      const { callee } = path.node;
      if (!t.isIdentifier(callee)) return;
      const origin = view.originOf(callee.name, path.scope);
      const isRedirect = origin?.from === 'next/navigation' && /^(?:redirect|permanentRedirect|notFound)$/.test(origin.name);
      const owner = ownerOf(path);
      if (owner && !owner.rendering) {
        if (!isRedirect) late.push({ name: callee.name, path });
        else if (origin.name !== 'notFound' && canTurn(path)) all.turned.add(path.node);
        else ctx.report('native-library', 'error', `\`${callee.name}\` of "next/navigation" ends the function that calls it, ${origin.name === 'notFound' ? 'and nothing catches that in a handler or an effect: keep it in state and call it while rendering' : 'which here it can only do as a statement of its own: write it so, or use router.replace'}.`, path.node);
        return;
      }
      const fn = owner?.fn ?? outermost(path);
      const start = fn?.node.start;
      if (!fn || typeof start !== 'number') return;
      const name = functionName(fn) ?? '';
      const caller = callers.get(start) ?? { name, start, isComponent: !!owner && isComponentName(name), redirects: false, calls: new Set<string>() };
      callers.set(start, caller);
      if (isRedirect) caller.redirects = true;
      else caller.calls.add(callee.name);
    },
  });
  // a hook or function that redirects hands it on to whoever calls it; a component catches it
  for (let size = -1; size !== redirecting.size; ) {
    size = redirecting.size;
    for (const c of callers.values()) if (c.redirects || [...c.calls].some((name) => redirecting.has(name))) {
      c.redirects = true;
      if (!c.isComponent && c.name) redirecting.add(c.name);
    }
  }
  for (const c of callers.values()) if (c.redirects && c.isComponent) all.held.add(c.start);
  for (const { name, path } of late) if (redirecting.has(name)) ctx.report('native-library', 'error', `\`${name}\` calls \`redirect\` of "next/navigation", which nothing catches in a handler or an effect: use router.replace there.`, path.node);
  for (const [local, name] of exportsIn(ctx)) if (redirecting.has(local)) all.exported.add(name);
  found.set(ctx, all);
}

/** The function of the module's top level around a call, when nothing between them runs later. */
function outermost(path: NodePath): NodePath<t.Function> | null {
  const fn = path.getFunctionParent();
  return fn && !fn.getFunctionParent() ? fn : null;
}

/** The imported names that redirect when they are called. */
function importedThat(ctx: NativeContext): Set<string> {
  const names = new Set<string>();
  for (const statement of ctx.ast.program.body) {
    if (!t.isImportDeclaration(statement)) continue;
    const file = resolveLocal(ctx.file, statement.source.value, ctx.project);
    const other = file ? ctx.conversion.files.get(file) : undefined;
    const exported = other && found.get(other)?.exported;
    if (!exported?.size) continue;
    for (const s of statement.specifiers) {
      const name = t.isImportDefaultSpecifier(s) ? 'default' : t.isImportSpecifier(s) && t.isIdentifier(s.imported) ? s.imported.name : null;
      if (name !== null && exported.has(name)) names.add(s.local.name);
    }
  }
  return names;
}

/** Local names by the name they are exported under. */
function exportsIn(ctx: NativeContext): [string, string][] {
  return ctx.ast.program.body.flatMap((statement): [string, string][] => {
    if (t.isExportDefaultDeclaration(statement)) {
      const { declaration } = statement;
      return [[t.isIdentifier(declaration) ? declaration.name : t.isFunctionDeclaration(declaration) && declaration.id ? declaration.id.name : 'default', 'default']];
    }
    if (!t.isExportNamedDeclaration(statement) || statement.source) return [];
    const declared = statement.declaration ? Object.keys(t.getBindingIdentifiers(statement.declaration)) : [];
    return [...declared.map((name): [string, string] => [name, name]), ...statement.specifiers.flatMap((s): [string, string][] => (t.isExportSpecifier(s) && t.isIdentifier(s.exported) ? [[s.local.name, s.exported.name]] : []))];
  });
}

/** `redirect('/x');`, `if (!ok) redirect('/x');`, `ok || redirect('/x');` and `() => redirect('/x')`: a return ends the same function. */
function canTurn(path: NodePath<t.CallExpression>): boolean {
  let at: NodePath = path;
  while ((at.parentPath?.isLogicalExpression() && at.key === 'right') || (at.parentPath?.isConditionalExpression() && at.key !== 'test')) at = at.parentPath;
  if (at.parentPath?.isArrowFunctionExpression() || at.parentPath?.isReturnStatement()) return true;
  const { parentPath: parent } = path;
  return parent.isExpressionStatement() || (parent === at && parent.isLogicalExpression() && parent.node.operator !== '??' && !!at.parentPath?.isExpressionStatement());
}

/** Writes the calls outside of rendering as `return leaveFor('/x')`. */
export function turnRedirects(ctx: NativeContext): void {
  const turned = found.get(ctx)?.turned;
  if (!turned?.size) return;
  traverse(ctx.ast, {
    CallExpression(path) {
      const { node, parentPath } = path;
      if (!turned.has(node)) return;
      turned.delete(node);
      node.callee = t.identifier(ctx.helper('lib-next-redirect', 'leaveFor'));
      if (parentPath.isExpressionStatement()) parentPath.replaceWith(t.returnStatement(node));
      else if (parentPath.isLogicalExpression() && parentPath.parentPath.isExpressionStatement()) {
        const { left, operator } = parentPath.node;
        parentPath.parentPath.replaceWith(t.ifStatement(operator === '&&' ? left : t.unaryExpression('!', left), t.returnStatement(node)));
      }
    },
  });
}

/** Puts `leaves` around the components that redirect while they render. */
export function holdRedirects(ctx: NativeContext): void {
  const held = found.get(ctx)?.held;
  if (!held?.size) return;
  const taken = namesIn(ctx.ast);
  const free = (wanted: string): string => {
    let name = wanted;
    for (let i = 2; taken.has(name); i++) name = `${wanted}${i}`;
    taken.add(name);
    return name;
  };
  wrapComponents(ctx.ast, held, () => t.identifier(ctx.helper('lib-next-redirect', 'leaves')), free);
}
