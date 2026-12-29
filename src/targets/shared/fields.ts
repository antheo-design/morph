import * as t from '@babel/types';
import { unwrap } from '../../ir/lower.js';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR } from '../../ir/model.js';
import { forEachElement } from '../../ir/radix.js';

/**
 * What React does for a form field and the other frameworks do not do by themselves. A field with `value` or `checked`
 * is controlled: after every event React puts the component's value back, whatever the handler made of what was typed. A
 * field with `defaultValue` or `defaultChecked` only starts on it: later renders leave alone what the person did.
 */

const FIELD = /^(input|textarea|select)$/;
/** Input types nobody types into, or whose value the page may not set. */
const NOT_TYPED = /^(hidden|submit|button|reset|image|file)$/;
const TICK = /^(checkbox|radio)$/;

type Given = Extract<AttrNode, { kind: 'static' | 'expr' | 'bool' }>;
/** An attribute that gives a value: not a listener, a spread, a ref or a style. */
export const isGiven = (a: AttrNode): a is Given => a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool';
const given = (attrs: readonly AttrNode[], name: string): Given | undefined => attrs.find((a): a is Given => isGiven(a) && a.name === name);
const typeOf = (attrs: readonly AttrNode[]): string | null => {
  const type = given(attrs, 'type');
  return type?.kind === 'static' ? type.value : null;
};
const isLiteral = (e: t.Expression): boolean => {
  const x = unwrap(e);
  return t.isLiteral(x) && !(t.isTemplateLiteral(x) && x.expressions.length > 0);
};

/** HTML has no `value` attribute for these: it is a property, and one written in the markup shows nothing. */
const VALUE_IS_PROPERTY = /^(select|textarea)$/;

/** An attribute that is the same for good: one written out, not a listener or a value of the component's. */
export const isStill = (a: AttrNode): boolean => a.kind === 'static' || a.kind === 'bool' || (a.kind === 'expr' && isLiteral(a.expr));

/**
 * Whether an attribute is a field's starting value that the framework would go on writing (`defaultValue={user.name}`),
 * or would not set at all. One written out as a literal is set once by every framework, but for a field that also
 * takes a spread in Vue, whose update writes every `value` again, and but for the value of a `<select>` or
 * `<textarea>` (whose tag is given as `asMarkup`) where the framework writes literals as HTML: Angular's template does
 * that with every one, Vue's compiler with a run of elements that never change.
 */
export function startsOn(a: AttrNode, attrs: readonly AttrNode[], spreadWritesAgain = false, asMarkup = ''): boolean {
  if (!isGiven(a)) return false;
  if (a.kind === 'expr' && !isLiteral(a.expr)) return !!a.starts;
  if (a.kind !== 'bool' && a.name === 'value' && VALUE_IS_PROPERTY.test(asMarkup) && !(a.kind === 'expr' && a.held)) return true;
  return !!a.starts && spreadWritesAgain && attrs.some((x) => x.kind === 'spread');
}

/** The rest of its props among what a spread gives: `{...rest}`, or in an object written there. */
const spreadsRest = (e: t.Expression, rest: string): boolean => {
  const x = unwrap(e);
  return t.isIdentifier(x, { name: rest }) || (t.isObjectExpression(x) && x.properties.some((p) => t.isSpreadElement(p) && spreadsRest(p.argument, rest)));
};

/**
 * The DOM event a caller's `onChange` is, on a component that passes it to a field with the rest of its props
 * (`<Input onChange={…} />`, whose `<input>` takes `{...rest}`), through as many components as it goes. React's onChange
 * on a text field is told of each letter, which is the DOM's `input`. Null where the component takes onChange by name,
 * or its rest reaches no field.
 */
export function passedChange(child: ComponentIR | null, attrs: readonly AttrNode[], childOf: (parent: ComponentIR, tag: string) => ComponentIR | null, seen: ReadonlySet<ComponentIR> = new Set()): 'input' | 'change' | null {
  const rest = child?.rest;
  if (!child || !rest || seen.has(child) || child.props.some((p) => p.key === 'onChange')) return null;
  let found: 'input' | 'change' | null = null;
  forEachElement(child, (n) => {
    if (found || !n.attrs.some((a) => a.kind === 'spread' && spreadsRest(a.expr, rest))) return;
    // the type the caller gives goes before the field's own
    const typed = [given(attrs, 'type'), given(n.attrs, 'type')].filter((a) => a !== undefined);
    if (n.component) found = passedChange(childOf(child, n.tag), typed, childOf, new Set([...seen, child]));
    else if (n.tag === 'textarea') found = 'input';
    else if (n.tag === 'select') found = 'change';
    else if (n.tag === 'input') found = typed[0]?.kind === 'static' && (TICK.test(typed[0].value) || typed[0].value === 'file') ? 'change' : 'input';
  });
  return found;
}

