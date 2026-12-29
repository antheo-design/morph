import * as t from '@babel/types';
import { childAt, setChildAt } from '../../ir/walk.js';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, TNode } from '../../ir/model.js';
import { patternNames } from '../../ir/lower.js';
import { fold, settle } from './fragments.js';

/**
 * Small private components (props in, markup out, nothing of their own to keep) need no file of their own: Svelte
 * prints them as snippets and Vue writes their markup where they are used. This module decides which ones qualify and
 * expands a use into the component's markup with its props replaced by what the caller passes.
 */

/** One place a template renders a component of the same file. */
export interface RenderSite {
  host: ComponentIR;
  element: ElementNode;
  /** names a loop around the element declares (they shadow the host's bindings) */
  loopNames: Set<string>;
}

/** Every element of the module's templates that renders one of its own components, keyed by that component. */
export function renderSites(mod: ModuleIR): Map<string, RenderSite[]> {
  const own = new Set(mod.components.map((c) => c.name));
  const out = new Map<string, RenderSite[]>();
  for (const host of mod.components) {
    const walk = (n: TNode, loopNames: Set<string>): void => {
      switch (n.type) {
        case 'element':
          if (n.component && own.has(n.tag)) {
            const list = out.get(n.tag) ?? [];
            list.push({ host, element: n, loopNames });
            out.set(n.tag, list);
          }
          for (const a of n.attrs) {
            if (a.kind !== 'slotProp') continue;
            // a render prop's parameters are names of its markup, as a loop's are
            const inner = a.render ? new Set([...loopNames, ...a.render.params.flatMap((p) => patternNames(p))]) : loopNames;
            a.children.forEach((c) => walk(c, inner));
          }
          n.children.forEach((c) => walk(c, loopNames));
          return;
        case 'if':
          for (const b of n.branches) b.children.forEach((c) => walk(c, loopNames));
          return;
        case 'for': {
          const inner = new Set([...loopNames, ...(n.item ? patternNames(n.item) : []), ...(n.index ? [n.index] : []), ...n.locals.flatMap((l) => l.declarations.flatMap((d) => patternNames(d.id)))]);
          n.children.forEach((c) => walk(c, inner));
          return;
        }
        case 'slot':
          n.fallback.forEach((c) => walk(c, loopNames));
          return;
        case 'fragment':
        case 'keyed':
        case 'presence':
          n.children.forEach((c) => walk(c, loopNames));
          return;
        default:
          return;
      }
    };
    walk(host.template, new Set());
  }
  return out;
}

/** Every Babel node held anywhere in a TNode tree (attribute values, tests, keys, loop parts). */
export function templateExpressions(n: TNode, into: t.Node[] = []): t.Node[] {
  switch (n.type) {
    case 'expr':
      into.push(n.expr);
      break;
    case 'element':
      for (const a of [...n.attrs, ...(n.slotted ?? [])]) {
        if (a.kind === 'expr' || a.kind === 'spread' || a.kind === 'ref' || a.kind === 'style' || a.kind === 'html') into.push(a.expr);
        else if (a.kind === 'event') into.push(a.handler);
        else if (a.kind === 'slotProp') {
          if (a.when) into.push(a.when);
          a.children.forEach((c) => templateExpressions(c, into));
        }
      }
      if (n.motion) into.push(...Object.values(n.motion));
      if (n.portal) into.push(n.portal);
      if (n.asChild) into.push(n.asChild);
      n.children.forEach((c) => templateExpressions(c, into));
      break;
    case 'if':
      for (const b of n.branches) {
        if (b.test) into.push(b.test);
        b.children.forEach((c) => templateExpressions(c, into));
      }
      break;
    case 'for':
      into.push(n.iterable, ...n.locals);
      if (n.key) into.push(n.key);
      n.children.forEach((c) => templateExpressions(c, into));
      break;
    case 'slot':
      if (n.args) into.push(...n.args);
      n.fallback.forEach((c) => templateExpressions(c, into));
      break;
    case 'keyed':
      into.push(n.key);
      n.children.forEach((c) => templateExpressions(c, into));
      break;
    case 'presence':
      for (const a of n.attrs) if (a.kind === 'expr' || a.kind === 'spread' || a.kind === 'style') into.push(a.expr);
      n.children.forEach((c) => templateExpressions(c, into));
      break;
    case 'render':
      into.push(...n.args);
      break;
    case 'fragment':
      n.children.forEach((c) => templateExpressions(c, into));
      break;
    default:
      break;
  }
  return into;
}

