import type { DirectiveNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { allNames, copy, freshName } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormAttr, FormEvent } from '../../form/types.js';
import { modifiersOf, notWhileComposing, targetOf } from './events.js';
import { openList } from './lists.js';
import { camelize, eventProp } from './names.js';
import { only, parts, present, type Shape } from '../../form/live/shapes.js';
import { id } from '../../form/live/tree.js';
import { attribute, directive, how, isDirective, isElement, type Around, type El, type Owner } from './view.js';

/** The value a `v-model` shows and the listeners that write it. */
export interface Model {
  attrs: FormAttr[];
  events: FormEvent[];
}

/** The code of a `v-model`: read as a value, and written with another one. */
interface Bound {
  value: t.Expression;
  /** `value` as code of the form already; the name of the event is one nothing in the code uses */
  write: (next: t.Expression) => t.Expression;
  event: string;
}

function boundTo(d: DirectiveNode, around: Around, o: Owner): Bound | null {
  const written = o.markup.written(d);
  if (written?.is !== 'expression') return null;
  const target = unwrap(written.node);
  if (!t.isIdentifier(target) && !t.isMemberExpression(target)) {
    o.report.loseAll('vue-model-target', 'v-model needs a name or a member it can write; this is another kind of expression.', d);
    return null;
  }
  const probe = o.code.assign(copy(written.node), t.identifier('undefined'), how(around));
  if (!probe) {
    o.report.loseAll('vue-model-target', 'What v-model writes here has no write in the form.', d);
    return null;
  }
  return {
    value: o.code.rewrite(copy(written.node), how(around)),
    write: (next) => o.code.assign(copy(written.node), next, how(around)) ?? probe,
    event: freshName('event', new Set([...allNames(written.node), ...o.taken])),
  };
}

/** `v-model` on a field, as the attribute and the listeners Vue puts there. */
export function fieldModel(d: DirectiveNode, el: El, around: Around, o: Owner): Model | null {
  const bound = boundTo(d, around, o);
  if (!bound) return null;
  const at = o.report.at(d);
  const modifiers = modifiersOf(d);
  const unknown = modifiers.filter((m) => m !== 'lazy' && m !== 'trim' && m !== 'number');
  if (unknown.length) o.report.lose('vue-model-modifier', `v-model has no modifier called ${unknown[0]} on a field.`, d);
  const attr = (name: string, value: t.Expression): FormAttr => ({ name, value, at });
  const listen = (name: string, body: t.Statement[]): FormEvent => ({ name, handler: t.arrowFunctionExpression([id(bound.event)], t.blockStatement(body)), capture: false, passive: false, first: [], at });
  const does = (e: t.Expression): t.Statement => t.expressionStatement(e);

  const typed = attribute(el, 'type');
  if (typed && isDirective(typed)) {
    o.report.loseAll('vue-model-type', 'The type of this field is worked out while the page runs, and v-model does another thing for each type.', d);
    return null;
  }
  const type = typed?.value?.content ?? 'text';
  if (el.tag === 'select') return select(d, el, bound, modifiers, around, o, attr, listen);
  if (el.tag === 'input' && type === 'checkbox') return checkbox(d, el, bound, around, o, attr, listen);
  if (el.tag === 'input' && type === 'radio') {
    const own = ownValue(el, around, o) ?? t.stringLiteral('on');
    return { attrs: [attr('checked', same(bound.value, own, around, o))], events: [listen('change', [does(bound.write(copy(own)))])] };
  }
  if (el.tag !== 'input' && el.tag !== 'textarea') {
    o.report.loseAll('vue-model-element', `v-model does not work on a <${el.tag}>.`, d);
    return null;
  }

  const text = targetOf(bound.event, 'value');
  const trimmed = modifiers.includes('trim') ? t.callExpression(t.memberExpression(text, t.identifier('trim')), []) : text;
  // a field of type number is read as a number also without the modifier
  const asNumber = modifiers.includes('number') || type === 'number';
  const next = (): t.Expression => copy(asNumber ? neutral('looseNumber', trimmed) : trimmed);
  const events: FormEvent[] = [];
  if (modifiers.includes('lazy')) events.push(listen('change', [does(bound.write(next()))]));
  else {
    events.push(listen('input', [notWhileComposing(bound.event), does(bound.write(next()))]));
    events.push(listen('compositionend', [does(bound.write(next()))]));
  }
  // leaving the field shows the text as it was kept
  if (modifiers.includes('trim') || asNumber) events.push(listen('change', [does(t.assignmentExpression('=', targetOf(bound.event, 'value'), next()))]));
  return { attrs: [attr('value', bound.value)], events };
}