/** The value an attribute gives, as an expression. */
export const givenValue = (a: Given): t.Expression => (a.kind === 'expr' ? a.expr : a.kind === 'static' ? t.stringLiteral(a.value) : t.booleanLiteral(true));

/**
 * The attribute React controls the field by (`value`, or `checked` on a box), where the handler may leave the state as
 * it was or store something else than what the field shows. A handler that always stores exactly that has nothing to
 * put back, so the plain field stays plain. Null for every other element.
 */
export const heldOf = (n: ElementNode): Extract<Given, { kind: 'expr' }> | undefined => (n.component ? undefined : n.attrs.find((a): a is Extract<Given, { kind: 'expr' }> => a.kind === 'expr' && !!a.held));

/** Finds them, while the handlers are still as React has them: the writers put setters and state in their own words. */
export function markHeldFields(mod: ModuleIR): void {
  for (const comp of mod.components) {
    forEachElement(comp, (n) => {
      holdLiteral(n);
      const held = heldBy(n, comp);
      if (held) held.held = true;
    });
  }
}

/** A literal the field is held at while it can be edited (`value="b" onChange={…}`) is a value like any other. */
function holdLiteral(n: ElementNode): void {
  if (n.component || !FIELD.test(n.tag) || !n.attrs.some((a) => a.kind === 'event' && (a.react === 'onChange' || a.react === 'onInput'))) return;
  const type = n.tag === 'input' ? typeOf(n.attrs) : null;
  if (type && (NOT_TYPED.test(type) || TICK.test(type))) return;
  n.attrs = n.attrs.map((a) => (a.kind === 'static' && a.name === 'value' && !a.starts ? { kind: 'expr', name: a.name, expr: t.stringLiteral(a.value) } : a));
}

function heldBy(n: ElementNode, comp: ComponentIR): Extract<Given, { kind: 'expr' }> | null {
  if (n.component || !FIELD.test(n.tag)) return null;
  const type = n.tag === 'input' ? typeOf(n.attrs) : null;
  if (type && NOT_TYPED.test(type)) return null;
  const checked = n.tag === 'input' ? given(n.attrs, 'checked') : undefined;
  const isTick = type ? TICK.test(type) : !!checked;
  const held = isTick ? checked : given(n.attrs, 'value');
  if (held?.kind !== 'expr' || held.starts) return null;
  if (['readonly', 'disabled'].some((name) => given(n.attrs, name)?.kind === 'bool')) return null;
  const edits = n.attrs.filter((a) => a.kind === 'event' && !a.capture && (a.react === 'onChange' || a.react === 'onInput'));
  const stored = edits.some((a) => a.kind === 'event' && storesWhatIsShown(a.handler, held.expr, n.attrs, isTick, type === 'radio', comp));
  return stored ? null : held;
}

type Fn = t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration;
const isFn = (n: t.Node | null | undefined): n is Fn => t.isArrowFunctionExpression(n) || t.isFunctionExpression(n) || t.isFunctionDeclaration(n);

/** The function a handler is: written in place, or one the component declares. */
function functionOf(handler: t.Expression, comp: ComponentIR): Fn | null {
  const x = unwrap(handler);
  if (isFn(x)) return x;
  if (!t.isIdentifier(x)) return null;
  const name = comp.refs.get(x) ?? x.name;
  const item = comp.items.find((i) => i.kind === 'function' && i.name === name);
  return item?.kind === 'function' ? item.node : null;
}

const same = (a: t.Node, b: t.Node): boolean => t.isNodesEquivalent(t.isExpression(a) ? unwrap(a) : a, t.isExpression(b) ? unwrap(b) : b);