function identifierNames(nodes: t.Node[]): Set<string> {
  const out = new Set<string>();
  for (const node of nodes) {
    t.traverseFast(node, (n) => {
      if (t.isIdentifier(n)) out.add(n.name);
    });
  }
  return out;
}

/** Names a template's loops declare. */
function loopNamesIn(n: TNode, into: Set<string> = new Set()): Set<string> {
  if (n.type === 'for') {
    for (const name of n.item ? patternNames(n.item) : []) into.add(name);
    if (n.index) into.add(n.index);
    for (const l of n.locals) for (const d of l.declarations) for (const name of patternNames(d.id)) into.add(name);
  }
  const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
  if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach((c) => loopNamesIn(c, into));
  kids.forEach((c) => loopNamesIn(c, into));
  return into;
}

function hasNode(n: TNode, test: (n: TNode) => boolean): boolean {
  if (test(n)) return true;
  const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
  if (n.type === 'element' && n.attrs.some((a) => a.kind === 'slotProp' && a.children.some((c) => hasNode(c, test)))) return true;
  return kids.some((c) => hasNode(c, test));
}

/** How many nodes a template prints (a rough size, to keep Vue from copying big markup into several places). */
export function templateSize(n: TNode): number {
  let count = 0;
  hasNode(n, () => {
    count++;
    return false;
  });
  return count;
}

/**
 * Props in, markup out: no state, refs, effects, hooks or statements, and nothing the markup could not take inline.
 * `isContext` says whether a name is a context the file declares (`<Theme value>`, `<Theme.Provider value>` provide it).
 */
export function isPureComponent(comp: ComponentIR, isContext: (name: string) => boolean = () => false): boolean {
  // a fragment belongs to its component's own markup
  if (comp.propsStyle === 'object' || comp.rest || comp.forwardRef || comp.fragments.length) return false;
  for (const item of comp.items) {
    if (item.kind === 'derived' && t.isIdentifier(item.id)) continue;
    if (item.kind === 'function') continue;
    return false;
  }
  // a ref the caller passes in (`ref={inputRef}` with `inputRef` a prop) lands on the caller's own ref once written in place
  const foreignRef = (a: AttrNode): boolean => a.kind === 'ref' && !(t.isIdentifier(a.expr) && comp.props.some((p) => p.local === (a.expr as t.Identifier).name));
  // a context provider provides from its own component instance: written in place, it would provide from the caller's.
  // A context imported from another file is known once the emitter links the providers (see keepProvidersFiled).
  const provider = (n: ElementNode): boolean => n.component && isContext(n.tag.endsWith('.Provider') ? n.tag.slice(0, -'.Provider'.length) : n.tag);
  if (comp.provides.length) return false;
  // a render prop it calls (`{actions(chosen)}`) is filled by its caller's function: a component of its own
  if (hasNode(comp.template, (n) => n.type === 'slot' && !!n.args)) return false;
  return !hasNode(comp.template, (n) => n.type === 'unconverted' || (n.type === 'element' && ((n.component && comp.bindings.has(n.tag)) || n.attrs.some(foreignRef) || provider(n))));
}

/** Whether the markup places a ref the caller passes (a snippet would receive the element, not the caller's ref). */
export function takesRef(comp: ComponentIR): boolean {
  return hasNode(comp.template, (n) => n.type === 'element' && n.attrs.some((a) => a.kind === 'ref'));
}

/** The prop key a call-site attribute sets (component attributes are lowered with `class` and React event names). */
function attrKey(a: AttrNode): string | null {
  switch (a.kind) {
    case 'static':
    case 'expr':
    case 'bool':
      return a.name === 'class' ? 'className' : a.name;
    case 'event':
      return a.react;
    case 'style':
      return 'style';
    case 'slotProp':
      return a.name;
    default:
      return null;
  }
}

