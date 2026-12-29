import * as t from '@babel/types';
import type { Diagnostic, WebTarget } from '../types.js';
import { forEachElement, forEachNode } from './radix.js';
import type { AttrNode, ComponentIR, FunctionIR, ModuleIR, PropDecl } from './model.js';

/**
 *     const tell = () => onLog(draft);
 *     useEffect(() => { … }, [tell]);
 *
 * React makes `tell` anew on every render, so this effect runs after every render. Vue, Svelte and Angular make it once.
 * There the effect runs when something `tell` reads changes, so the list gets those values in its place. That is what such a
 * list is written for, but not the same: a render for another reason runs it in React only. So it is said.
 */
export function followFunctionDeps(mod: ModuleIR, target: WebTarget): Diagnostic[] {
  return [...mod.components, ...mod.hooks].flatMap((fn) =>
    fn.items.flatMap((item): Diagnostic[] => {
      if (item.kind !== 'effect' || !item.deps) return [];
      const made = item.deps.flatMap((dep) => madeAnew(dep, fn) ?? []);
      const [first] = made;
      if (!first) return [];
      const line = item.deps[0]?.loc?.start.line;
      const values = new Map(made.flatMap((name) => valuesOf(name, fn)).map((n) => [textOf(n), n]));
      const reads = [...values.keys()];
      const listed = new Set(item.deps.map(textOf));
      item.deps = [
        ...item.deps.filter((dep) => !madeAnew(dep, fn)),
        ...[...values].filter(([text]) => !listed.has(text)).map(([, value]) => linkedCopy(value, fn)),
      ];
      return [{
        code: 'effect-function-dep',
        severity: 'warning',
        message: `An effect of ${fn.name} depends on ${made.join(', ')}, which React makes anew on every render, so there it runs after every render; here it runs ${reads.length ? `when ${reads.join(', ')} change${reads.length > 1 ? '' : 's'}` : 'once'}. With useCallback around ${first} the two are the same.`,
        file: mod.file,
        ...(line ? { line } : {}),
        target,
      }];
    }),
  );
}

/**
 *     const [, draw] = useState(0);
 *     useLayoutEffect(() => { for (const job of jobs.current.splice(0)) job(); });
 *
 * An effect without a list runs after every render in React: whichever state or prop is new. Vue, Svelte and Angular run it
 * again for what it reads, so it reads those values first. One that only keeps the newest value in a ref needs no more than
 * the values it keeps.
 */
export function followEveryRender(mod: ModuleIR): void {
  for (const fn of [...mod.components, ...mod.hooks]) {
    // markup a parent hands over is no value here: a slot, a snippet
    const slots = new Set<string>();
    if ('template' in fn) forEachNode(fn, (n) => void (n.type === 'slot' && slots.add(n.prop)));
    for (const item of fn.items) {
      if (item.kind !== 'effect' || item.deps !== null || item.phase === 'render' || item.core || item.body.body.every((s) => onlyKeeps(s, fn))) continue;
      const read = surelyRead(item.body, fn);
      const first = [...fn.bindings.values()].flatMap((b): t.Expression[] => {
        const named = (): t.Identifier => {
          const name = t.identifier(b.name);
          fn.refs.set(name, b.name);
          return name;
        };
        if (b.kind === 'propsObject') return propsOf(fn).filter((p) => p.kind === 'value' && !slots.has(p.local) && !read.has(`${b.name}.${p.key}`)).map((p) => t.memberExpression(named(), t.identifier(p.key)));
        const follows = b.reactive && (b.kind === 'state' || b.kind === 'reducer' || (b.kind === 'prop' && propsOf(fn).some((p) => p.local === b.name && p.kind === 'value')));
        return follows && !slots.has(b.name) && !read.has(b.name) ? [named()] : [];
      });
      if (!first.length) continue;
      item.body = t.blockStatement([t.expressionStatement(t.unaryExpression('void', first.length === 1 ? first[0]! : t.arrayExpression(first))), ...item.body.body], item.body.directives);
    }
  }
}

