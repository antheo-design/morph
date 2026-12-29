import * as t from '@babel/types';
import { readsLiveMember } from './hook-reads.js';
import { childAt, setChildAt } from './walk.js';
import type { FunctionIR, HookIR, ModuleIR, ScriptItem } from './model.js';
import { bindingsUsed, transform } from './rewrite.js';

/**
 * React runs a custom hook on every render, so `useThing({ size })` always sees the current `size`. A Vue composable,
 * a Svelte rune function or an Angular signal function runs once: an argument passed as a value is read once. This
 * pass keeps arguments live, the same way for every target:
 *
 *   - a destructured options parameter `{ size = 48, label }` becomes one `options` object read where it is used
 *     (`options.size ?? 48`), and callers pass reactive values as getters (`get size() { return size; }`);
 *   - a plain value parameter becomes a getter function, read as `value()`, and callers pass `() => expr`;
 *   - callbacks (called in the hook) and ref boxes (read through `.current`) are left as they are.
 *
 * Reads then happen inside the hook's own computed values and effects, so they follow changes as React's do.
 */

/** The type TypeScript gives a parameter from its literal default (`enabled = true` is a boolean), else null. */
function literalType(value: t.Expression): t.TSType | null {
  if (t.isBooleanLiteral(value)) return t.tsBooleanKeyword();
  if (t.isNumericLiteral(value) || (t.isUnaryExpression(value, { operator: '-' }) && t.isNumericLiteral(value.argument))) return t.tsNumberKeyword();
  if (t.isStringLiteral(value) || (t.isTemplateLiteral(value) && !value.expressions.length)) return t.tsStringKeyword();
  return null;
}

/** How a hook takes one parameter after the pass. */
export type ParamMode = { kind: 'object' } | { kind: 'value'; /** the hook asks which object it is, and does not only read what is in it */ asked?: boolean } | { kind: 'callback' } | { kind: 'ref' } | { kind: 'keep' };

/** Applies `visit` to every Babel node a function's script items and return hold, replacing them in place. */
function rewriteItems(ir: FunctionIR, extra: { returns?: t.Expression | null } | null, visit: (n: t.Node, parent: t.Node | null) => t.Node | null): void {
  const fix = <T extends t.Node>(node: T): T => transform(node, visit) as T;
  for (const item of ir.items) {
    for (const [key, value] of Object.entries(item)) {
      if (key === 'kind' || key === 'core') continue;
      if (Array.isArray(value)) setChildAt(item, key, value.map((v) => (v && typeof v === 'object' && 'type' in v ? fix(v as t.Node) : v)));
      else if (value && typeof value === 'object' && 'type' in value) setChildAt(item, key, fix(value as t.Node));
    }
  }
  if (extra && extra.returns) extra.returns = fix(extra.returns);
}

/** References to a binding of the function (by the lowering's identity links). */
function referencesOf(ir: FunctionIR, name: string, roots: t.Node[]): { node: t.Identifier; parent: t.Node | null }[] {
  const out: { node: t.Identifier; parent: t.Node | null }[] = [];
  for (const root of roots) {
    transform(root, (n, parent) => {
      if (t.isIdentifier(n) && ir.refs.get(n) === name) out.push({ node: n, parent });
      return null;
    });
  }
  return out;
}

function itemRoots(ir: FunctionIR, returns: t.Expression | null): t.Node[] {
  const roots: t.Node[] = [];
  for (const item of ir.items) {
    for (const [key, value] of Object.entries(item)) {
      if (key === 'kind' || key === 'core') continue;
      if (Array.isArray(value)) for (const v of value) v && typeof v === 'object' && 'type' in v && roots.push(v as t.Node);
      else if (value && typeof value === 'object' && 'type' in value) roots.push(value as t.Node);
    }
  }
  if (returns) roots.push(returns);
  return roots;
}

/**
 * A derived value of the hook that reads a live argument more than once becomes a block that reads it once into a
 * const of its own and computes from that: the getter's result does not narrow across calls, a const does.
 */
