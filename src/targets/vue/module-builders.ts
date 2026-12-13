import * as t from '@babel/types';
import type { ComponentIR, ModuleIR, TNode } from '../../ir/model.js';
import type { TypeOracle } from '../../ir/oracle.js';
import { writeMarkup } from './render-fn/h.js';
import { isUiSdkPartTag } from '../../ir/ui-sdk.js';

/**
 * Module functions that build elements in statements (`function marked(text, ranges)` pushing strings and `<mark>`s
 * into a list it returns), as Vue render-function code: the function stays as React wrote it with each element an
 * `h()` call, so every call builds new VNodes (none is mounted twice), and a template renders the call where React
 * rendered it as a child, through `markupNodes` (one VNode for `<component :is>`: text, elements or a list of them, as
 * React renders a child). The call runs while the component renders, as React's did.
 *
 * Only where every read is known: the function is not exported, every mention of it outside its own declaration is a
 * component template's child that is exactly a call of it (`{marked(item.label, ranges)}`) or a member of one
 * (`{wordNodes(text, 0, 'r').nodes}`); it reads no React value and
 * no module `let`, writes only its own locals (and its parameters themselves), and calls no module function that is not
 * effect-free by the same rule; each element has an exact `h()` form with no helper of the component's. Anything else
 * keeps its module-jsx error.
 */
export interface ElementBuilders {
  /** the function statements as written for Vue, by the original statement */
  statements: Map<t.Statement, t.Statement>;
  /** the template child nodes that render a call of one (TNode `expr`) */
  sites: Set<object>;
}

/** The template child nodes `markupNodes` renders, as the Vue template finds them. */
const SITES = new WeakSet<object>();

/** Per source file: the module functions taken as element builders (every mention of each is a site). */
const TAKEN = new Map<string, Set<string>>();

/**
 * The template child renders a call of a module function that builds elements (see planElementBuilders). A copy of a
 * site (a private component's markup written in place in another's) is the same call: every mention of a taken
 * function is such a call, so the name says it.
 */
export function buildsModuleElements(node: object, file?: string): boolean {
  if (SITES.has(node)) return true;
  const names = file ? TAKEN.get(file) : undefined;
  if (!names || Reflect.get(node, 'type') !== 'expr') return false;
  const e: unknown = Reflect.get(node, 'expr');
  let x: t.Node | null = t.isNode(e) ? e : null;
  while (t.isParenthesizedExpression(x) || t.isTSAsExpression(x)) x = x.expression;
  if (t.isMemberExpression(x) && !x.computed && t.isIdentifier(x.property) && t.isCallExpression(x.object)) x = x.object;
  return t.isCallExpression(x) && t.isIdentifier(x.callee) && names.has(x.callee.name);
}

export const MARKUP_NODES_SOURCE = [
  '/** What a module function returns (text, elements or a list of them) as React renders a child: one VNode for `:is`. */',
  'function markupNodes(value: VNodeChild): VNode {',
  '  return h(Fragment, null, [value]);',
  '}',
].join('\n');

function functionOf(s: t.Statement): { name: string; fn: t.Function } | null {
  if (t.isFunctionDeclaration(s) && s.id) return { name: s.id.name, fn: s };
  if (t.isVariableDeclaration(s) && s.kind === 'const' && s.declarations.length === 1) {
    const d = s.declarations[0];
    let init = d?.init;
    while (init && (t.isTSAsExpression(init) || t.isTSSatisfiesExpression(init) || t.isParenthesizedExpression(init))) init = init.expression;
    if (d && t.isIdentifier(d.id) && (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))) return { name: d.id.name, fn: init };
  }
  return null;
}

function containsJsx(node: t.Node): boolean {
  let found = false;
  t.traverseFast(node, (n) => {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) found = true;
  });
  return found;
}

/** The function writes only its own locals and its parameters themselves, reads no module `let`, calls no unsafe module function. */
function effectFree(fn: t.Function, mutable: ReadonlySet<string>, unsafe: ReadonlySet<string>): boolean {
  const params = new Set(fn.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p))));
  const own = new Set<string>();
  t.traverseFast(fn.body, (n) => {
    if (t.isVariableDeclarator(n) || t.isFunction(n) || t.isCatchClause(n)) {
      const ids = t.isVariableDeclarator(n) ? [n.id] : t.isFunction(n) ? n.params : n.param ? [n.param] : [];
      for (const id of ids) for (const name of Object.keys(t.getBindingIdentifiers(id))) own.add(name);
    }
  });
  const root = (e: t.Node): { name: string; member: boolean } | null => {
    let cur: t.Node = e;
    let member = false;
    while (t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur)) {
      cur = cur.object;
      member = true;
    }
    return t.isIdentifier(cur) ? { name: cur.name, member } : null;
  };
  let ok = !fn.async && !fn.generator;
  t.traverseFast(fn.body, (n) => {
    if (!ok) return;
    if (t.isAssignmentExpression(n) || t.isUpdateExpression(n)) {
      const target = root(t.isAssignmentExpression(n) ? n.left : n.argument);
      if (!target || !(own.has(target.name) || (params.has(target.name) && !target.member))) ok = false;
    } else if (t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isUnaryExpression(n, { operator: 'delete' })) ok = false;
    else if (t.isIdentifier(n) && mutable.has(n.name) && !own.has(n.name) && !params.has(n.name)) ok = false;
    else if ((t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n)) && t.isIdentifier(n.callee) && unsafe.has(n.callee.name)) ok = false;
  });
  return ok;
}

