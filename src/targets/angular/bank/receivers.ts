import * as t from '@babel/types';
import type { ComponentIR, ModuleIR, ScriptItem, TNode } from '../../../ir/model.js';

/**
 * Where banked markup goes, so that only the components that really receive it change on Angular. A file whose data
 * holds markup (ModuleIR.markupValues) passes that data to components as props; each such (component, prop) is a
 * receiver, and inside the receiver only the `{…}` reads that render a value coming from that prop switch from text to
 * `[morphNode]`. Every other file, and every other read, is printed as before.
 */

/** A component prop that receives data holding banked markup: `<Options options={OPTIONS} />` gives (Options, options). */
export interface BankReceiver {
  tag: string;
  prop: string;
  /** the line of the first place the data is passed there */
  line: number | null;
}

/** The root identifier of a member chain (`a.b[c].d` → `a`), or null. */
function rootName(e: t.Node): string | null {
  let n: t.Node = e;
  while (t.isMemberExpression(n) || t.isOptionalMemberExpression(n) || t.isTSNonNullExpression(n)) n = t.isTSNonNullExpression(n) ? n.expression : n.object;
  return t.isIdentifier(n) ? n.name : null;
}

/** Every identifier an expression reads (property keys and member names excluded). */
export function readNames(e: t.Node): Set<string> {
  const out = new Set<string>();
  t.traverse(e, (n, ancestors) => {
    if (!t.isIdentifier(n)) return;
    const parent = ancestors[ancestors.length - 1];
    if (parent && (t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && parent.key === 'property' && !parent.node.computed) return;
    if (parent && t.isObjectProperty(parent.node) && parent.key === 'key' && !parent.node.computed) return;
    out.add(n.name);
  });
  return out;
}

/**
 * The module names that hold banked markup: the values themselves and every module `const` whose initializer reads one
 * of them (directly, or through another such const), in module order.
 */
export function markupHolders(mod: ModuleIR, values: ReadonlySet<string>): Set<string> {
  const holders = new Set(values);
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of mod.moduleBody) {
      const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (!t.isVariableDeclaration(d)) continue;
      for (const v of d.declarations) {
        if (!t.isIdentifier(v.id) || holders.has(v.id.name) || !v.init) continue;
        if ([...readNames(v.init)].some((n) => holders.has(n))) {
          holders.add(v.id.name);
          grew = true;
        }
      }
    }
  }
  return holders;
}