/** Whether a component is referenced as a value anywhere (passed, stored, compared): then it needs a real component. */
function referencedAsValue(mod: ModuleIR, name: string): boolean {
  const nodes: t.Node[] = [...mod.moduleBody];
  for (const c of [...mod.components, ...mod.hooks]) {
    for (const item of c.items) {
      for (const v of Object.values(item)) {
        if (v && typeof v === 'object' && 'type' in (v as object)) nodes.push(v as t.Node);
        else if (Array.isArray(v)) for (const x of v) if (x && typeof x === 'object' && 'type' in x) nodes.push(x as t.Node);
      }
    }
  }
  for (const c of mod.components) nodes.push(...templateExpressions(c.template));
  return identifierNames(nodes).has(name);
}

export type InlineMode = 'vue' | 'svelte';

/**
 * The private components of a module that get no file: pure, used only as elements, never recursively, and safe to
 * place in every host (their free names mean the same there, and no loop of theirs captures a name the caller passes).
 * Vue copies markup, so a component used in several places must also be small.
 */
export function inlinedComponents(mod: ModuleIR, mode: InlineMode, isPrivate: (c: ComponentIR) => boolean, contextNamed?: (name: string) => boolean): Set<string> {
  const sites = renderSites(mod);
  const byName = new Map(mod.components.map((c) => [c.name, c]));
  // the contexts the file declares, and (when the caller can resolve them) the ones it imports
  const isContext = (name: string): boolean => mod.contexts.some((c) => c.name === name) || !!contextNamed?.(name);
  const candidates = new Set(mod.components.filter((c) => isPrivate(c) && isPureComponent(c, isContext)).map((c) => c.name));
  // a component that renders itself, directly or through others, cannot be written out in place
  const rendersOf = (name: string): string[] => [...sites.entries()].filter(([, list]) => list.some((s) => s.host.name === name)).map(([rendered]) => rendered);
  const reaches = (from: string, target: string, seen = new Set<string>()): boolean => {
    for (const next of rendersOf(from)) {
      if (next === target) return true;
      if (!seen.has(next)) {
        seen.add(next);
        if (reaches(next, target, seen)) return true;
      }
    }
    return false;
  };
  // a render helper that renders itself (a tree) is drawn as code, with h() on Vue and as template-bank values on Angular
  // (whose layout takes this mode too): a component it renders keeps a component of its own, which that code can render
  const inTrees = new Set<string>();
  if (mode === 'vue') {
    const visit = (n: TNode): void => {
      if (n.type === 'element') {
        if (n.component) inTrees.add(n.tag);
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(visit);
        n.children.forEach(visit);
      } else if (n.type === 'if') for (const b of n.branches) b.children.forEach(visit);
      else if (n.type === 'slot') n.fallback.forEach(visit);
      else if (n.type === 'for' || n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') n.children.forEach(visit);
    };
    for (const c of mod.components) for (const f of c.fragments) if (f.recursive) visit(f.template);
  }
  const out = new Set<string>();
  for (const name of candidates) {
    const comp = byName.get(name);
    const list = sites.get(name) ?? [];
    if (!comp || !list.length || inTrees.has(name) || reaches(name, name) || referencedAsValue(mod, name)) continue;
    const ownLoops = loopNamesIn(comp.template);
    const safe = list.every((site) => {
      if (site.element.attrs.some((a) => a.kind === 'spread' || a.kind === 'ref' || a.kind === 'html')) return false;
      // markup passed only while a test holds, or a render function: the component tests and calls the prop itself
      if (site.element.attrs.some((a) => a.kind === 'slotProp' && (a.when || a.render))) return false;
      // the component's free names must resolve to the same module names inside the host
      for (const free of comp.moduleNames) if (site.host.bindings.has(free) || site.loopNames.has(free)) return false;
      // a loop of the component must not capture a name the caller's values read
      const passed = identifierNames(site.element.attrs.flatMap((a) => (a.kind === 'expr' || a.kind === 'style' ? [a.expr] : a.kind === 'event' ? [a.handler] : [])));
      for (const n of ownLoops) if (passed.has(n)) return false;
      return true;
    });
    if (!safe) continue;
    // a snippet's parameters are written with the component's types, and it has no type parameters to name (`options: T[]`)
    if (mode === 'svelte' && comp.typeParams) continue;
    if (mode === 'vue' && list.length > 1 && templateSize(comp.template) > 12) continue;
    out.add(name);
  }
  return out;
}

/** Whether a use passes markup (children or an element-valued prop), which a Svelte snippet call cannot take inline. */
export function passesMarkup(site: ElementNode): boolean {
  return site.children.length > 0 || site.attrs.some((a) => a.kind === 'slotProp');
}

/** A deep clone that keeps the host's identifier → binding links (the rewriter finds bindings by node identity). */
export function cloneKeeping<T extends t.Node>(node: T, refs: WeakMap<t.Node, string>): T {
  const copy = t.cloneNode(node, true);
  const pair = (a: t.Node, b: t.Node): void => {
    const name = refs.get(a);
    if (name) refs.set(b, name);
    for (const key of t.VISITOR_KEYS[a.type] ?? []) {
      const va = childAt(a, key);
      const vb = childAt(b, key);
      if (Array.isArray(va) && Array.isArray(vb)) {
        va.forEach((x, i) => {
          const y: unknown = vb[i];
          if (x && y && typeof x === 'object' && typeof y === 'object' && 'type' in x && 'type' in y) pair(x as t.Node, y as t.Node);
        });
      } else if (va && vb && typeof va === 'object' && typeof vb === 'object' && 'type' in va && 'type' in vb) pair(va as t.Node, vb as t.Node);
    }
  };
  pair(node, copy);
  return copy;
}

/** Replaces free uses of mapped names with copies of their values (nested functions that re-declare a name keep it). */
export function substitute<T extends t.Node>(node: T, map: Map<string, t.Expression>, refs: WeakMap<t.Node, string>): T {
  const root = cloneKeeping(node, refs);
  if (!map.size) return root;
  const visit = (n: t.Node, parent: t.Node | null, shadow: Set<string>): t.Node => {
    if (t.isIdentifier(n)) {
      const replacement = map.get(n.name);
      if (!replacement || shadow.has(n.name)) return n;
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return n;
      if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) {
        if (parent.shorthand) parent.shorthand = false;
        return n;
      }
      if (parent && t.isObjectProperty(parent) && parent.value === n) parent.shorthand = false;
      return cloneKeeping(replacement, refs);
    }
    let inner = shadow;
    if (t.isFunction(n)) {
      inner = new Set(shadow);
      for (const p of n.params) for (const name of Object.keys(t.getBindingIdentifiers(p, false))) inner.add(name);
      if (t.isBlockStatement(n.body)) for (const s of n.body.body) for (const name of Object.keys(t.getOuterBindingIdentifiers(s))) inner.add(name);
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value = childAt(n, key);
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const child: unknown = value[i];
          if (child && typeof child === 'object' && 'type' in child) value[i] = visit(child as t.Node, n, inner);
        }
      } else if (value && typeof value === 'object' && 'type' in value) setChildAt(n, key, visit(value as t.Node, n, inner));
    }
    return (t.isCallExpression(n) && calledInPlace(n, refs)) || n;
  };
  return visit(root, null, new Set()) as T;
}

