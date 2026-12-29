import * as t from '@babel/types';
import { forEachElement } from './radix.js';
import type { ComponentIR, FunctionIR, HookIR, ModuleIR } from './model.js';

/**
 *     useEffect(() => () => onLeave(id), [id]);
 *
 * The callback props a component calls while it goes away: in the cleanup of an effect, in a hook that calls what it is
 * given in one, or in a child that does. A parent of React still hears them. Angular ends what a parent listens to before a
 * component cleans up, so what an output says then is lost, and such a prop has to be a function the parent hands over.
 */
export function markToldWhileLeaving(modules: Iterable<ModuleIR>, find: { component(tag: string, mod: ModuleIR): ComponentIR | null; hook(name: string, mod: ModuleIR): HookIR | null }): void {
  /** the props of a component, and of a hook its parameters (`0`) or what it takes out of them (`0.onLeave`) */
  const told = new Map<FunctionIR, Set<string>>();
  const all = [...modules].flatMap((mod) => [...mod.components, ...mod.hooks].map((fn) => ({ fn, mod })));
  for (const { fn } of all) told.set(fn, new Set());
  // a hook may hand what it is given to another hook, a component to another component: again until nothing is new
  for (let more = true; more; ) {
    more = false;
    for (const { fn, mod } of all) {
      const known = told.get(fn)!;
      for (const name of calledWhileLeaving(fn, mod)) {
        if (known.has(name)) continue;
        known.add(name);
        more = true;
      }
    }
  }
  for (const { fn } of all) if ('template' in fn) (fn as ComponentIR).toldWhileLeaving = told.get(fn);

  function calledWhileLeaving(fn: ComponentIR | HookIR, mod: ModuleIR): Set<string> {
    const out = new Set<string>();
    const names = 'template' in fn ? new Map(fn.props.map((p) => [p.local, p.key])) : takenByHook(fn);
    const own = functionsOf(fn);
    const seen = new Set<string>();
    /** `inside`: the functions of the effect, which go before those of the component */
    const called = (e: t.Node | null | undefined, inside: ReadonlyMap<string, t.Node>): void => {
      if (t.isFunction(e)) return runs(e.body, inside);
      if (t.isTSNonNullExpression(e) || t.isTSAsExpression(e) || t.isParenthesizedExpression(e)) return called(e.expression, inside);
      if (t.isLogicalExpression(e)) return called(e.left, inside), called(e.right, inside);
      if (t.isConditionalExpression(e)) return called(e.consequent, inside), called(e.alternate, inside);
      if ((t.isMemberExpression(e) || t.isOptionalMemberExpression(e)) && !e.computed && t.isIdentifier(e.object) && t.isIdentifier(e.property)) {
        const kind = fn.bindings.get(fn.refs.get(e.object) ?? e.object.name)?.kind;
        const taken = kind === 'propsObject' ? e.property.name : names.get(`${e.object.name}.${e.property.name}`);
        if (taken) out.add(taken);
        else if (e.property.name === 'current') called(e.object, inside);
        return;
      }
      if (!t.isIdentifier(e)) return;
      const name = fn.refs.get(e) ?? e.name;
      const local = inside.get(name);
      if (!local && names.has(name)) out.add(names.get(name)!);
      if (seen.has(name)) return;
      seen.add(name);
      if (local) called(local, inside);
      else for (const made of own.get(name) ?? []) called(made, inside);
    };
    const runs = (body: t.Node, inside: ReadonlyMap<string, t.Node>): void =>
      void t.traverseFast(body, (n) => {
        if (t.isCallExpression(n) || t.isOptionalCallExpression(n)) called(n.callee, inside);
      });
    for (const item of fn.items) {
      if (item.kind === 'effect' && item.phase !== 'render') {
        const inside = functionsIn(item.body);
        for (const cleanup of returned(item.body)) called(cleanup, inside);
      }
      if (item.kind !== 'hook' || item.source !== 'local') continue;
      const hook = find.hook(item.hook, mod);
      for (const at of (hook && told.get(hook)) ?? []) {
        const [index, key] = at.split('.') as [string, string?];
        const given = item.call.arguments[Number(index)];
        called(key ? memberOf(given, key) : given, NONE);
      }
    }
    if ('template' in fn) {
      forEachElement(fn, (el) => {
        const child = el.component ? find.component(el.tag, mod) : null;
        const late = child && told.get(child);
        if (late?.size) for (const a of el.attrs) if (a.kind === 'event' ? late.has(a.react) : a.kind === 'expr' && late.has(a.name)) called(a.kind === 'event' ? a.handler : (a as { expr: t.Expression }).expr, NONE);
      });
    }
    return out;
  }
}

