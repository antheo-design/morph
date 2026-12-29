import * as t from '@babel/types';
import { asNeutral } from '../../../form/calls.js';
import { asWrite } from '../../../form/names.js';
import { copy } from '../../../form/rename.js';
import { sameCode } from '../../../form/same.js';
import { namesOf, unwrap } from '../../../form/scope.js';
import type { FormAttr, FormComponent, FormEvent, FormNode } from '../../../form/types.js';
import { walkCode, walkComponent } from '../../../form/walk.js';
import { fieldType } from './events.js';
import { Facts } from './facts.js';
import type { Helpers } from './helpers.js';
import type { Asked } from './remedy.js';

type Element = Extract<FormNode, { kind: 'element' }>;

/** Kinds of `input` whose `value` nobody types. */
const NOT_TYPED = /^(hidden|button|submit|reset|image|checkbox|radio|file)$/;

/**
 * Fields. Elsewhere `value` is given to a field when the component is drawn, and what is typed stays. React holds a field at its
 * `value`: what is typed goes back unless the state takes it in. The two are the same where the field's own handler stores
 * exactly what was typed, so such a field is a controlled one. Any other text field keeps its own text and is given the
 * component's by a ref, which is what the source does. A field the source holds at its value by itself (`$controlled`) is
 * React's own kind of field.
 */
export function fields(of: FormComponent, asked: Asked, helpers: Helpers): void {
  const facts = new Facts(of, asked.source);
  walkComponent(of, {
    node(n) {
      if (n.kind !== 'element') return;
      composed(n, asked);
      if (isHeld(n)) return;
      if (n.tag === 'select') chosen(n, facts, asked);
      else if (n.tag === 'textarea') typed(n, facts, asked, helpers);
      else if (n.tag === 'input') {
        const type = fieldType(n);
        if (type === 'checkbox' || type === 'radio') ticked(n, facts, asked);
        else if (!NOT_TYPED.test(type ?? '')) typed(n, facts, asked, helpers);
      }
    },
  });
}

const attr = (n: Element, name: string): FormAttr | undefined => n.attrs.find((a) => a.name === name);

/** Takes out the mark of a field the source puts back to its value after each event, which React does with every such field. */
function isHeld(n: Element): boolean {
  const at = n.attrs.findIndex((a) => a.name === '$controlled');
  if (at < 0) return false;
  n.attrs.splice(at, 1);
  for (const e of n.events) if (e.after !== undefined && e.after > at) e.after -= 1;
  return true;
}

const isFixed = (a: FormAttr): boolean => a.value === true || t.isLiteral(a.value);

/** `v-model` waits while an input method is still composing, with one handler for typing and the same one for the end of that. */
function composed(n: Element, asked: Asked): void {
  for (const e of n.events.filter((x) => x.name === 'input')) {
    const h = e.handler;
    if (!t.isArrowFunctionExpression(h) || !t.isBlockStatement(h.body)) continue;
    const [guard, ...rest] = h.body.body;
    if (!t.isIfStatement(guard) || !asNeutral(guard.test, 'composing')) continue;
    const without = { ...h, body: t.blockStatement(rest) };
    const end = n.events.find((x) => x.name === 'compositionend' && sameCode(x.handler, without, { anyLocals: true }));
    if (!end) continue;
    h.body.body = rest;
    n.events.splice(n.events.indexOf(end), 1);
    asked.note('react-composing', 'While an input method is composing a character, the source waits with the text until it is there. React passes on every step.', e.at);
  }
}

/** A field someone types in. */
function typed(n: Element, facts: Facts, asked: Asked, helpers: Helpers): void {
  const value = attr(n, 'value');
  const [first] = n.children;
  if (n.tag === 'textarea' && !value && first?.kind === 'text' && n.children.length === 1) {
    n.attrs.push({ name: 'defaultValue', value: t.stringLiteral(first.value), at: first.at });
    n.children = [];
  }
  if (!value) return;
  if (isFixed(value)) {
    value.name = 'defaultValue';
    return;
  }
  const shown = value.value as t.Expression;
  const heard = n.events.filter((e) => e.name === 'input');
  if (heard.some((e) => stores(e, shown, fieldType(n) === 'number' || fieldType(n) === 'range', facts))) {
    value.value = present(shown, facts);
    return;
  }
  const from = rootOf(shown);
  if (heard.length && from !== null && facts.kind(from) === 'prop') {
    held(value, asked);
    value.value = present(shown, facts);
    return;
  }
  value.name = 'defaultValue';
  helpers.ref(n, helpers.call('showing', copy(shown)));
}

/** A box or a button to tick. */
function ticked(n: Element, facts: Facts, asked: Asked): void {
  const checked = attr(n, 'checked');
  if (!checked) return;
  if (isFixed(checked)) checked.name = 'defaultChecked';
  else if (!n.events.some((e) => /^(change|input|click)$/.test(e.name) && writesSourceOf(e, checked.value as t.Expression, facts))) held(checked, asked);
}