/** What is asked for again at no cost and with the same answer. */
const isPlainRead = (e: t.Node): boolean => t.isIdentifier(e) || (t.isLiteral(e) && !t.isTemplateLiteral(e)) || (t.isMemberExpression(e) && !e.computed && isPlainRead(e.object));

/** `(s => s.id)(size)`, which is what a call of a function prop became, as `size.id`. */
function calledInPlace(call: t.CallExpression, refs: WeakMap<t.Node, string>): t.Expression | null {
  const fn = t.isParenthesizedExpression(call.callee) ? call.callee.expression : call.callee;
  if (!t.isArrowFunctionExpression(fn) || fn.async || !t.isExpression(fn.body) || !fn.params.every((p) => t.isIdentifier(p)) || !call.arguments.every(isPlainRead)) return null;
  return substitute(fn.body, new Map(fn.params.map((p, i) => [(p as t.Identifier).name, (call.arguments[i] as t.Expression | undefined) ?? t.identifier('undefined')])), refs);
}

/** A component's function item as an expression (`function f() {}` becomes an arrow, which is how a template holds it). */
function functionValue(node: t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression): t.Expression {
  if (!t.isFunctionDeclaration(node)) return node;
  const arrow = t.arrowFunctionExpression(node.params, node.body, node.async);
  arrow.returnType = node.returnType ?? null;
  return arrow;
}