type MakeAttr = (name: string, value: t.Expression) => FormAttr;
type Listen = (name: string, body: t.Statement[]) => FormEvent;

function checkbox(d: DirectiveNode, el: El, bound: Bound, around: Around, o: Owner, attr: MakeAttr, listen: Listen): Model | null {
  const shape = present(o.shapes.of(bound.value, around.shapes));
  const on = targetOf(bound.event, 'checked');
  const own = ownValue(el, around, o) ?? t.stringLiteral('on');
  const write = (value: t.Expression): t.Statement => t.expressionStatement(bound.write(value));
  if (only(shape, 'list')) {
    // the list holds the value of every box that is on
    const holds = has(bound.value, own, around, o);
    const item = freshName('kept', new Set([...allNames(own, bound.value), ...o.taken]));
    const others = t.callExpression(t.memberExpression(copy(bound.value), t.identifier('filter')), [t.arrowFunctionExpression([id(item)], t.unaryExpression('!', same(id(item), copy(own), around, o)))]);
    const added = t.arrayExpression([t.spreadElement(copy(bound.value)), copy(own)]);
    return {
      attrs: [attr('checked', holds)],
      events: [listen('change', [t.ifStatement(on, t.ifStatement(t.unaryExpression('!', copy(holds)), write(added)), write(others))])],
    };
  }
  if (only(shape, 'set')) {
    const next = freshName('next', new Set([...allNames(own, bound.value), ...o.taken]));
    const call = (name: string): t.Expression => t.callExpression(t.memberExpression(id(next), t.identifier(name)), [copy(own)]);
    return {
      attrs: [attr('checked', t.callExpression(t.memberExpression(bound.value, t.identifier('has')), [own]))],
      events: [
        listen('change', [
          t.variableDeclaration('const', [t.variableDeclarator(id(next), t.newExpression(t.identifier('Set'), [copy(bound.value)]))]),
          t.ifStatement(on, t.expressionStatement(call('add')), t.expressionStatement(call('delete'))),
          write(id(next)),
        ]),
      ],
    };
  }
  const yes = bareValue(el, 'true-value', around, o);
  const no = bareValue(el, 'false-value', around, o);
  if (!yes && !no) {
    if (parts(shape).some((p) => p.is === 'list' || p.is === 'set' || p.is === 'unknown')) {
      o.report.loseAll('vue-model-kind', 'v-model on a checkbox does another thing for a list, a set and a yes or no, and which this is cannot be told; give the ref a type.', d);
      return null;
    }
    const checked = only(shape, 'boolean') ? bound.value : neutral('looseEqual', bound.value, t.booleanLiteral(true));
    return { attrs: [attr('checked', checked)], events: [listen('change', [write(on)])] };
  }
  const is = yes ?? t.booleanLiteral(true);
  return { attrs: [attr('checked', same(bound.value, is, around, o))], events: [listen('change', [write(t.conditionalExpression(on, copy(is), no ?? t.booleanLiteral(false)))])] };
}

function select(d: DirectiveNode, el: El, bound: Bound, modifiers: string[], around: Around, o: Owner, attr: MakeAttr, listen: Listen): Model | null {
  const odd = optionValue(el, around, o);
  if (odd) {
    o.report.loseAll('vue-select-value', 'An option of this select has a value that may not be a string. Vue gives v-model the value itself, and the page only its text; use strings, or look the value up by the text.', d);
    return null;
  }
  const number = (value: t.Expression): t.Expression => (modifiers.includes('number') ? neutral('looseNumber', value) : value);
  const multiple = attribute(el, 'multiple');
  const shown = attr('value', bound.value);
  if (!multiple) return { attrs: [shown], events: [listen('change', [t.expressionStatement(bound.write(number(targetOf(bound.event, 'value'))))])] };
  const option = t.identifier('option');
  const chosen = t.callExpression(t.memberExpression(t.identifier('Array'), t.identifier('from')), [
    targetOf(bound.event, 'selectedOptions'),
    t.arrowFunctionExpression([option], number(t.memberExpression(t.identifier('option'), t.identifier('value')))),
  ]);
  const set = only(present(o.shapes.of(bound.value, around.shapes)), 'set');
  return {
    attrs: [set ? attr('value', t.arrayExpression([t.spreadElement(bound.value)])) : shown],
    events: [listen('change', [t.expressionStatement(bound.write(set ? t.newExpression(t.identifier('Set'), [chosen]) : chosen))])],
  };
}

