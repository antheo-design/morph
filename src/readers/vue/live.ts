import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { copy } from '../../form/rename.js';
import { inScope, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import { placeIn } from './code.js';
import { boxOf } from '../../form/live/meaning.js';
import type { Site } from './site.js';
import { parts } from '../../form/live/shapes.js';
import { called, funcOf, id, isFunc, isMember, isUndefined, keyOf, memberKey, member, property, propertyName, standsAt } from '../../form/live/tree.js';

const SCRIPT = { world: 'script' } as const;

/** Where a composable takes a value, a ref or a function that gives the value alike (`MaybeRefOrGetter`). */
export interface Asks {
  itself: boolean;
  /** members of the object it takes that are such a place */
  members: ReadonlySet<string>;
}
const AS_IT_IS: Asks = { itself: false, members: new Set() };

/**
 * What a composable is given or gives back, what `provide` hands down and what `defineExpose` shows: places the other
 * side reads again and again. There Vue passes refs and getters, so that the reader sees each new value; the form
 * passes the value itself, which is live there by definition. A value read out on the spot (`useX(count.value)`) is the
 * one thing that is not live, and says so: `$initial(count)`.
 */
export function live(node: t.Expression, s: Site, asks = AS_IT_IS): t.Expression {
  const n = unwrap(node);
  const { code, report } = s;
  const m = code.meaning(n, SCRIPT);
  if (m?.is === 'ref') {
    code.tookChain(node);
    // whoever gets an element ref reads it through `.current` itself
    return m.cell.kind === 'element' && !m.path?.length ? standsAt(boxOf(m.cell), n) : code.read(placeIn(m), n)!;
  }
  if (m?.is === 'getter') {
    code.tookChain(node);
    return copy(m.value);
  }
  // a function of the setup is the same one all the time
  if (m?.is === 'plain') {
    const same = code.rewrite(copy(node), SCRIPT);
    return asks.itself && s.table.kinds.get(m.name) === 'function' ? standsAt(t.callExpression(same, []), node) : same;
  }
  if (m?.is === 'place' && m.cell.state && !m.path.length) {
    code.tookChain(node);
    return code.read(m, n)!;
  }
  if (m?.is === 'object') {
    const value = m.whole ? id(m.whole, n) : code.read(m, n);
    if (value) {
      code.tookChain(node);
      return value;
    }
    return liveObject(m.members, n, s) ?? code.rewrite(copy(node), SCRIPT);
  }
  if (t.isObjectExpression(n)) {
    report.took(n, node);
    return liveMembers(n, s, asks.members);
  }
  if (t.isArrayExpression(n) && n.elements.every((e) => t.isExpression(e))) {
    report.took(n, node);
    return standsAt(t.arrayExpression(n.elements.map((e) => live(e as t.Expression, s))), n);
  }
  if (isChoice(n)) return chosen(n, s) ?? once(node, s);
  if (isFunc(n)) {
    if (!asks.itself || n.params.length || n.async) return code.rewrite(copy(node), SCRIPT);
    const body = t.isBlockStatement(n.body) ? n.body : null;
    report.took(node, n, body, body?.body[0]);
    return code.rewrite(copy(called(n)), SCRIPT);
  }
  const made = madeHere(n, s);
  if (made) return made;
  const value = once(node, s);
  if (asks.itself && !parts(s.shapes.of(value)).every((x) => x.is !== 'unknown' && x.is !== 'function')) {
    report.trust('vue-value-or-getter', 'A value, a ref or a function that gives the value can stand here, and it cannot be told which this is; it is taken for the value.', node);
  }
  return value;
}

type Choice = t.ConditionalExpression | t.LogicalExpression;
const isChoice = (n: t.Node): n is Choice => t.isConditionalExpression(n) || t.isLogicalExpression(n);
const choicesOf = (n: Choice): [t.Expression, t.Expression] => (t.isConditionalExpression(n) ? [n.consequent, n.alternate] : [n.left, n.right]);

/** `menu || fallback`, `field ? { open } : null`: which of them it is, is settled when the component is set up, and what that one holds is seen live. */
function chosen(n: Choice, s: Site): t.Expression | null {
  const isObject = (e: t.Node): boolean => {
    const m = s.code.meaning(e, SCRIPT);
    return t.isObjectExpression(e) || (m?.is === 'object' && m.whole !== undefined);
  };
  const all = (e: t.Expression): t.Expression[] => {
    const inner = unwrap(e);
    return isChoice(inner) ? choicesOf(inner).flatMap(all) : [inner];
  };
  const ends = all(n);
  if (!ends.some(isObject) || !ends.every((e) => isObject(e) || isUndefined(e) || (t.isLiteral(e) && !t.isTemplateLiteral(e)))) return null;
  const write = (e: t.Expression): t.Expression => {
    const inner = unwrap(e);
    if (!isChoice(inner)) return live(e, s);
    s.report.took(e, inner);
    const [a, b] = choicesOf(inner).map(write) as [t.Expression, t.Expression];
    if (t.isLogicalExpression(inner)) return standsAt(t.logicalExpression(inner.operator, a, b), inner);
    return standsAt(t.conditionalExpression(isObject(inner.test) ? live(inner.test, s) : once(inner.test, s), a, b), inner);
  };
  return write(n);
}

/** `computed(() => a.value * 2)`, `toRef(() => props.x)`, `readonly(count)` written where the value is handed on. */
function madeHere(n: t.Node, s: Site): t.Expression | null {
  if (!t.isCallExpression(n)) return null;
  const vue = s.vue(n.callee);
  const [first, second] = n.arguments;
  if (!vue || !t.isExpression(first)) return null;
  const { report } = s;
  if ((vue === 'computed' || vue === 'toRef') && isFunc(unwrap(first)) && !second) {
    const fn = unwrap(first) as t.ArrowFunctionExpression;
    if (fn.params.length) return null;
    const value = called(fn);
    report.took(n, n.callee, fn, t.isBlockStatement(fn.body) ? fn.body : null, t.isBlockStatement(fn.body) ? fn.body.body[0] : null);
    return s.code.rewrite(copy(value), SCRIPT);
  }
  if (vue === 'readonly' || vue === 'shallowReadonly' || (vue === 'toRef' && !second)) {
    report.took(n, n.callee);
    return live(first, s);
  }
  if (vue === 'toRef' && t.isExpression(second)) {
    const place = s.code.meaning(memberOf(first, second), SCRIPT);
    if (!place) return null;
    report.took(n, n.callee, second);
    s.code.tookChain(first);
    return s.code.read(place, n);
  }
  if (vue === 'toRefs') {
    report.took(n, n.callee);
    return live(first, s);
  }
  return null;
}

/** `toRef(props, 'size')` names the member a chain would. */
export function memberOf(object: t.Expression, key: t.Expression): t.Expression {
  const name = unwrap(key);
  return t.isStringLiteral(name) ? member(object, name.value) : t.memberExpression(object, key, true);
}

function liveObject(members: ReadonlyMap<string, import('../../form/live/meaning.js').Meaning>, at: t.Node, s: Site): t.Expression | null {
  const out: t.ObjectProperty[] = [];
  for (const [key, m] of members) {
    const value = m.is === 'ref' ? s.code.read(placeIn(m), at) : m.is === 'object' ? liveObject(m.members, at, s) : s.code.read(m, at);
    if (!value) return null;
    out.push(property(key, value));
  }
  s.code.tookChain(at);
  return standsAt(t.objectExpression(out), at);
}

function liveMembers(n: t.ObjectExpression, s: Site, asked: ReadonlySet<string>): t.Expression {
  const { code, report } = s;
  const out: t.ObjectExpression['properties'] = [];
  const setters = new Map(n.properties.flatMap((p): [string, t.ObjectMethod][] => (t.isObjectMethod(p) && p.kind === 'set' && keyOf(p) !== null ? [[keyOf(p)!, p]] : [])));
  const getters = n.properties.filter((p): p is t.ObjectMethod => t.isObjectMethod(p) && p.kind === 'get');
  const ref = refObject(getters, n, setters, s);
  if (ref) return ref;
  for (const p of n.properties) {
    if (t.isSpreadElement(p)) {
      report.took(p);
      const value = live(p.argument, s);
      const inner = unwrap(value);
      if (t.isObjectExpression(inner)) out.push(...inner.properties);
      else out.push(standsAt(t.spreadElement(value), p));
      continue;
    }
    const key = keyOf(p);
    if (key === null) {
      out.push(code.rewrite(copy(p), SCRIPT));
      continue;
    }
    if (t.isObjectMethod(p) && p.kind === 'set') {
      report.loseAll('vue-setter-handed-on', `${key} can be set from outside through a setter here; the form hands on values and functions. Give a function that sets it.`, p);
      continue;
    }
    if (t.isObjectMethod(p) && p.kind === 'get') {
      const fn = funcOf(p)!;
      report.took(p, p.key, p.body, p.body.body[0]);
      out.push(standsAt(property(key, code.rewrite(copy(called(fn)), SCRIPT)), p));
      continue;
    }
    report.took(p, p.key);
    const asks = { itself: asked.has(key), members: AS_IT_IS.members };
    if (t.isObjectMethod(p)) out.push(standsAt(property(key, live(funcOf(p)!, s, asks)), p));
    else out.push(standsAt(t.objectProperty(propertyName(key), live(p.value as t.Expression, s, asks)), p));
  }
  for (const p of out) if (t.isObjectProperty(p)) p.shorthand = t.isIdentifier(p.key) && t.isIdentifier(p.value, { name: p.key.name });
  return standsAt(t.objectExpression(out), n);
}

/** `{ get current() { return el.value } }`: the ref itself, seen through `.current`. */
function refObject(getters: t.ObjectMethod[], n: t.ObjectExpression, setters: Map<string, t.ObjectMethod>, s: Site): t.Expression | null {
  const [get] = getters;
  if (!get || getters.length !== 1 || keyOf(get) !== 'current' || n.properties.length !== 1 + setters.size) return null;
  const value = called(funcOf(get)!);
  const m = s.code.meaning(value, SCRIPT);
  if (m?.is !== 'place' || m.path.length || (m.cell.kind !== 'element' && m.cell.kind !== 'box')) return null;
  const set = setters.get('current');
  if (setters.size && !(set && setsTheSame(set, value, s))) return null;
  s.report.took(n);
  s.report.leftOut(get);
  if (set) s.report.leftOut(set);
  return standsAt(boxOf(m.cell), n);
}

/** `set current(next) { el.value = next }` beside a getter of the same place. */
function setsTheSame(set: t.ObjectMethod, place: t.Expression, s: Site): boolean {
  const [param] = set.params;
  const only = set.body.body.length === 1 ? set.body.body[0] : null;
  const write = t.isExpressionStatement(only) ? only.expression : null;
  if (!t.isIdentifier(param) || !t.isAssignmentExpression(write, { operator: '=' }) || !t.isIdentifier(unwrap(write.right), { name: param.name })) return false;
  const [a, b] = [s.code.meaning(write.left, SCRIPT), s.code.meaning(place, SCRIPT)];
  return a?.is === 'place' && b?.is === 'place' && a.cell === b.cell && !a.path.length && !b.path.length;
}

/** A value worked out once, when the code around it runs. */
function once(node: t.Expression, s: Site): t.Expression {
  const reads = readsState(node, s);
  const value = s.code.rewrite(copy(node), SCRIPT);
  return reads ? standsAt(neutral('initial', value), node) : value;
}

/** Whether code reads something that can change, now and not in a function that runs later. */
export function readsState(node: t.Node, s: Site): boolean {
  let found = false;
  walkCode(copy(node), {
    enter(n, place) {
      if (found) return false;
      if (t.isFunction(n) && !runsAtOnce(n, place.parent)) return false;
      if (!t.isIdentifier(n) && !isMember(n)) return undefined;
      const m = s.code.meaning(n, SCRIPT, place.scope);
      if (t.isIdentifier(n) && inScope(place.scope, n.name)) return undefined;
      if (!m || isUndefined(n)) return undefined;
      if (m.is === 'place') found = canChange(m.cell.kind);
      // a function of the setup may read anything
      else if (m.is === 'plain') found = s.table.kinds.get(m.name) === 'function';
      else if (m.is === 'attrs' || m.is === 'slot') found = true;
      else if (m.is === 'object' && !(isMember(place.parent) && memberKey(place.parent) !== null)) found = [...m.members.values()].some((x) => x.is === 'place');
      return found || isMember(n) ? false : undefined;
    },
  });
  return found;
}

function canChange(kind: string): boolean {
  return kind !== 'element' && kind !== 'id';
}

/** `list.map((x) => …)`: a function that is called while the expression is worked out. */
export function runsAtOnce(fn: t.Function, parent: t.Node | null): boolean {
  if (!t.isCallExpression(parent) && !t.isOptionalCallExpression(parent)) return false;
  if (parent.callee === fn) return true;
  const callee = unwrap(parent.callee as t.Expression);
  return isMember(callee) && /^(?:map|filter|find|findLast|findIndex|findLastIndex|some|every|reduce|reduceRight|flatMap|forEach|sort|toSorted|from)$/.test(memberKey(callee) ?? '');
}