/** What a body reads whichever way it goes: not in a function, a branch or a loop, nor behind an early return. */
function surelyRead(body: t.BlockStatement, fn: FunctionIR): Set<string> {
  const read = new Set<string>();
  const visit = (n: t.Node): void => {
    if (t.isFunction(n) || t.isLoop(n)) return;
    if (t.isIfStatement(n) || t.isConditionalExpression(n)) return visit(n.test);
    if (t.isLogicalExpression(n)) return visit(n.left);
    const name = fn.refs.get(n);
    if (name) read.add(name);
    if (t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.property) && fn.refs.has(n.object)) read.add(`${fn.refs.get(n.object)}.${n.property.name}`);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
    }
  };
  for (const s of body.body) {
    visit(s);
    if (t.isIfStatement(s) || t.isTryStatement(s) || t.isSwitchStatement(s)) break;
  }
  return read;
}

const propsOf = (fn: FunctionIR): PropDecl[] => ('props' in fn ? (fn as ComponentIR).props : []);

/** `latest.current = onChange;` */
function onlyKeeps(s: t.Statement, fn: FunctionIR): boolean {
  if (!t.isExpressionStatement(s) || !t.isAssignmentExpression(s.expression, { operator: '=' })) return false;
  const { left } = s.expression;
  return t.isMemberExpression(left) && t.isIdentifier(left.property, { name: 'current' }) && fn.bindings.get(fn.refs.get(left.object) ?? '')?.kind === 'ref';
}

/**
 *     <ToastItem onDismiss={dismiss} />      // const dismiss = (id) => …, of Toaster
 *     useEffect(() => { … }, [onDismiss]);   // of ToastItem
 *
 * React gives ToastItem another function on every render of Toaster, so the effect starts again each time: a timer in it
 * begins from the start. Vue, Svelte and Angular make `dismiss` once, so there the effect goes on. An effect that only puts
 * listeners on and takes them off again is the same either way. For any other it is said where the function is handed over.
 */
export function followHandedFunctions(mod: ModuleIR, childOf: (tag: string) => ComponentIR | null, target: WebTarget): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const parent of mod.components) {
    if (![...parent.bindings.values()].some((b) => b.reactive || RENDERS_AGAIN.has(b.kind))) continue;
    forEachElement(parent, (el) => {
      const child = el.component ? childOf(el.tag) : null;
      if (!child) return;
      for (const attr of el.attrs) {
        const handed = handedFunction(attr);
        if (!handed) continue;
        const inline = t.isArrowFunctionExpression(handed.value) || t.isFunctionExpression(handed.value);
        const own = inline ? null : madeAnew(handed.value, parent);
        if (!inline && !own) continue;
        const effect = child.items.find((i) => i.kind === 'effect' && !!i.deps && !onlyListens(i.body) && propsListed(i.deps, child).has(handed.name));
        if (effect?.kind !== 'effect') continue;
        const line = handed.value.loc?.start.line;
        const at = effect.deps?.[0]?.loc?.start.line;
        out.push({
          code: 'effect-function-prop',
          severity: 'warning',
          message: `${parent.name} gives ${child.name} ${own ?? 'a function'} as ${handed.name}, which React makes anew on every render of ${parent.name}, and an effect of ${child.name}${at ? ` (its list is on line ${at})` : ''} lists it: there every render of ${parent.name} starts that effect again (a timer in it begins anew), here it goes on. With useCallback around ${own ?? 'the function'} the two are the same.`,
          file: mod.file,
          ...(line ? { line } : {}),
          target,
        });
      }
    });
  }
  return out;
}

const RENDERS_AGAIN: ReadonlySet<string> = new Set(['prop', 'propsObject', 'state', 'reducer', 'rest']);

function handedFunction(attr: AttrNode): { name: string; value: t.Expression } | null {
  if (attr.kind === 'expr') return { name: attr.name, value: attr.expr };
  return attr.kind === 'event' ? { name: attr.react, value: attr.handler } : null;
}

/** The names of the component's props a list of dependencies holds, also through its `useCallback` functions. */
function propsListed(deps: t.Expression[], fn: ComponentIR, seen = new Set<string>()): Set<string> {
  const found = new Set<string>();
  for (const dep of deps) {
    if ((t.isMemberExpression(dep) || t.isOptionalMemberExpression(dep)) && !dep.computed && t.isIdentifier(dep.property) && fn.bindings.get(fn.refs.get(dep.object) ?? '')?.kind === 'propsObject') found.add(dep.property.name);
    const name = t.isIdentifier(dep) ? fn.refs.get(dep) : undefined;
    const binding = name ? fn.bindings.get(name) : undefined;
    if (!name || !binding || seen.has(name)) continue;
    seen.add(name);
    if (binding.kind === 'prop') found.add(fn.props.find((p) => p.local === name)?.key ?? name);
    if (binding.kind === 'function' && binding.deps) for (const prop of propsListed(binding.deps, fn, seen)) found.add(prop);
  }
  return found;
}