function snapshotReads(hook: HookIR, name: string, fallback: t.Expression | null): void {
  hook.items = hook.items.map((item): ScriptItem => {
    if (item.kind === 'effect') return snapshotEffect(hook, item, name, fallback);
    if (item.kind !== 'derived' || !t.isIdentifier(item.id)) return item;
    const reads = referencesOf(hook, name, [item.init]);
    if (reads.length < 2) return item;
    const local = `${name}Value`;
    const init = transform(item.init, (n) => (t.isIdentifier(n) && hook.refs.get(n) === name ? t.identifier(local) : null));
    const callee = t.identifier(name);
    // already the getter's call: left alone by the rewrite below (no link to the parameter)
    const read: t.Expression = fallback ? t.logicalExpression('??', t.callExpression(callee, []), t.cloneNode(fallback, true)) : t.callExpression(callee, []);
    const statements = [t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), read)]), t.returnStatement(t.isExpression(init) ? init : item.init)];
    return { kind: 'block', name: item.id.name, statements, type: item.type, returns: true };
  });
  if (!hook.returns) return;
  // `return { open: at === id, pick: () => setAt(id) }`: each member is a value of its own to the caller, who takes them apart
  let given: t.Expression = hook.returns;
  while (t.isTSAsExpression(given) || t.isTSSatisfiesExpression(given)) given = given.expression;
  if (t.isObjectExpression(given)) {
    for (const p of given.properties) if (t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) && t.isExpression(p.value)) p.value = readOnce(hook, name, fallback, p.value, p.key.name);
  } else if (t.isArrayExpression(given)) {
    given.elements = given.elements.map((e) => (t.isExpression(e) ? readOnce(hook, name, fallback, e, null) : e));
  } else hook.returns = readOnce(hook, name, fallback, hook.returns, null);
}

/**
 * A value returned as it is (`return useMemo(() => urls && urls.length ? [...urls] : DEFAULT, [urls])`) that reads an
 * argument more than once: computed as a value of its own that reads it once, named after its key or the hook. A function
 * reads it once as it starts.
 */
function readOnce(hook: HookIR, name: string, fallback: t.Expression | null, value: t.Expression, key: string | null): t.Expression {
  if (referencesOf(hook, name, [value]).length < 2) return value;
  const local = `${name}Value`;
  const body = transform(value, (x) => (t.isIdentifier(x) && hook.refs.get(x) === name ? t.identifier(local) : null));
  const callee = t.identifier(name);
  // already the getter's call: left alone by the rewrite below (no link to the parameter)
  const read: t.Expression = fallback ? t.logicalExpression('??', t.callExpression(callee, []), t.cloneNode(fallback, true)) : t.callExpression(callee, []);
  const once = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), read)]);
  if (t.isArrowFunctionExpression(body) || t.isFunctionExpression(body)) {
    body.body = t.blockStatement([once, ...(t.isBlockStatement(body.body) ? body.body.body : [t.returnStatement(body.body)])]);
    return body;
  }
  const base = key ?? hook.name.replace(/^use/, '');
  let made = `${base.charAt(0).toLowerCase()}${base.slice(1)}` || 'value';
  for (const stem = made, taken = (n: string): boolean => hook.bindings.has(n) || n === name || n === local; taken(made); ) made = made === stem ? `${stem}Now` : `${made}Again`;
  hook.items.push({ kind: 'block', name: made, statements: [once, t.returnStatement(t.isExpression(body) ? body : value)], type: null, returns: true });
  hook.bindings.set(made, { name: made, kind: 'derived', reactive: true });
  const ret = t.identifier(made);
  hook.refs.set(ret, made);
  return ret;
}

/**
 * An effect of the hook that reads a live argument twice, or inside a function it creates (a listener, its cleanup),
 * reads it once when it runs, into a const: React's effect sees the value of its render, so the listener it removes on
 * cleanup is the one it added (`addEventListener('resize', onResize)` … `removeEventListener('resize', onResize)`); two
 * calls of a getter that builds the caller's arrow each time would give two different functions.
 */