export function walk(nodes: TNode[], visit: (n: TNode, loops: Extract<TNode, { type: 'for' }>[]) => void, loops: Extract<TNode, { type: 'for' }>[] = []): void {
  for (const n of nodes) {
    visit(n, loops);
    if (n.type === 'element') {
      for (const a of n.attrs) if (a.kind === 'slotProp') walk(a.children, visit, loops);
      walk(n.children, visit, loops);
    } else if (n.type === 'if') for (const b of n.branches) walk(b.children, visit, loops);
    else if (n.type === 'for') walk(n.children, visit, [...loops, n]);
    else if (n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') walk(n.children, visit, loops);
    else if (n.type === 'slot') walk(n.fallback, visit, loops);
  }
}

/** The keys under which the module's data holds a markup value (`{ icon: optionsIcon }` gives `icon`). */
export function markupKeys(mod: ModuleIR, values: ReadonlySet<string>): Set<string> {
  const keys = new Set<string>();
  for (const s of mod.moduleBody)
    t.traverseFast(s, (n) => {
      if (t.isObjectProperty(n) && !n.computed && t.isIdentifier(n.value) && values.has(n.value.name)) {
        if (t.isIdentifier(n.key)) keys.add(n.key.name);
        else if (t.isStringLiteral(n.key)) keys.add(n.key.value);
      }
    });
  return keys;
}

/** Array methods whose result is still the data (or an entry of it), and whose callbacks only test entries. */
const KEEPS_DATA = new Set(['find', 'filter', 'slice', 'at', 'concat', 'toSorted', 'toReversed']);
/** Array methods and members whose result is never markup (a test, a count, an index). */
const ENDS_DATA = new Set(['length', 'some', 'every', 'findIndex', 'indexOf', 'includes']);

/**
 * Whether every read of a holder in `e` ends in a value that is not markup: through `find` / `filter` / `slice` and
 * optional chains to a member that is not a markup key (`OPTIONS.find((o) => o.id === id)?.title`), or a count or a
 * test (`OPTIONS.length`). A callback given to those methods must not read a markup key either. Anything else (the
 * data passed on, returned, kept, spread, a markup key read) may carry markup into code that would see a value, not an
 * element, and is not followed.
 */
export function readsOnlyData(e: t.Node, holders: ReadonlySet<string>, keys: ReadonlySet<string>): boolean {
  let ok = true;
  t.traverse(e, (n, ancestors) => {
    if (!ok || !t.isIdentifier(n) || !holders.has(n.name)) return;
    const parent = ancestors[ancestors.length - 1];
    if (parent && (t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && parent.key === 'property' && !parent.node.computed) return;
    if (parent && t.isObjectProperty(parent.node) && parent.key === 'key') return;
    let cur: t.Node = n;
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const a = ancestors[i];
      if (!a) break;
      const p = a.node;
      if ((t.isMemberExpression(p) || t.isOptionalMemberExpression(p)) && p.object === cur) {
        const key = !p.computed && t.isIdentifier(p.property) ? p.property.name : t.isStringLiteral(p.property) ? p.property.value : t.isNumericLiteral(p.property) ? null : undefined;
        if (key === undefined) break;
        if (key === null) {
          cur = p;
          continue;
        }
        if (keys.has(key)) break;
        const call = ancestors[i - 1]?.node;
        const called = call && (t.isCallExpression(call) || t.isOptionalCallExpression(call)) && call.callee === p;
        if (called && ENDS_DATA.has(key) && !call.arguments.some((arg) => readsKey(arg, keys))) return;
        if (called && KEEPS_DATA.has(key) && !call.arguments.some((arg) => readsKey(arg, keys))) {
          cur = call;
          i--;
          continue;
        }
        if (!called && ENDS_DATA.has(key)) return;
        // a member that is not a markup key ends the read in plain data (`.title`, `.id`)
        if (!called && !KEEPS_DATA.has(key)) return;
        break;
      }
      if (t.isTSNonNullExpression(p) || t.isParenthesizedExpression(p)) {
        cur = p;
        continue;
      }
      break;
    }
    ok = false;
  });
  return ok;
}

/**
 * Whether code reads a markup key of an entry (`o.icon`, `o['icon']`) as a value. A callback that only tests one
 * (`(s) => s.art`, `(s) => !s.art`: the array method reads its result as true or false) reads no value: an element
 * and a banked piece of markup are both truthy, and what is not markup is the same value on both sides.
 */
function readsKey(e: t.Node, keys: ReadonlySet<string>): boolean {
  const tested = new Set<t.Node>();
  if ((t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) && t.isExpression(e.body)) {
    let body: t.Expression = e.body;
    while (t.isUnaryExpression(body, { operator: '!' })) body = body.argument;
    tested.add(body);
  }
  let found = false;
  t.traverseFast(e, (n) => {
    if (tested.has(n)) return;
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && ((!n.computed && t.isIdentifier(n.property) && keys.has(n.property.name)) || (t.isStringLiteral(n.property) && keys.has(n.property.value)))) found = true;
    if (t.isObjectPattern(n) && n.properties.some((p) => t.isObjectProperty(p) && t.isIdentifier(p.key) && keys.has(p.key.name))) found = true;
  });
  return found;
}

/**
 * The receivers of a file's banked markup, or why one read of it cannot be followed (then the file stays refused).
 * A component prop whose value is computed from the data (`options={paths ? OPTIONS : []}`, `steps={steps(ink).slice(0, n)}`)
 * receives it, unless that value only reads plain data out of it (`count={OPTIONS.length}`); every other read (a
 * handler, script code, the template) must only read plain data out of it (readsOnlyData).
 */