/** The values a use passes, by prop key: expressions, and markup for element-valued props. */
function passedValues(site: ElementNode): { values: Map<string, t.Expression>; markup: Map<string, { children: TNode[]; when: t.Expression | null }> } {
  const values = new Map<string, t.Expression>();
  const markup = new Map<string, { children: TNode[]; when: t.Expression | null }>();
  for (const a of site.attrs) {
    const key = attrKey(a);
    if (!key) continue;
    if (a.kind === 'static') values.set(key, t.stringLiteral(a.value));
    else if (a.kind === 'bool') values.set(key, t.booleanLiteral(true));
    else if (a.kind === 'expr' || a.kind === 'style') values.set(key, a.expr);
    else if (a.kind === 'event') values.set(key, a.handler);
    else if (a.kind === 'slotProp') markup.set(key, { children: a.children, when: a.when ?? null });
  }
  return { values, markup };
}

/** The snippet-call argument for a use: `{ checked: row.done, size: 14 }`, keyed by the component's prop keys. */
export function snippetArgument(site: ElementNode, comp: ComponentIR): t.ObjectExpression {
  const { values } = passedValues(site);
  const props: t.ObjectProperty[] = [];
  for (const p of comp.props) {
    const value = values.get(p.key);
    if (!value || p.kind === 'children') continue;
    const key = /^[A-Za-z_$][\w$]*$/.test(p.key) ? t.identifier(p.key) : t.stringLiteral(p.key);
    props.push(t.objectProperty(key, value, false, t.isIdentifier(key) && t.isIdentifier(value) && value.name === key.name));
  }
  return t.objectExpression(props);
}

/** What React's checker says an expression of the source is; null when it does not know. */
export type TypeOf = (e: t.Expression) => t.TSType | null;

const holds = (type: t.TSType, is: (part: t.TSType) => boolean): boolean => (t.isTSUnionType(type) ? type.types.some((x) => holds(x, is)) : t.isTSParenthesizedType(type) ? holds(type.typeAnnotation, is) : is(type));
const isOpen = (type: t.TSType): boolean => t.isTSUnknownKeyword(type) || t.isTSAnyKeyword(type);

/** A value a prop is given, where it may turn out to be undefined with the prop's default in its place: `on ? 'q' : undefined`. */
function orItsDefault(value: t.Expression, fallback: () => t.Expression, refs: WeakMap<t.Node, string>, typeOf: TypeOf): t.Expression {
  const e = t.isParenthesizedExpression(value) ? value.expression : value;
  if (t.isIdentifier(e, { name: 'undefined' })) return fallback();
  if (t.isConditionalExpression(e)) {
    const [yes, no] = [orItsDefault(e.consequent, fallback, refs, typeOf), orItsDefault(e.alternate, fallback, refs, typeOf)];
    return yes === e.consequent && no === e.alternate ? value : t.conditionalExpression(e.test, yes, no);
  }
  // (what is written out is a value)
  if (t.isLiteral(e) || t.isFunction(e) || t.isObjectExpression(e) || t.isArrayExpression(e) || t.isBinaryExpression(e) || t.isNewExpression(e) || (t.isUnaryExpression(e) && e.operator !== 'void')) return value;
  const type = typeOf(e);
  if (!type || !holds(type, (x) => t.isTSUndefinedKeyword(x) || isOpen(x))) return value;
  // (null is a value a caller may give: `??` would take it for nothing)
  if (!holds(type, (x) => t.isTSNullKeyword(x) || isOpen(x))) return t.logicalExpression('??', value, fallback());
  return t.conditionalExpression(t.binaryExpression('===', cloneKeeping(e, refs), t.identifier('undefined')), fallback(), value);
}