/** Every identifier named `name` under `value` (IR objects walked through), except the nodes in `allowed`. */
function mentions(value: unknown, name: string, allowed: ReadonlySet<t.Node>, seen: WeakSet<object>): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) return false;
  seen.add(value);
  if (t.isNode(value)) {
    let found = false;
    t.traverseFast(value, (n) => {
      if (t.isIdentifier(n) && n.name === name && !allowed.has(n)) found = true;
    });
    return found;
  }
  if (value instanceof Map) return [...value.values()].some((v) => mentions(v, name, allowed, seen));
  if (value instanceof Set) return [...value].some((v) => mentions(v, name, allowed, seen));
  return Object.values(value).some((v) => mentions(v, name, allowed, seen));
}

/** The template `expr` nodes whose expression is exactly a call of one of `names`, with the callee nodes. */
function callSites(root: TNode, names: ReadonlySet<string>, out: { node: object; callee: t.Identifier; name: string }[]): void {
  const visit = (value: unknown, seen: WeakSet<object>): void => {
    if (typeof value !== 'object' || value === null || seen.has(value) || t.isNode(value)) return;
    seen.add(value);
    if (Array.isArray(value)) return value.forEach((v) => visit(v, seen));
    if (Reflect.get(value, 'type') === 'expr') {
      const e: unknown = Reflect.get(value, 'expr');
      let x: t.Node | null = t.isNode(e) ? e : null;
      while (t.isParenthesizedExpression(x) || t.isTSAsExpression(x)) x = x.expression;
      // a member of what it returns (`{wordNodes(text, 0, 'r').nodes}`, of `return { nodes, next }`) renders that member
      if (t.isMemberExpression(x) && !x.computed && t.isIdentifier(x.property) && t.isCallExpression(x.object)) x = x.object;
      if (t.isCallExpression(x) && t.isIdentifier(x.callee) && names.has(x.callee.name)) out.push({ node: value, callee: x.callee, name: x.callee.name });
    }
    for (const v of Object.values(value)) visit(v, seen);
  };
  visit(root, new WeakSet());
}

/** React's markup types in the function: VNode types (`ReactNode` is `VNodeChild`, an element `VNode`). */
function vnodeTypes(node: t.Node, used: Set<string>): void {
  t.traverseFast(node, (n) => {
    if (!t.isTSTypeReference(n)) return;
    const ref = n.typeName;
    const last = t.isIdentifier(ref) ? ref.name : t.isTSQualifiedName(ref) ? ref.right.name : '';
    const vue = last === 'ReactNode' ? 'VNodeChild' : last === 'ReactElement' || (last === 'Element' && t.isTSQualifiedName(ref) && t.isIdentifier(ref.left, { name: 'JSX' })) ? 'VNode' : null;
    if (!vue) return;
    n.typeName = t.identifier(vue);
    n.typeParameters = null;
    used.add(vue);
  });
}

const mayBeElement = (kind: { element: boolean; unknown: boolean }): boolean => kind.element || kind.unknown;