export function bankReceivers(mod: ModuleIR, holders: ReadonlySet<string>, keys: ReadonlySet<string> = new Set()): { receivers: BankReceiver[]; refused: string | null; line: number | null } {
  const receivers: BankReceiver[] = [];
  let refused: string | null = null;
  let line: number | null = null;
  const refuse = (why: string, at: t.Node): void => {
    if (refused) return;
    refused = why;
    line = at.loc?.start.line ?? null;
  };
  const holds = (e: t.Node): boolean => [...readNames(e)].some((n) => holders.has(n));
  for (const comp of mod.components) {
    // a read in the component's script (a handler, an effect, a derived value) that may carry markup is not followed
    for (const item of comp.items)
      for (const v of Object.values(item))
        if (t.isNode(v) && holds(v) && !readsOnlyData(v, holders, keys)) refuse(`${comp.name} reads it in its script code`, v);
    walk([comp.template], (n) => {
      if (n.type === 'expr' && holds(n.expr) && !readsOnlyData(n.expr, holders, keys)) refuse(`${comp.name} renders it directly`, n.expr);
      if (n.type !== 'element') return;
      for (const a of n.attrs) {
        const e = a.kind === 'event' ? a.handler : a.kind === 'static' || a.kind === 'bool' || a.kind === 'slotProp' ? null : a.expr;
        if (!e || !holds(e) || readsOnlyData(e, holders, keys)) continue;
        if (a.kind !== 'expr' || !n.component) {
          refuse(`<${n.tag}> ${a.kind === 'expr' ? 'is not a component' : a.kind === 'event' ? 'reads it in a handler' : `reads it in its ${a.kind}`}`, e);
          continue;
        }
        if (!receivers.some((r) => r.tag === n.tag && r.prop === a.name)) receivers.push({ tag: n.tag, prop: a.name, line: e.loc?.start.line ?? null });
      }
    });
  }
  return { receivers, refused, line };
}

/**
 * The component's values that are an entry or a member of the prop, read through a chain of members and indexes
 * (`const current = steps[index]`): the same data under another name, followed like the prop. The derived items that
 * declare them are returned too, so the script check does not count them as reads that carry the data away.
 */
export function propAliases(comp: ComponentIR, local: string): Map<string, ScriptItem> {
  const out = new Map<string, ScriptItem>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of comp.items) {
      if (item.kind !== 'derived' || !t.isIdentifier(item.id) || out.has(item.id.name)) continue;
      let n: t.Node = item.init;
      while (t.isMemberExpression(n) || t.isOptionalMemberExpression(n) || t.isTSNonNullExpression(n)) n = t.isTSNonNullExpression(n) ? n.expression : n.object;
      if (n === item.init || !t.isIdentifier(n) || (n.name !== local && !out.has(n.name))) continue;
      out.set(item.id.name, item);
      grew = true;
    }
  }
  return out;
}

/**
 * The `{…}` reads of a receiver's template that render a value coming through `prop`: the prop itself or a member of
 * it, or a loop variable over it (`options.map((o) => … {o.icon} …)`) or a member of that. These, and only these,
 * render through `[morphNode]`.
 */
export function readsOfProp(comp: ComponentIR, prop: string): Set<Extract<TNode, { type: 'expr' }>> {
  const decl = comp.props.find((p) => p.key === prop);
  const out = new Set<Extract<TNode, { type: 'expr' }>>();
  if (!decl) return out;
  const aliases = propAliases(comp, decl.local);
  const fromProp = (e: t.Node): boolean => {
    if (comp.propsObject && (t.isMemberExpression(e) || t.isOptionalMemberExpression(e))) {
      let n: t.Node = e;
      while ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !t.isIdentifier(n.object, { name: comp.propsObject })) n = n.object;
      if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.property, { name: prop })) return true;
    }
    const root = rootName(e);
    return root === decl.local || (root !== null && aliases.has(root));
  };
  walk([comp.template], (n, loops) => {
    if (n.type !== 'expr') return;
    const root = rootName(n.expr);
    if (fromProp(n.expr)) {
      out.add(n);
      return;
    }
    // a loop variable bound by a loop over the prop (or over a loop variable that is)
    const over = (name: string | null, depth: number): boolean => {
      for (let i = depth - 1; i >= 0; i--) {
        const loop = loops[i];
        if (!loop || !t.isIdentifier(loop.item) || loop.item.name !== name) continue;
        return fromProp(loop.iterable) || over(rootName(loop.iterable), i);
      }
      return false;
    };
    if (over(root, loops.length)) out.add(n);
  });
  return out;
}

/** The `slot` nodes of a receiver's template that render the prop whole (a node prop: `{icon}` of `icon: ReactNode`). */
export function slotsOfProp(comp: ComponentIR, prop: string): Set<Extract<TNode, { type: 'slot' }>> {
  const decl = comp.props.find((p) => p.key === prop);
  const out = new Set<Extract<TNode, { type: 'slot' }>>();
  if (!decl) return out;
  walk([comp.template], (n) => {
    if (n.type === 'slot' && n.prop === decl.local && !n.args?.length) out.add(n);
  });
  return out;
}