/** Whether the handler, however it runs, sets the state behind `shown` to exactly what the field shows now. */
function storesWhatIsShown(handler: t.Expression, shown: t.Expression, attrs: readonly AttrNode[], isTick: boolean, isRadio: boolean, comp: ComponentIR): boolean {
  const fn = functionOf(handler, comp);
  if (!fn || fn.async || fn.generator) return false;
  const event = t.isIdentifier(fn.params[0]) ? fn.params[0].name : null;
  // `checked={size === 'l'}` on a radio shows the state it is compared with
  let state = unwrap(shown);
  let picks: t.Expression | null = null;
  if (isRadio && t.isBinaryExpression(state, { operator: '===' }) && t.isExpression(state.left)) {
    const left = unwrap(state.left);
    const right = unwrap(state.right);
    const isState = (e: t.Expression): boolean => t.isIdentifier(e) && comp.bindings.get(comp.refs.get(e) ?? e.name)?.kind === 'state';
    if (!isState(left) && !isState(right)) return false;
    [state, picks] = isState(left) ? [left, right] : [right, left];
  }
  // the state itself, or one member of an object in it (`form.name`)
  const path = t.isMemberExpression(state) && !state.computed && t.isIdentifier(state.property) ? state.property.name : null;
  const root = path && t.isMemberExpression(state) ? unwrap(state.object) : state;
  if (!t.isIdentifier(root)) return false;
  const name = comp.refs.get(root) ?? root.name;
  if (comp.bindings.get(name)?.kind !== 'state') return false;

  const locals = new Map<string, t.Expression>();
  const field = isTick ? 'checked' : 'value';
  /** `e.target.value`, `e.currentTarget.value`, or a const that holds it */
  const isTyped = (e: t.Expression, member = field): boolean => {
    const x = unwrap(e);
    if (t.isIdentifier(x)) return locals.has(x.name) && isTyped(locals.get(x.name)!, member);
    if (!t.isMemberExpression(x) || x.computed || !t.isIdentifier(x.property, { name: member })) return false;
    const of = unwrap(x.object as t.Expression);
    if (t.isIdentifier(of)) return locals.has(of.name) && isTarget(locals.get(of.name)!);
    return isTarget(of);
  };
  const isTarget = (e: t.Expression): boolean => {
    const x = unwrap(e);
    return t.isMemberExpression(x) && !x.computed && t.isIdentifier(x.property) && /^(target|currentTarget)$/.test(x.property.name) && t.isIdentifier(unwrap(x.object as t.Expression)) && event !== null && t.isIdentifier(unwrap(x.object as t.Expression), { name: event });
  };
  /** what the state's member (or the state) becomes, with `before` naming the state as it was */
  const isShown = (e: t.Expression, before: t.Node): boolean => {
    const x = unwrap(e);
    if (!isTick) return isTyped(x);
    if (isRadio) return picks !== null && (same(x, picks) || (isTyped(x, 'value') && !!given(attrs, 'value') && same(givenValue(given(attrs, 'value')!), picks)));
    return isTyped(x) || (t.isUnaryExpression(x, { operator: '!' }) && same(x.argument, before));
  };
  const keyIsPath = (p: t.ObjectProperty): boolean => {
    if (!p.computed) return t.isIdentifier(p.key, { name: path! }) || t.isStringLiteral(p.key, { value: path! });
    const named = given(attrs, 'name');
    return t.isExpression(p.key) && named?.kind === 'static' && named.value === path && isTyped(p.key, 'name');
  };
  const becomes = (next: t.Expression, before: t.Node): boolean => {
    const x = unwrap(next);
    if (path === null) return isShown(x, before);
    if (!t.isObjectExpression(x)) return false;
    const last = x.properties.at(-1);
    return x.properties.length > 1 && t.isSpreadElement(x.properties[0]) && t.isObjectProperty(last) && t.isExpression(last.value) && keyIsPath(last) && isShown(last.value, t.memberExpression(before as t.Expression, t.identifier(path)));
  };
  const isStore = (e: t.Expression): boolean => {
    const call = unwrap(e);
    if (!t.isCallExpression(call) || !t.isIdentifier(call.callee) || call.arguments.length !== 1) return false;
    const setter = comp.bindings.get(comp.refs.get(call.callee) ?? call.callee.name);
    const next = call.arguments[0];
    if (setter?.kind !== 'setter' || setter.state !== name || !t.isExpression(next)) return false;
    const x = unwrap(next);
    if (!isFn(x)) return becomes(x, root);
    return t.isIdentifier(x.params[0]) && t.isExpression(x.body) && becomes(x.body, x.params[0]);
  };

  if (t.isExpression(fn.body)) return isStore(fn.body);
  let sets = 0;
  t.traverseFast(fn.body, (n) => {
    if (t.isCallExpression(n) && t.isIdentifier(n.callee) && comp.bindings.get(comp.refs.get(n.callee) ?? n.callee.name)?.state === name) sets++;
  });
  if (sets !== 1) return false;
  for (const s of fn.body.body) {
    if (t.isExpressionStatement(s)) {
      if (isStore(s.expression)) return true;
      continue;
    }
    if (!t.isVariableDeclaration(s, { kind: 'const' })) return false;
    for (const d of s.declarations) {
      if (t.isIdentifier(d.id) && d.init) locals.set(d.id.name, d.init);
      // `const { value } = e.target`
      else if (t.isObjectPattern(d.id) && d.init) {
        for (const p of d.id.properties) if (t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) && t.isIdentifier(p.value)) locals.set(p.value.name, t.memberExpression(d.init, p.key));
      }
    }
  }
  return false;
}