export function planElementBuilders(
  mod: ModuleIR,
  reactNames: ReadonlySet<string>,
  mutable: ReadonlySet<string>,
  moduleH: boolean,
  oracle: TypeOracle | null | undefined,
  file: string,
): (ElementBuilders & { types: Set<string> }) | null {
  TAKEN.delete(file);
  if (moduleH || !mod.components.length) return null;
  const fns = new Map<string, { stmt: t.Statement; fn: t.Function }>();
  for (const s of mod.moduleBody) {
    const found = functionOf(s);
    if (found) fns.set(found.name, { stmt: s, fn: found.fn });
  }
  // module functions with effects (by the same rule), each with those that call them
  const unsafe = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, { fn }] of fns) {
      if (unsafe.has(name) || effectFree(fn, mutable, unsafe)) continue;
      unsafe.add(name);
      grew = true;
    }
  }
  const candidates = new Map<string, { stmt: t.Statement; fn: t.Function }>();
  for (const [name, f] of fns) {
    if (!containsJsx(f.fn) || unsafe.has(name) || mod.exportedNames.has(name)) continue;
    // React's own values (`Children`, `cloneElement`) have no counterpart here
    // (types do not count: `ReactNode` is written as Vue's type)
    let readsReact = false;
    let ownH = false;
    const visit = (n: t.Node): void => {
      if (n.type.startsWith('TS')) return;
      if (t.isIdentifier(n) && reactNames.has(n.name)) readsReact = true;
      if (t.isIdentifier(n, { name: 'h' })) ownH = true;
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters' || key === 'typeArguments') continue;
        const child: unknown = Reflect.get(n, key);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
      }
    };
    visit(f.fn);
    if (!readsReact && !ownH) candidates.set(name, f);
  }
  if (!candidates.size) return null;
  const names = new Set(candidates.keys());
  const sites: { node: object; callee: t.Identifier; name: string; comp: ComponentIR }[] = [];
  for (const comp of mod.components) {
    const found: { node: object; callee: t.Identifier; name: string }[] = [];
    callSites(comp.template, names, found);
    for (const fr of comp.fragments) callSites(fr.template, names, found);
    sites.push(...found.map((s) => ({ ...s, comp })));
  }
  const statements = new Map<t.Statement, t.Statement>();
  const taken = new Set<object>();
  const types = new Set<string>();
  for (const [name, { stmt }] of candidates) {
    const own = sites.filter((s) => s.name === name);
    if (!own.length) continue;
    const allowed = new Set<t.Node>(own.map((s) => s.callee));
    // mentioned anywhere else: module code, hooks, a component's script, a prop's data, kept code
    const elsewhere =
      mod.moduleBody.some((s) => s !== stmt && mentions(s, name, allowed, new WeakSet())) ||
      mentions(mod.hooks, name, allowed, new WeakSet()) ||
      mentions(mod.markupValues ?? [], name, allowed, new WeakSet()) ||
      mod.components.some((c) => mentions([c.items, c.props, c.keptMarkup ?? [], c.provides, c.markupValues ?? [], c.template, c.fragments], name, allowed, new WeakSet()));
    if (elsewhere) continue;
    // each element an exact h() form, with nothing of a component's (refs, slots, helpers)
    let refused = false;
    const imports: [string, string][] = [];
    const written = writeMarkup(t.cloneNode(stmt, true), {
      refKind: () => null,
      isMotion: (n) => mod.motionNames.has(n),
      isMotionValue: () => false,
      tagProblem: (tag) => {
        const base = tag.split('.')[0] ?? tag;
        if (mod.components.some((c) => c.name === base) || mod.contexts.some((c) => c.name === base)) return 'is a component of this file (rendered by its template, not passed to h() from module code)';
        return null;
      },
      markupProp: () => null,
      uiSdkPart: (tag) => isUiSdkPartTag(mod ?? null, tag),
      use: (source, n) => void imports.push([source, n]),
      helper: () => {
        refused = true;
      },
      markupChild: (e) => {
        // a child value React's types say may be an element (markup held as a value) needs a helper: not taken
        const leaves = (x: t.Expression): t.Expression[] => {
          const v = t.isParenthesizedExpression(x) ? x.expression : x;
          if (t.isLogicalExpression(v)) return [...leaves(v.left), ...leaves(v.right)];
          if (t.isConditionalExpression(v)) return [...leaves(v.consequent), ...leaves(v.alternate)];
          return [v];
        };
        if (leaves(e).some((v) => !t.isJSXElement(v) && !t.isJSXFragment(v) && !t.isStringLiteral(v) && !t.isNumericLiteral(v) && !t.isTemplateLiteral(v) && (!v.loc || !oracle || mayBeElement(oracle.elementKind(file, v.loc))))) refused = true;
        return false;
      },
      reactApi: () => null,
      childrenNodes: () => null,
      warn: () => {
        refused = true;
      },
      refuse: () => {
        refused = true;
      },
    });
    if (!written || refused || containsJsx(written) || imports.some(([source, n]) => source !== 'vue' || n !== 'h')) continue;
    vnodeTypes(written, types);
    statements.set(stmt, written);
    for (const s of own) taken.add(s.node);
  }
  if (!statements.size) return null;
  for (const s of taken) SITES.add(s);
  TAKEN.set(file, new Set([...statements.keys()].flatMap((s) => {
    const f = functionOf(s);
    return f ? [f.name] : [];
  })));
  return { statements, sites: taken, types };
}