function snapshotEffect(hook: HookIR, item: Extract<ScriptItem, { kind: 'effect' }>, name: string, fallback: t.Expression | null): ScriptItem {
  let reads = 0;
  let nested = false;
  const visit = (n: t.Node, depth: number): void => {
    if (t.isIdentifier(n) && hook.refs.get(n) === name) {
      reads++;
      if (depth > 0) nested = true;
    }
    const inner = t.isFunction(n) ? depth + 1 : depth;
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value = childAt(n, key);
      if (Array.isArray(value)) for (const v of value) if (t.isNode(v)) visit(v, inner);
      if (t.isNode(value)) visit(value, inner);
    }
  };
  visit(item.body, 0);
  if (reads < 2 && !nested) return item;
  let local = `${name}Value`;
  while (hook.bindings.has(local)) local = `${local}2`;
  const body = transform(item.body, (n) => (t.isIdentifier(n) && hook.refs.get(n) === name ? t.identifier(local) : null));
  const read: t.Expression = fallback ? t.logicalExpression('??', t.callExpression(t.identifier(name), []), t.cloneNode(fallback, true)) : t.callExpression(t.identifier(name), []);
  const statements = t.isBlockStatement(body) ? body.body : item.body.body;
  return { ...item, body: t.blockStatement([t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), read)]), ...statements]) };
}

/** Whether a value stands where it matters which object it is: `last.current !== value`, `seen.has(value)`, `Object.is(a, value)`. */
const asksWhichOne = (parent: t.Node | null): boolean =>
  (t.isBinaryExpression(parent) && /^[!=]==?$/.test(parent.operator)) || (t.isCallExpression(parent) && t.isMemberExpression(parent.callee) && t.isIdentifier(parent.callee.property) && /^(?:is|has|get|set|add|delete|includes|indexOf)$/.test(parent.callee.property.name));