/** Whether an effect does nothing but put listeners on and, when it ends, take them off: to start it again changes nothing. */
function onlyListens(body: t.BlockStatement): boolean {
  const calls = (n: t.Node): boolean => {
    let some = false;
    t.traverseFast(n, (x) => {
      if (t.isCallExpression(x) || t.isOptionalCallExpression(x) || t.isNewExpression(x) || t.isAssignmentExpression(x) || t.isUpdateExpression(x) || t.isAwaitExpression(x)) some = true;
    });
    return some;
  };
  const listens = (e: t.Node | null | undefined, name: RegExp): boolean =>
    (t.isCallExpression(e) || t.isOptionalCallExpression(e)) && (t.isMemberExpression(e.callee) || t.isOptionalMemberExpression(e.callee)) && t.isIdentifier(e.callee.property) && name.test(e.callee.property.name) && !calls(e.callee.object);
  const fits = (s: t.Statement, name: RegExp): boolean => {
    if (t.isFunctionDeclaration(s)) return true;
    if (t.isVariableDeclaration(s)) return s.declarations.every((d) => !d.init || t.isFunction(d.init) || !calls(d.init));
    if (t.isBlockStatement(s)) return s.body.every((x) => fits(x, name));
    if (t.isIfStatement(s)) return !calls(s.test) && fits(s.consequent, name) && (!s.alternate || fits(s.alternate, name));
    if (t.isExpressionStatement(s)) return listens(s.expression, name);
    if (!t.isReturnStatement(s)) return false;
    const end = s.argument;
    if (!end || t.isIdentifier(end, { name: 'undefined' })) return true;
    return t.isArrowFunctionExpression(end) && (t.isBlockStatement(end.body) ? end.body.body.every((x) => fits(x, /^removeEventListener$/)) : listens(end.body, /^removeEventListener$/));
  };
  return body.body.every((s) => fits(s, /^(add|remove)EventListener$/));
}

/** The name of a function of the component that is made anew on every render, when that is what the dependency is. */
function madeAnew(dep: t.Expression, fn: FunctionIR): string | null {
  const name = t.isIdentifier(dep) ? fn.refs.get(dep) : undefined;
  const binding = name ? fn.bindings.get(name) : undefined;
  return name && binding?.kind === 'function' && !binding.deps && fn.items.some((i) => i.kind === 'function' && i.name === name) ? name : null;
}

function linkedCopy(value: t.Expression, fn: FunctionIR): t.Expression {
  const copy = t.cloneNode(value, true);
  const [from, to] = t.isIdentifier(value) ? [value, copy] : [Reflect.get(value, 'object') as t.Node, Reflect.get(copy, 'object') as t.Node];
  const name = fn.refs.get(from);
  if (name) fn.refs.set(to, name);
  return copy;
}

const VALUES: ReadonlySet<string> = new Set(['prop', 'state', 'reducer', 'rest']);

/** What of the component a function reads, in it and in the ones it calls: a node for each value, linked to its binding. */
function valuesOf(name: string, fn: FunctionIR, seen = new Set<string>()): t.Expression[] {
  if (seen.has(name)) return [];
  seen.add(name);
  const item = fn.items.find((i) => i.kind === 'function' && i.name === name);
  if (item?.kind !== 'function') return [];
  const found = new Map<string, t.Expression>();
  const visit = (n: t.Node, parent: t.Node | null): void => {
    const own = fn.refs.get(n);
    const binding = own ? fn.bindings.get(own) : undefined;
    if (own && binding && t.isIdentifier(n)) {
      if (binding.kind === 'function') for (const value of valuesOf(own, fn, seen)) found.set(textOf(value), value);
      else if (binding.kind === 'propsObject' || binding.hookReactiveMembers) {
        if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === n && !parent.computed) found.set(textOf(parent), parent);
      } else if (VALUES.has(binding.kind) || ((binding.kind === 'derived' || binding.kind === 'hook' || binding.kind === 'param') && binding.reactive)) found.set(own, n);
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, n);
    }
  };
  visit(item.node, null);
  return [...found.values()];
}

function textOf(n: t.Expression): string {
  if (t.isIdentifier(n)) return n.name;
  return (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && t.isIdentifier(n.object) && t.isIdentifier(n.property) ? `${n.object.name}.${n.property.name}` : '';
}