/**
 * The markup of `comp` as written at `site`: each prop replaced by the value passed (or its default), derived values
 * and functions by their definitions, children and element-valued props by the caller's markup. Expressions keep the
 * host's binding links, so the host's rewriting (refs, setters) still applies to them.
 */
export function expandUse(site: ElementNode, comp: ComponentIR, hostRefs: WeakMap<t.Node, string>, typeOf: TypeOf): TNode[] {
  const { values, markup } = passedValues(site);
  const map = new Map<string, t.Expression>();
  const slots = new Map<string, TNode[]>();
  let asks = markup.size > 0;
  for (const p of comp.props) {
    if (p.kind === 'children') {
      const { children } = site;
      if (children.length) slots.set(p.local, children);
      // `children && <p>{children}</p>`, with `{on && <i/>}` between the tags
      const only = children.length === 1 && children[0]?.type === 'if' && children[0].branches.length === 1 ? children[0].branches[0]!.test : null;
      map.set(p.local, only ? t.conditionalExpression(cloneKeeping(only, hostRefs), t.booleanLiteral(true), t.identifier('undefined')) : children.length ? t.booleanLiteral(true) : t.identifier('undefined'));
      asks = true;
      continue;
    }
    const passed = values.get(p.key);
    const passedMarkup = markup.get(p.key);
    if (passedMarkup) {
      const { children, when } = passedMarkup;
      slots.set(p.local, when ? [{ type: 'if', branches: [{ test: when, children }] }] : children);
      // where the component asks whether it was given: it is there, or there while the caller's own test holds
      map.set(p.local, when ? t.conditionalExpression(cloneKeeping(when, hostRefs), t.booleanLiteral(true), t.identifier('undefined')) : t.booleanLiteral(true));
      continue;
    }
    if (passed) map.set(p.local, p.defaultValue ? orItsDefault(passed, () => substitute(p.defaultValue!, map, hostRefs), hostRefs, typeOf) : passed);
    else if (p.defaultValue) map.set(p.local, substitute(p.defaultValue, map, hostRefs));
    else map.set(p.local, t.identifier('undefined'));
  }
  for (const item of comp.items) {
    if (item.kind === 'derived' && t.isIdentifier(item.id)) map.set(item.id.name, substitute(item.init, map, hostRefs));
    else if (item.kind === 'function') map.set(item.name, substitute(functionValue(item.node), map, hostRefs));
  }
  const nodes = substituteTemplate(comp.template, map, hostRefs, slots);
  return asks ? nodes.flatMap(settle) : nodes;
}

/** Whether a value written out is a truthy one; null when it is not known here. */
function literalTruth(e: t.Expression): boolean | null {
  if (t.isBooleanLiteral(e) || t.isStringLiteral(e) || t.isNumericLiteral(e)) return !!e.value;
  return t.isNullLiteral(e) || t.isIdentifier(e, { name: 'undefined' }) ? false : null;
}

/**
 * A copy of a template with the free names in `map` replaced by their values (loop variables shadow them) and each slot
 * named in `slots` replaced by that markup (`own`: they stay the component's slots). Expressions keep the host's binding links.
 */