/** Rewrites a hook's parameters and body so its arguments are read where they are used; returns each parameter's mode. */
export function makeHookLive(hook: HookIR): ParamMode[] {
  const modes: ParamMode[] = [];
  const taken = new Set([...hook.bindings.keys(), ...hook.moduleNames]);
  const fresh = (base: string): string => {
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
    taken.add(name);
    return name;
  };
  const listed = new Set<t.Node>();
  for (const item of hook.items) if ((item.kind === 'effect' || item.kind === 'derived') && item.deps) for (const dep of item.deps) listed.add(dep);
  for (const b of hook.bindings.values()) for (const dep of b.deps ?? []) listed.add(dep);
  hook.params = hook.params.map((param) => {
    // `{ a, b = 1 }` or `{ a, b = 1 } = {}`: one options object, each name read from it where used
    const pattern = t.isObjectPattern(param) ? param : t.isAssignmentPattern(param) && t.isObjectPattern(param.left) ? param.left : null;
    if (pattern) {
      const simple = pattern.properties.every((p) => t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) && (t.isIdentifier(p.value) || (t.isAssignmentPattern(p.value) && t.isIdentifier(p.value.left))));
      if (!simple || !pattern.properties.length) {
        modes.push({ kind: 'keep' });
        return param;
      }
      const options = fresh('options');
      // the options object is a reactive parameter: dependency lists and reactivity checks see it through its links
      hook.bindings.set(options, { name: options, kind: 'param', reactive: true });
      const reads = new Map<string, t.Expression>();
      for (const p of pattern.properties as t.ObjectProperty[]) {
        const key = (p.key as t.Identifier).name;
        const local = t.isIdentifier(p.value) ? p.value.name : ((p.value as t.AssignmentPattern).left as t.Identifier).name;
        const member = t.memberExpression(t.identifier(options), t.identifier(key));
        reads.set(local, t.isAssignmentPattern(p.value) ? t.logicalExpression('??', member, p.value.right) : member);
      }
      rewriteItems(hook, hook, (n) => {
        if (!t.isIdentifier(n)) return null;
        const name = hook.refs.get(n);
        const read = name ? reads.get(name) : undefined;
        if (!read) return null;
        const copy = t.cloneNode(read, true);
        t.traverseFast(copy, (x) => {
          if (t.isIdentifier(x, { name: options })) hook.refs.set(x, options);
        });
        return copy;
      });
      const id = t.identifier(options);
      id.typeAnnotation = pattern.typeAnnotation ?? null;
      modes.push({ kind: 'object' });
      return t.isAssignmentPattern(param) ? t.assignmentPattern(id, param.right) : id;
    }
    // a value (with or without a default) or a callback: read through a getter, so the hook always sees the caller's
    // current one. A ref box (read through `.current`) is left as it is: the box itself never changes.
    const named = t.isIdentifier(param) ? param : t.isAssignmentPattern(param) && t.isIdentifier(param.left) ? param.left : null;
    if (named) {
      const fallback = t.isAssignmentPattern(param) ? param.right : null;
      // a name in a dependency list (`[ref, handler]`) is no use of its own beside others: it only says when to run again.
      // One that stands in nothing else (`attempt`, to try once more) is there for that alone, and has to be heard of
      const all = referencesOf(hook, named.name, itemRoots(hook, hook.returns));
      const read = all.filter((u) => !listed.has(u.node));
      const uses = read.length ? read : all;
      // a ref box is read through `.current` and nothing else: an options object with a member named `current` (the
      // selected id, say) read beside its other members is a value
      const members = uses.flatMap((u) => (u.parent && (t.isMemberExpression(u.parent) || t.isOptionalMemberExpression(u.parent)) && u.parent.object === u.node ? [u.parent] : []));
      const box = members.length > 0 && members.every((m) => !m.computed && t.isIdentifier(m.property, { name: 'current' }));
      if (box || !uses.length) {
        // a ref box is passed as it is: the box never changes, only what it holds
        modes.push({ kind: box ? 'ref' : 'keep' });
        return param;
      }
      // only ever called: it stays a function, and callers pass one that calls their current callback
      const calls = uses.every((u) => u.parent && (t.isCallExpression(u.parent) || t.isOptionalCallExpression(u.parent)) && u.parent.callee === u.node);
      if (calls) {
        modes.push({ kind: 'callback' });
        return param;
      }
      // a value computed from the argument reads it once (`const imageUrlsValue = imageUrls()`), so a test on it narrows
      // what follows as it did in React (`imageUrls && imageUrls.length ? [...imageUrls] : []`)
      const asked = uses.some((u) => asksWhichOne(u.parent));
      snapshotReads(hook, named.name, fallback);
      rewriteItems(hook, hook, (n) => {
        if (!t.isIdentifier(n) || hook.refs.get(n) !== named.name) return null;
        const callee = t.identifier(named.name);
        hook.refs.set(callee, named.name);
        const read = t.callExpression(callee, []);
        // a default applies when the caller passed nothing, as React's does
        return fallback ? t.logicalExpression('??', read, t.cloneNode(fallback, true)) : read;
      });
      // its reads are calls of the caller's getter now: effects and computed values that list it follow it
      const binding = hook.bindings.get(named.name);
      if (binding) binding.reactive = true;
      const id = t.identifier(named.name);
      const written = named.typeAnnotation && t.isTSTypeAnnotation(named.typeAnnotation) ? named.typeAnnotation.typeAnnotation : (fallback && literalType(fallback));
      if (written) {
        const returns = fallback || named.optional ? t.tsUnionType([t.cloneNode(written, true), t.tsUndefinedKeyword()]) : t.cloneNode(written, true);
        id.typeAnnotation = t.tsTypeAnnotation(t.tsFunctionType(null, [], t.tsTypeAnnotation(returns)));
      }
      modes.push({ kind: 'value', ...(asked ? { asked } : {}) });
      return id;
    }
    modes.push({ kind: 'keep' });
    return param;
  });
  return modes;
}

/** Whether an expression reads something reactive in the caller (props, state, values derived from them). */
function reactiveIn(e: t.Node, ir: FunctionIR): boolean {
  for (const name of bindingsUsed(e, ir)) {
    const b = ir.bindings.get(name);
    if (b && (b.kind === 'prop' || b.kind === 'state' || b.kind === 'reducer' || b.kind === 'propsObject' || ((b.kind === 'derived' || b.kind === 'hook' || b.kind === 'param') && b.reactive))) return true;
  }
  return readsLiveMember(e, ir);
}

/**
 * Rewrites one call of a live hook: reactive values in an options object become getters, value arguments become
 * `() => expr`. Returns whether every reactive argument is now live (else the caller still reports `hook-args-once`).
 */