const NONE: ReadonlyMap<string, t.Node> = new Map();

/** What a hook takes, by the name it has inside: `onLeave` is `0`, and out of `{ onLeave }` it is `0.onLeave`. */
function takenByHook(hook: HookIR): Map<string, string> {
  const out = new Map<string, string>();
  hook.params.forEach((given, index) => {
    const param = t.isAssignmentPattern(given) ? given.left : given;
    if (t.isIdentifier(param)) out.set(param.name, String(index));
    if (!t.isObjectPattern(param)) return;
    for (const p of param.properties) {
      const name = t.isObjectProperty(p) ? (t.isAssignmentPattern(p.value) ? p.value.left : p.value) : null;
      if (t.isObjectProperty(p) && t.isIdentifier(p.key) && t.isIdentifier(name)) out.set(name.name, `${index}.${p.key.name}`);
    }
  });
  for (const [name, at] of [...out]) {
    // `options.onLeave` of a hook that keeps its options whole
    if (!at.includes('.')) for (const member of membersRead(hook, name)) out.set(`${name}.${member}`, `${at}.${member}`);
  }
  return out;
}

function membersRead(hook: HookIR, name: string): Set<string> {
  const out = new Set<string>();
  eachNode(hook, (n) => {
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.object, { name }) && t.isIdentifier(n.property)) out.add(n.property.name);
  });
  return out;
}

/** The function a name of the component stands for; of a ref, every one that is put in it. */
function functionsOf(fn: FunctionIR): Map<string, t.Node[]> {
  const out = new Map<string, t.Node[]>();
  const put = (name: string, value: t.Node): void => {
    out.set(name, [...(out.get(name) ?? []), value]);
  };
  const refs = new Set<string>();
  for (const item of fn.items) {
    if (item.kind === 'function') put(item.name, item.node);
    if (item.kind === 'derived' && t.isIdentifier(item.id)) put(item.id.name, item.init);
    if (item.kind === 'ref') refs.add(item.name);
    if (item.kind === 'ref' && item.init) put(item.name, item.init);
  }
  eachNode(fn, (n) => {
    if (t.isAssignmentExpression(n) && t.isMemberExpression(n.left) && t.isIdentifier(n.left.object) && t.isIdentifier(n.left.property, { name: 'current' })) {
      const name = fn.refs.get(n.left.object) ?? n.left.object.name;
      if (refs.has(name)) put(name, n.right);
    }
  });
  return out;
}

function eachNode(fn: FunctionIR, visit: (n: t.Node) => void): void {
  for (const item of fn.items) for (const value of Object.values(item)) for (const node of Array.isArray(value) ? value : [value]) if (t.isNode(node)) t.traverseFast(node, visit);
}

/** The functions an effect makes for itself, and other names it gives them. */
function functionsIn(body: t.BlockStatement): Map<string, t.Node> {
  const found = new Map<string, t.Node>();
  t.traverseFast(body, (n) => {
    if (t.isFunctionDeclaration(n) && n.id) found.set(n.id.name, n);
    if (t.isVariableDeclarator(n) && t.isIdentifier(n.id) && (t.isFunction(n.init) || t.isIdentifier(n.init) || t.isMemberExpression(n.init))) found.set(n.id.name, n.init);
  });
  return found;
}

/** What an effect gives back: its own returns, not those of the functions in it. */
function returned(body: t.BlockStatement): t.Expression[] {
  const found: t.Expression[] = [];
  const visit = (n: t.Node): void => {
    if (t.isFunction(n)) return;
    if (t.isReturnStatement(n) && n.argument) found.push(n.argument);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value: unknown = Reflect.get(n, key);
      for (const child of Array.isArray(value) ? value : [value]) if (t.isNode(child)) visit(child);
    }
  };
  visit(body);
  return found;
}

function memberOf(given: t.Node | undefined, key: string): t.Node | null {
  if (!t.isObjectExpression(given)) return null;
  for (const p of given.properties) if ((t.isObjectProperty(p) || t.isObjectMethod(p)) && !p.computed && t.isIdentifier(p.key, { name: key })) return t.isObjectMethod(p) ? p : p.value;
  return null;
}