function chosen(n: Element, facts: Facts, asked: Asked): void {
  const value = attr(n, 'value');
  if (value && !isFixed(value)) {
    if (!n.events.some((e) => /^(change|input)$/.test(e.name) && writesSourceOf(e, value.value as t.Expression, facts))) held(value, asked);
    return;
  }
  if (value) value.name = 'defaultValue';
  // React has no `selected`: the select says which one it starts with
  for (const o of n.children) {
    const selected = o.kind === 'element' && o.tag === 'option' ? attr(o, 'selected') : undefined;
    if (o.kind !== 'element' || !selected || !isFixed(selected)) continue;
    o.attrs.splice(o.attrs.indexOf(selected), 1);
    const [text] = o.children;
    const given = attr(o, 'value')?.value ?? (text?.kind === 'text' ? t.stringLiteral(text.value.trim()) : null);
    if (given && given !== true && !value) n.attrs.push({ name: 'defaultValue', value: copy(given), at: selected.at });
  }
}

function held(a: FormAttr, asked: Asked): void {
  asked.note('react-controlled-field', `React holds this field at its ${a.name}: what someone does to it goes back unless ${a.name} takes it in. The source leaves it as it is.`, a.at);
}

/** React takes a field whose value is missing for one nobody controls. */
function present(shown: t.Expression, facts: Facts): t.Expression {
  const name = t.isIdentifier(shown) ? shown.name : null;
  if (!name) return shown;
  const prop = 'props' in facts.of ? facts.of.props.find((p) => p.name === name) : undefined;
  const step = facts.of.steps.find((s) => s.kind === 'cell' && s.name === name);
  const empty = prop ? prop.optional && !prop.fallback : step?.kind === 'cell' && (!step.init || t.isNullLiteral(step.init) || t.isIdentifier(step.init, { name: 'undefined' }));
  return empty ? t.logicalExpression('??', shown, t.stringLiteral('')) : shown;
}

function rootOf(e: t.Expression): string | null {
  let n: t.Node = unwrap(e);
  while (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) n = unwrap(n.object);
  return t.isIdentifier(n) ? n.name : null;
}

function pathOf(e: t.Expression): string[] | null {
  const n = unwrap(e);
  if (t.isIdentifier(n)) return [n.name];
  if ((!t.isMemberExpression(n) && !t.isOptionalMemberExpression(n)) || n.computed || !t.isIdentifier(n.property)) return null;
  const object = pathOf(n.object);
  return object && [...object, n.property.name];
}

function functionOf(e: FormEvent, facts: Facts): t.Function | null {
  const h = unwrap(e.handler);
  if (t.isArrowFunctionExpression(h) || t.isFunctionExpression(h)) return h;
  return t.isIdentifier(h) ? (facts.functions.get(h.name)?.node ?? null) : null;
}

/** Whether a handler always puts the text of the field where its `value` is read from. `number`: a field for numbers, which React compares as such. */
function stores(e: FormEvent, shown: t.Expression, number: boolean, facts: Facts): boolean {
  const fn = functionOf(e, facts);
  const path = pathOf(shown);
  const [param] = fn?.params ?? [];
  if (!fn || !path || !t.isIdentifier(param) || facts.kind(path[0]!) !== 'cell') return false;
  const isText = (v: t.Expression): boolean => {
    const x = unwrap(v);
    if (number && t.isCallExpression(x) && x.arguments.length === 1 && t.isIdentifier(x.callee) && /^(Number|parseFloat|\$looseNumber)$/.test(x.callee.name)) return isText(x.arguments[0] as t.Expression);
    const parts = pathOf(x);
    return parts?.length === 3 && parts[0] === param.name && /^(target|currentTarget)$/.test(parts[1]!) && (parts[2] === 'value' || (number && parts[2] === 'valueAsNumber'));
  };
  const puts = (value: t.Expression, rest: readonly string[]): boolean => {
    const [key, ...further] = rest;
    if (key === undefined) return isText(value);
    const v = unwrap(value);
    if (!t.isObjectExpression(v)) return false;
    const last = v.properties.findLast((p) => t.isSpreadElement(p) || namesOf(p.key)[0] === key || t.isStringLiteral(p.key, { value: key }));
    return t.isObjectProperty(last) && t.isExpression(last.value) && puts(last.value, further);
  };
  const body = t.isBlockStatement(fn.body) ? fn.body.body : [t.expressionStatement(fn.body)];
  for (const s of body) {
    const write = t.isExpressionStatement(s) ? asWrite(unwrap(s.expression)) : null;
    if (write && write.cell === path[0] && puts(write.value, path.slice(1))) return true;
    if (!t.isExpressionStatement(s) && !t.isVariableDeclaration(s)) return false;
  }
  return false;
}

/** Whether a handler writes something the shown value is worked out from. */
function writesSourceOf(e: FormEvent, shown: t.Expression, facts: Facts): boolean {
  const fn = functionOf(e, facts);
  if (!fn) return false;
  const from = new Set(facts.readBy(shown).flatMap((n) => (facts.kind(n) === 'cell' ? [n] : [...facts.sources(n)])));
  let found = false;
  const seen = new Set<t.Function>();
  const visit = (f: t.Function): void => {
    if (seen.has(f)) return;
    seen.add(f);
    walkCode(f, {
      enter: (n) => void (asWrite(n) && from.has(asWrite(n)!.cell) && (found = true)),
      name: (n) => void (facts.functions.has(n.name) && visit(facts.functions.get(n.name)!.node)),
    });
  };
  visit(fn);
  return found;
}