export function makeCallLive(call: t.CallExpression, modes: ParamMode[], caller: FunctionIR): boolean {
  let live = true;
  modes.forEach((mode, i) => {
    const arg = call.arguments[i];
    if (mode.kind === 'value') {
      call.arguments[i] = arg && t.isExpression(arg) ? t.arrowFunctionExpression([], arg) : t.arrowFunctionExpression([], t.identifier('undefined'));
      return;
    }
    if (mode.kind === 'ref') return;
    if (mode.kind === 'callback') {
      // `onChange` from props: a function that calls the caller's current one, as React passes the latest each render
      if (arg && t.isExpression(arg) && !t.isFunction(arg) && reactiveIn(arg, caller)) {
        const args = t.identifier('args');
        call.arguments[i] = t.arrowFunctionExpression([t.restElement(args)], t.optionalCallExpression(arg, [t.spreadElement(t.identifier('args'))], true));
      }
      return;
    }
    if (mode.kind !== 'object' || !arg || !t.isExpression(arg)) {
      if (arg && t.isExpression(arg) && mode.kind === 'keep' && !t.isFunction(arg) && reactiveIn(arg, caller)) live = false;
      return;
    }
    if (!t.isObjectExpression(arg)) {
      if (reactiveIn(arg, caller)) live = false;
      return;
    }
    arg.properties = arg.properties.map((p) => {
      if (t.isSpreadElement(p)) {
        if (reactiveIn(p.argument, caller)) live = false;
        return p;
      }
      if (!t.isObjectProperty(p) || p.computed || !t.isExpression(p.value) || t.isFunction(p.value) || !reactiveIn(p.value, caller)) return p;
      const key = t.isIdentifier(p.key) ? t.identifier(p.key.name) : t.isStringLiteral(p.key) ? t.stringLiteral(p.key.value) : null;
      if (!key) return p;
      return t.objectMethod('get', key, [], t.blockStatement([t.returnStatement(p.value)]));
    });
  });
  return live;
}

/** The object or list an argument makes: one written in the call, or all the props (or the rest of them), which a target puts together where they are read. */
function madeHere(arg: t.Node | undefined, caller: FunctionIR): t.Expression | null {
  if (t.isObjectExpression(arg) || t.isArrayExpression(arg)) return reactiveIn(arg, caller) ? arg : null;
  const kind = t.isIdentifier(arg) ? caller.bindings.get(caller.refs.get(arg) ?? '')?.kind : undefined;
  return t.isIdentifier(arg) && (kind === 'propsObject' || kind === 'rest') ? t.objectExpression([t.spreadElement(arg)]) : null;
}

/**
 * `useChanged({ id, name })`: the object is made in the caller, so each read of a getter would make another one, and the
 * hook would see a change where there is none (`last.current !== value`). It is a value of the caller's own, made anew
 * when something in it changes. Returns what stands before the call.
 */
function heldArguments(call: t.CallExpression, modes: ParamMode[], caller: FunctionIR): ScriptItem[] {
  return modes.flatMap((mode, i): ScriptItem[] => {
    const arg = call.arguments[i];
    const made = mode.kind === 'value' && mode.asked ? madeHere(arg, caller) : null;
    if (!made) return [];
    const taken = (name: string): boolean => caller.bindings.has(name) || caller.moduleNames.has(name);
    let name = 'given';
    for (let n = 2; taken(name); n++) name = `given${n}`;
    caller.bindings.set(name, { name, kind: 'derived', reactive: true });
    const id = t.identifier(name);
    caller.refs.set(id, name);
    call.arguments[i] = id;
    return [{ kind: 'derived', id: t.identifier(name), names: [name], init: made, memo: true, type: null, declKind: 'const' }];
  });
}

/**
 * The pass over one lowered module: its own hooks become live, then every call of a live hook (its own, or one it
 * imports, through `importedModes`) passes live arguments and is marked, so no target warns about it.
 */
export function liveHookArgs(mod: ModuleIR, importedModes: (local: string) => ParamMode[] | null): Map<string, ParamMode[]> {
  const own = new Map<string, ParamMode[]>();
  for (const hook of mod.hooks) own.set(hook.name, makeHookLive(hook));
  const modesOf = (name: string): ParamMode[] | null => own.get(name) ?? importedModes(name);
  for (const fn of [...mod.components, ...mod.hooks]) {
    fn.items = (fn.items as ScriptItem[]).flatMap((item) => {
      const modes = item.kind === 'hook' && item.source === 'local' ? modesOf(item.hook) : null;
      if (item.kind !== 'hook' || !modes?.some((m) => m.kind !== 'keep')) return [item];
      const held = heldArguments(item.call, modes, fn);
      item.live = makeCallLive(item.call, modes, fn);
      return [...held, item];
    });
  }
  return own;
}
