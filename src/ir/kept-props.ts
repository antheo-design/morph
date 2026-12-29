import * as t from '@babel/types';
import type { FunctionIR, HookIR, ModuleIR, ScriptItem } from './model.js';
import { transform } from './rewrite.js';

/**
 *     const before = useRef(props);
 *     useEffect(() => {
 *       if (before.current.id !== props.id) load(props.id);
 *       before.current = props;
 *     }, [props.id]);
 *
 * React gives every render props of its own, so what a ref or a state keeps of them stays what it was. In Vue and Svelte
 * `props` is one object that always holds the newest, and `before.current` would be that too: nothing would ever have
 * changed. What is kept is a copy there (`{ ...props }`), also where a hook of the project keeps what it is given.
 * (What `...rest` takes in Vue is computed, and so an object of its own each time.)
 */
export function copyKeptProps(mod: ModuleIR, target: 'vue' | 'svelte', hookNamed: (name: string) => HookIR | null): void {
  const live: readonly string[] = target === 'vue' ? ['propsObject'] : ['propsObject', 'rest'];
  for (const fn of [...mod.components, ...mod.hooks]) {
    const isLive = (id: t.Identifier): boolean => live.includes(fn.bindings.get(fn.refs.get(id) ?? '')?.kind ?? '');
    if (![...fn.bindings.values()].some((b) => live.includes(b.kind))) continue;
    const copy = (value: t.Expression): t.Expression => copied(value, isLive);
    for (const item of fn.items) {
      if (item.kind === 'ref' && item.init) item.init = copy(item.init);
      if (item.kind === 'state' && item.init) item.init = copy(item.init);
      if (item.kind === 'hook') item.call.arguments = item.call.arguments.map((a, i) => (t.isExpression(a) && keepsArgument(hookNamed(item.hook), i, hookNamed) ? copy(a) : a));
      for (const root of codeOf(item)) {
        transform(root, (n) => {
          if (isKeep(n, fn)) n.right = copy(n.right);
          if (isSet(n, fn)) n.arguments = n.arguments.map((a) => (t.isExpression(a) ? copy(a) : a));
          return null;
        });
      }
    }
  }
}

type Keep = t.AssignmentExpression & { left: t.MemberExpression };

/** `before.current = …` of a ref of the function. */
function isKeep(n: t.Node, fn: FunctionIR): n is Keep {
  return t.isAssignmentExpression(n, { operator: '=' }) && t.isMemberExpression(n.left) && t.isIdentifier(n.left.object) && t.isIdentifier(n.left.property, { name: 'current' }) && fn.bindings.get(fn.refs.get(n.left.object) ?? '')?.kind === 'ref';
}

/** `setBefore(…)` of a state of the function. */
function isSet(n: t.Node, fn: FunctionIR): n is t.CallExpression {
  if (!t.isCallExpression(n) || !t.isIdentifier(n.callee)) return false;
  const name = fn.refs.get(n.callee);
  return !!name && fn.items.some((i) => i.kind === 'state' && i.setter === name);
}

/** The code of an item that runs later or while rendering: its nodes that are no first value. */
function codeOf(item: ScriptItem): t.Node[] {
  if (item.kind === 'function' || item.kind === 'statement') return [item.node];
  if (item.kind === 'effect') return [item.body];
  if (item.kind === 'block') return item.statements;
  return item.kind === 'derived' ? [item.init] : [];
}

/** Whether a hook keeps what it is given at a place of its parameters, in a ref or a state of its own. */
function keepsArgument(hook: HookIR | null, index: number, hookNamed: (name: string) => HookIR | null, seen = new Set<HookIR>()): boolean {
  if (!hook || seen.has(hook)) return false;
  seen.add(hook);
  const param = hook.params[index];
  const id = t.isAssignmentPattern(param) ? param.left : param;
  if (!t.isIdentifier(id)) return false;
  let keeps = false;
  const isParam = (one: t.Identifier): boolean => hook.refs.get(one) === id.name;
  const look = (value: t.Expression | null): void => {
    if (value) copied(value, (one) => (isParam(one) ? (keeps = true) : false), true);
  };
  for (const item of hook.items) {
    if (item.kind === 'ref' || item.kind === 'state') look(item.init);
    if (item.kind === 'hook') item.call.arguments.forEach((a, i) => {
      if (t.isExpression(a) && keepsArgument(hookNamed(item.hook), i, hookNamed, seen)) look(a);
    });
    for (const root of codeOf(item)) t.traverseFast(root, (n) => {
      if (isKeep(n, hook)) look(n.right);
      if (isSet(n, hook)) for (const a of n.arguments) if (t.isExpression(a)) look(a);
    });
  }
  return keeps;
}

/** A value, or what a getter of it gives, with every live object that it holds as it is copied; `onlyLook` changes nothing. */
function copied(value: t.Expression, isLive: (id: t.Identifier) => boolean, onlyLook = false): t.Expression {
  const go = (e: t.Expression): t.Expression => copied(e, isLive, onlyLook);
  if (t.isArrowFunctionExpression(value) && !value.params.length && t.isExpression(value.body)) value.body = go(value.body);
  // (a live argument of a hook is read through its getter)
  const read = t.isCallExpression(value) && !value.arguments.length ? value.callee : value;
  if (t.isIdentifier(read) && isLive(read)) return onlyLook ? value : t.objectExpression([t.spreadElement(value)]);
  if (t.isObjectExpression(value)) for (const p of value.properties) if (t.isObjectProperty(p) && t.isExpression(p.value)) {
    const next = go(p.value);
    if (next !== p.value) Object.assign(p, { value: next, shorthand: false });
  }
  if (t.isArrayExpression(value)) value.elements = value.elements.map((e) => (t.isExpression(e) ? go(e) : e));
  if (t.isConditionalExpression(value)) Object.assign(value, { consequent: go(value.consequent), alternate: go(value.alternate) });
  if (t.isLogicalExpression(value)) Object.assign(value, { left: go(value.left), right: go(value.right) });
  if (t.isTSAsExpression(value) || t.isTSNonNullExpression(value) || t.isTSSatisfiesExpression(value)) value.expression = go(value.expression);
  return value;
}