export function substituteTemplate(template: TNode, map: Map<string, t.Expression>, hostRefs: WeakMap<t.Node, string>, slots: Map<string, TNode[]> | 'own' = new Map()): TNode[] {
  const sub = <T extends t.Node>(node: T, m: Map<string, t.Expression>): T => substitute(node, m, hostRefs);
  const without = (m: Map<string, t.Expression>, names: string[]): Map<string, t.Expression> => {
    if (!names.some((n) => m.has(n))) return m;
    const copy = new Map(m);
    for (const n of names) copy.delete(n);
    return copy;
  };
  const attrs = (list: AttrNode[], m: Map<string, t.Expression>): AttrNode[] =>
    list.map((a): AttrNode => {
      switch (a.kind) {
        case 'expr':
          // a prop the caller did not pass is `undefined` here: what it decides is settled (`dark || undefined`)
          return { ...a, expr: fold(sub(a.expr, m)) };
        case 'spread':
        case 'ref':
        case 'style':
        case 'html':
          return { ...a, expr: sub(a.expr, m) };
        case 'event':
          return { ...a, handler: sub(a.handler, m) };
        case 'slotProp': {
          // a render prop's own parameters shadow the names substituted around it
          const inner = a.render ? without(m, a.render.params.flatMap((p) => patternNames(p))) : m;
          return { ...a, ...(a.when ? { when: sub(a.when, m) } : {}), children: a.children.flatMap((c) => node(c, inner)) };
        }
        default:
          return { ...a };
      }
    });
  const node = (n: TNode, m: Map<string, t.Expression>): TNode[] => {
    switch (n.type) {
      case 'text':
      case 'unconverted':
        return [{ ...n }];
      case 'expr':
        return [{ type: 'expr', expr: sub(n.expr, m), ...(n.markup ? { markup: n.markup } : {}) }];
      case 'render':
        return [{ type: 'render', name: n.name, args: n.args.map((a) => sub(a, m)) }];
      case 'element': {
        const motion = n.motion ? Object.fromEntries(Object.entries(n.motion).map(([k, v]) => [k, sub(v, m)])) : null;
        return [{ ...n, motion, ...(n.portal ? { portal: sub(n.portal, m) } : {}), ...(n.asChild ? { asChild: sub(n.asChild, m) } : {}), ...(n.slotted ? { slotted: attrs(n.slotted, m) } : {}), attrs: attrs(n.attrs, m), children: n.children.flatMap((c) => node(c, m)) }];
      }
      case 'if': {
        const branches: typeof n.branches = [];
        for (const b of n.branches) {
          const test = b.test ? fold(sub(b.test, m)) : null;
          // a branch that what is passed here settles (`<Field multiline />`) is the one drawn, or it is not there
          const truth = test ? literalTruth(test) : true;
          if (truth === false) continue;
          branches.push({ test: truth ? null : test, children: b.children.flatMap((c) => node(c, m)) });
          if (truth) break;
        }
        return branches[0]?.test === null ? branches[0].children : branches.length ? [{ type: 'if', branches }] : [];
      }
      case 'for': {
        const declared = [...(n.item ? patternNames(n.item) : []), ...(n.index ? [n.index] : [])];
        let inner = without(m, declared);
        const locals = n.locals.map((l) => {
          const decl = sub(l, inner);
          inner = without(inner, l.declarations.flatMap((d) => patternNames(d.id)));
          return decl;
        });
        return [{ ...n, iterable: sub(n.iterable, m), item: n.item ? t.cloneNode(n.item, true) : null, key: n.key ? sub(n.key, inner) : null, locals, children: n.children.flatMap((c) => node(c, inner)) }];
      }
      case 'slot': {
        if (slots === 'own') return [{ ...n, ...(n.args ? { args: n.args.map((a) => sub(a, m)) } : {}), fallback: n.fallback.flatMap((c) => node(c, m)) }];
        // a render prop called with arguments belongs to the component that declares it: never written in place (see
        // isPureComponent), so here it is in a render helper of that component
        if (n.args) {
          // (an argument that is an element the component built names its markup, the fallback node at its position)
          const markup = new Set((n.markup ?? []).map((x) => x.index));
          const fallback = n.fallback.map((c): TNode => {
            const out = node(c, m);
            return out.length === 1 && out[0] ? out[0] : { type: 'fragment', children: out };
          });
          return [{ ...n, args: n.args.map((a, i) => (markup.has(i) ? a : sub(a, m))), fallback }];
        }
        const given = slots.get(n.prop);
        if (given) return given;
        const value = m.get(n.prop);
        if (value && !(t.isIdentifier(value) && value.name === 'undefined')) return [{ type: 'expr', expr: cloneKeeping(value, hostRefs) }];
        return n.fallback.flatMap((c) => node(c, m));
      }
      case 'keyed':
        return [{ type: 'keyed', key: sub(n.key, m), children: n.children.flatMap((c) => node(c, m)) }];
      case 'presence':
        return [{ type: 'presence', attrs: attrs(n.attrs, m), children: n.children.flatMap((c) => node(c, m)) }];
      case 'fragment':
        return [{ type: 'fragment', children: n.children.flatMap((c) => node(c, m)) }];
    }
  };
  return node(template, map);
}
