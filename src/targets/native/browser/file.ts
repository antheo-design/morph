import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { capability, type CapabilityId } from '../machine/capabilities.js';
import type { NativeContext } from '../plan.js';
import { namesIn } from '../tree.js';

/** The function a component or hook is, around a place in it, and whether that place runs while it renders. */
export interface Owner {
  fn: NodePath<t.Function>;
  name: string | null;
  rendering: boolean;
}

/** Calls that run the function they are given while the component renders. */
const AT_RENDER = /^(?:useState|useReducer|useMemo|map|flatMap|filter|some|every|find|findIndex|reduce|forEach|from|sort)$/;
const WRAPPERS = /^(?:memo|forwardRef)$/;

const calleeName = (node: t.Node): string => (t.isIdentifier(node) ? node.name : t.isMemberExpression(node) && t.isIdentifier(node.property) ? node.property.name : '');

export function functionName(fn: NodePath<t.Function>): string | null {
  const { node } = fn;
  if ((t.isFunctionDeclaration(node) || t.isFunctionExpression(node)) && node.id) return node.id.name;
  let at: NodePath = fn;
  while (at.parentPath?.isCallExpression() && WRAPPERS.test(calleeName(at.parentPath.node.callee))) at = at.parentPath;
  const parent = at.parentPath;
  if (parent?.isVariableDeclarator() && t.isIdentifier(parent.node.id)) return parent.node.id.name;
  return parent?.isExportDefaultDeclaration() ? 'default' : null;
}

export const isComponentName = (name: string | null): boolean => name === 'default' || /^[A-Z]/.test(name ?? '');
export const isHookName = (name: string | null): boolean => /^use[A-Z0-9]/.test(name ?? '');

export function ownerOf(path: NodePath): Owner | null {
  let rendering = true;
  for (let fn = path.getFunctionParent(); fn; fn = fn.getFunctionParent()) {
    const name = functionName(fn);
    if (isComponentName(name) || isHookName(name)) return { fn, name, rendering };
    const call = fn.parentPath;
    const invoked = call?.isCallExpression() && (fn.key === 'callee' || AT_RENDER.test(calleeName(call.node.callee)));
    if (!invoked) rendering = false;
  }
  return null;
}

/** What the browser pass keeps of one file while it rewrites it. */
export class BrowserFile {
  private readonly taken: Set<string>;
  private readonly hooks = new Map<t.Node, Map<string, string>>();
  private readonly said = new Set<string>();

  constructor(readonly ctx: NativeContext) {
    this.taken = namesIn(ctx.ast);
  }

  /** The local name of what does a capability, imported. */
  use(id: CapabilityId, options: { type?: boolean } = {}): string {
    const row = capability(this.ctx.machine, id);
    if ('helper' in row.from) return this.ctx.helper(row.from.helper, row.name, options);
    const last = row.from.package.replace(/^expo-/, '');
    return this.ctx.use(row.from.package, row.name, { ...options, ...(row.name === '*' ? { as: last.charAt(0).toUpperCase() + last.slice(1) } : {}) });
  }

  free(wanted: string): string {
    let name = wanted;
    for (let i = 2; this.taken.has(name); i++) name = `${wanted}${i}`;
    this.taken.add(name);
    return name;
  }

  /**
   * A variable at the top of a component or hook, made once for each `key`: `make` is given its name and returns the
   * statement that declares it.
   */
  atTop(owner: Owner, key: string, wanted: string, make: (name: string) => t.Statement): string {
    const start = owner.fn.node.start;
    if (start === null || start === undefined) throw new Error('only a function of the source takes a hook');
    let made = this.hooks.get(owner.fn.node);
    if (!made) this.hooks.set(owner.fn.node, (made = new Map()));
    let name = made.get(key);
    if (name === undefined) {
      made.set(key, (name = wanted ? this.free(wanted) : ''));
      const list = this.ctx.prelude.component.get(start) ?? [];
      list.push(make(name));
      this.ctx.prelude.component.set(start, list);
    }
    return name;
  }

  /** A message once for a file, at the first place it is about. */
  say(code: string, severity: 'info' | 'warning' | 'error', message: string, node?: t.Node | null): void {
    const key = `${code} ${message}`;
    if (this.said.has(key)) return;
    this.said.add(key);
    this.ctx.report(code, severity, message, node);
  }
}

export const call = (callee: string | t.Expression, ...args: (t.Expression | t.SpreadElement)[]): t.CallExpression => t.callExpression(typeof callee === 'string' ? t.identifier(callee) : callee, args);
export const member = (object: string | t.Expression, property: string): t.MemberExpression => t.memberExpression(typeof object === 'string' ? t.identifier(object) : object, t.identifier(property));
export const constant = (name: string, value: t.Expression): t.VariableDeclaration => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), value)]);