/** The first option whose value is not known to be a string. */
function optionValue(el: El, around: Around, o: Owner): El | null {
  for (const c of el.children) {
    if (!isElement(c)) continue;
    if (c.tag !== 'option') {
      const inside = optionValue(c, scopeOfList(c, around, o), o);
      if (inside) return inside;
      continue;
    }
    const value = attribute(c, 'value');
    if (!value || !isDirective(value)) continue;
    const written = o.markup.written(value);
    if (written?.is !== 'expression') continue;
    const inner = scopeOfList(c, around, o);
    if (!only(o.shapes.of(o.code.rewrite(copy(written.node), how(inner)), inner.shapes), 'string')) return c;
  }
  return null;
}

/** The kinds of the names a `v-for` on this element declares, before the list itself is read. */
function scopeOfList(el: El, around: Around, o: Owner): Around {
  const list = directive(el, 'for');
  const written = list ? o.markup.written(list) : null;
  return list && written?.is === 'for' ? openList(written, around, o, list).inner : around;
}

/** The value of a box or radio button of its own. */
function ownValue(el: El, around: Around, o: Owner): t.Expression | null {
  return bareValue(el, 'value', around, o);
}

function bareValue(el: El, name: string, around: Around, o: Owner): t.Expression | null {
  const p = attribute(el, name) ?? attribute(el, camelize(name));
  if (!p) return null;
  if (!isDirective(p)) return t.stringLiteral(p.value?.content ?? '');
  const written = o.markup.written(p);
  return written?.is === 'expression' ? o.code.rewrite(copy(written.node), how(around)) : null;
}

/** `a === b` where both are known to be text, numbers or yes and no of one kind; else Vue's own comparison. */
function same(a: t.Expression, b: t.Expression, around: Around, o: Owner): t.Expression {
  const kinds = new Set<Shape['is']>([...parts(o.shapes.of(a, around.shapes)), ...parts(o.shapes.of(b, around.shapes))].map((p) => p.is).filter((k) => k !== 'nothing'));
  const [kind] = kinds;
  return kinds.size === 1 && (kind === 'string' || kind === 'number' || kind === 'boolean') ? t.binaryExpression('===', a, b) : neutral('looseEqual', a, b);
}

function has(list: t.Expression, value: t.Expression, around: Around, o: Owner): t.Expression {
  const shape = present(o.shapes.of(list, around.shapes));
  const items = shape.is === 'list' ? shape.of : null;
  const kind = items && parts(o.shapes.of(value, around.shapes)).length === 1 ? o.shapes.of(value, around.shapes).is : null;
  if (items && kind && items.is === kind && (kind === 'string' || kind === 'number')) return t.callExpression(t.memberExpression(copy(list), t.identifier('includes')), [copy(value)]);
  const item = freshName('held', new Set([...allNames(list, value), ...o.taken]));
  return t.callExpression(t.memberExpression(copy(list), t.identifier('some')), [t.arrowFunctionExpression([id(item)], neutral('looseEqual', id(item), copy(value)))]);
}

/** `v-model` on a component: the prop `modelValue` (or the one it names) and the event that asks for another value. */
export function componentModel(d: DirectiveNode, around: Around, o: Owner): Model | null {
  const bound = boundTo(d, around, o);
  if (!bound) return null;
  if (d.arg && !('isStatic' in d.arg && d.arg.isStatic)) {
    o.report.loseAll('vue-dynamic-model', 'The name of the prop v-model binds is worked out while the page runs.', d);
    return null;
  }
  const at = o.report.at(d);
  const name = d.arg && 'content' in d.arg ? String(d.arg.content) : 'modelValue';
  const modifiers = modifiersOf(d);
  const value = freshName('value', new Set([...allNames(bound.value), ...o.taken]));
  // Vue's emit trims and turns to a number before it calls the listener, trim first
  let next: t.Expression = id(value);
  const text = (then: t.Expression): t.Expression => t.conditionalExpression(t.binaryExpression('===', t.unaryExpression('typeof', id(value)), t.stringLiteral('string')), then, id(value));
  if (modifiers.includes('trim')) next = text(t.callExpression(t.memberExpression(id(value), t.identifier('trim')), []));
  if (modifiers.includes('number')) next = neutral('looseNumber', next);
  const attrs: FormAttr[] = [{ name: camelize(name), value: bound.value, at }];
  if (modifiers.length) {
    attrs.push({ name: name === 'modelValue' ? 'modelModifiers' : `${camelize(name)}Modifiers`, value: t.objectExpression(modifiers.map((m) => t.objectProperty(t.identifier(m), t.booleanLiteral(true)))), at });
  }
  const handler = t.arrowFunctionExpression([id(value)], bound.write(next));
  return { attrs, events: [{ name: eventProp(`update:${name}`), handler, capture: false, passive: false, first: [], at }] };
}
