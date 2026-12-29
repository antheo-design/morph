import type { AttributeNode, DirectiveNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { allNames, copy, freeNames, freshName } from '../../form/rename.js';
import { namesOf, unwrap } from '../../form/scope.js';
import type { FormNode } from '../../form/types.js';
import { elementNode, Given } from './element.js';
import { anew } from '../../form/live/branches.js';
import { together } from '../../form/live/listeners.js';
import type { Meaning } from '../../form/live/meaning.js';
import { componentModel } from './models.js';
import { BOOLEAN_ATTRIBUTES, camelize, componentProp, hyphenate, slotProp } from './names.js';
import { only, parts, type Shape } from '../../form/live/shapes.js';
import { isMember, isStill, keyOf, member, memberKey, propertyName, standsAt } from '../../form/live/tree.js';
import { shownBy } from './vnodes.js';
import { attribute, directive, expressionOf, how, isDirective, isElement, isText, valueOf, viewOf, type Around, type ChildFacts, type El, type Owner, type Tag } from './view.js';

type ComponentNode = Extract<FormNode, { kind: 'component' }>;
type Slots = ComponentNode['slots'];

/** A tag that is not an element: one of the project's components, a package's, Vue's own, or one picked by a value. */
export function componentNode(el: El, around: Around, o: Owner): FormNode[] {
  if (el.tag === 'component' || el.tag === 'Component') return pickedNode(el, around, o);
  return fromTag(el, o.tag(el.tag), around, o);
}

function fromTag(el: El, tag: Tag, around: Around, o: Owner): FormNode[] {
  switch (tag.is) {
    case 'motion':
      return [elementNode(el, tag.tag, true, around, o)];
    case 'presence': {
      const given = new Given(el, around, o, 'component');
      const attrs = [...given.attrs, ...given.events.map((e) => ({ name: e.name, value: e.handler, at: e.at }))];
      return [{ kind: 'presence', attrs, children: content(el, around, o, null).flatMap((s) => (s.name === 'children' ? s.children : [])), at: o.report.at(el) }];
    }
    case 'content':
      return viewOf(el.children, around, o);
    case 'vue':
      return tag.name === 'Teleport' ? portalNode(el, around, o) : [named(el, o.ofVue(tag.name), null, null, around, o)];
    case 'value':
      return [named(el, tag.name, tag.picks, null, around, o)];
    case 'component':
      return [named(el, tag.name, null, tag.file ? o.child(tag.file) : null, around, o, tag.file !== null, tag.from)];
    case 'unknown':
      o.report.lose('vue-global-component', `<${el.tag}> is not imported here; a component registered for the whole app cannot be found from this file.`, el);
      return [named(el, el.tag, null, null, around, o)];
  }
}

/** `<component :is="…">` */
function pickedNode(el: El, around: Around, o: Owner): FormNode[] {
  const is = attribute(el, 'is');
  if (!is) {
    o.report.loseAll('vue-component-is', '<component> without :is draws nothing Vue can name.', el);
    return [];
  }
  const value = valueOf(is, around, o);
  if (!value) return [];
  const markup = drawnBefore(value, el, around, o);
  if (markup) return markup;
  const bare = unwrap(value);
  if (t.isStringLiteral(bare)) {
    const tag = o.tag(bare.value.replace(/^vue:/, ''));
    return tag.is === 'unknown' ? [elementNode(el, bare.value, false, around, o)] : fromTag(el, tag, around, o);
  }
  const name = pathName(bare);
  const written = isDirective(is) ? o.markup.written(is) : null;
  if (t.isIdentifier(bare) && written?.is === 'expression' && t.isIdentifier(unwrap(written.node))) {
    const tag = o.tag((unwrap(written.node) as t.Identifier).name);
    if (tag.is !== 'unknown' && tag.is !== 'value') return fromTag(el, tag, around, o);
  }
  return [named(el, name ?? 'component', value, null, around, o)];
}

/** `<component :is="renderRow()" />`: a node that was made already stands here as it is. */
function drawnBefore(value: t.Expression, el: El, around: Around, o: Owner): FormNode[] | null {
  const given = el.props.filter((p) => p !== attribute(el, 'key') && !(isDirective(p) && ['if', 'else-if', 'else', 'for', 'once', 'memo'].includes(p.name)));
  if (given.length !== 1 || el.children.length) return null;
  const [child] = o.own.given(value, 'markupNodes') ?? [];
  const shape = o.shapes.of(value, around.shapes);
  if (!child && (!only(shape, 'markup', 'nothing') || only(shape, 'nothing'))) return null;
  o.report.took(el);
  if (child) o.own.tookCall(value);
  return shownBy(child ?? value, o);
}

/** `row.Icon`, or null for anything that is not a plain chain of names. */
function pathName(node: t.Expression): string | null {
  if (t.isIdentifier(node)) return node.name;
  if (!isMember(node) || node.computed) return null;
  const object = pathName(unwrap(node.object));
  const key = memberKey(node);
  return object && key ? `${object}.${key}` : null;
}

function named(el: El, name: string, picks: t.Expression | null, child: ChildFacts | null, around: Around, o: Owner, inFiles = false, from: string | null = null): ComponentNode {
  const given = new Given(el, around, o, 'component', (written) => ({ name: componentProp(written), bare: bareProp(written, child, inFiles), given: (value, at) => switched(written, value, child, around, o, at) }), from);
  for (const p of el.props) {
    if (!isDirective(p) || p.name !== 'model') continue;
    const model = componentModel(p, around, o);
    if (!model) continue;
    given.attrs.push(...model.attrs);
    given.events.push(...model.events);
  }
  return { kind: 'component', name, picks, props: given.attrs, events: together(given.events, o.taken), ref: given.ref, slots: fitted(content(el, around, o, child), child, around, o, el), at: o.report.at(el) };
}

/**
 * What a prop declared as a boolean gets. Vue makes `true` of an empty text and of the prop's own name (`disabled="disabled"`),
 * unless the prop is declared to take a text before it takes a boolean.
 */
function switched(written: string, value: t.Expression, child: ChildFacts | null, around: Around, o: Owner, at: Parameters<Owner['report']['at']>[0]): t.Expression {
  const name = camelize(written);
  if (!child?.props.get(name)?.textIsOn) return value;
  const on = ['', hyphenate(name)];
  const made = (node: t.Expression): t.Expression => {
    const n = unwrap(node);
    if (t.isStringLiteral(n)) {
      if (!on.includes(n.value)) return node;
      o.report.took(n);
      return t.booleanLiteral(true);
    }
    if (t.isConditionalExpression(n)) return Object.assign(n, { consequent: made(n.consequent), alternate: made(n.alternate) });
    if (t.isLogicalExpression(n)) return Object.assign(n, { right: made(n.right), ...(n.operator === '&&' ? {} : { left: made(n.left) }) });
    const kinds = parts(o.shapes.of(n, around.shapes));
    if (kinds.some((p) => p.is === 'string')) {
      if (isStill(n)) return t.logicalExpression('||', t.binaryExpression('===', n, t.stringLiteral('')), t.conditionalExpression(t.binaryExpression('===', copy(n), t.stringLiteral(on[1]!)), t.booleanLiteral(true), copy(n)));
      o.report.loseAll('vue-boolean-text', `${name} is declared as a boolean, for which Vue makes true of an empty text and of "${on[1]}"; what is given here can be a text. Give it true or false.`, at);
    } else if (kinds.some((p) => p.is === 'unknown')) o.report.trust('vue-boolean-text', `What ${name} is given here is taken not to be a text; Vue makes true of an empty text and of "${on[1]}" for a prop declared as a boolean.`, at);
    return node;
  };
  return made(value);
}

/** A component that calls a slot with values is given a function for it, also where the markup looks at none of them. */
export function fitted(slots: Slots, child: ChildFacts | null, around: Around, o: Owner, at: El | t.Node): Slots {
  for (const [slot, values] of child?.slots ?? []) {
    const name = slotName(slot, (n) => child!.props.has(n));
    const given = slots.find((s) => s.name === name);
    if (!given) continue;
    if (values && !given.args.length) given.args = [freshName('unused', new Set([...o.taken, ...around.locals.keys()]))];
    if (!values && given.args.length) o.report.lose('vue-slot-values', `The slot ${slot} is taken here as one that gives values, and the component gives it none.`, at);
  }
  return slots;
}

/**
 * A prop written bare. Vue hands on an empty text, and turns it to `true` for a prop declared as a boolean. For a
 * component of a package, or one with the props of one, the declaration is not here; its bare props are taken for
 * switches, as they are written to be.
 */
export function bareProp(written: string, child: ChildFacts | null, inFiles: boolean): t.Expression | true {
  const known = child?.props.get(camelize(written));
  if (known) return known.textIsOn ? true : t.stringLiteral('');
  if (/^(aria|data)-/.test(written)) return t.stringLiteral('');
  return (child || inFiles) && !child?.open ? (BOOLEAN_ATTRIBUTES.has(written) ? true : t.stringLiteral('')) : true;
}

/** The markup a component is given: one entry for each slot, and `children` for what stands between its tags. */
function content(el: El, around: Around, o: Owner, child: ChildFacts | null): Slots {
  const own = directive(el, 'slot');
  if (own) {
    const slot = slotOf(own, el.children, around, o, child);
    return slot ? [slot] : [];
  }
  const slots: Slots = [];
  const rest = el.children.filter((c) => {
    const given = isElement(c) && c.tag === 'template' ? directive(c, 'slot') : null;
    if (!given) return true;
    const template = c as El;
    o.report.took(template);
    const list = directive(template, 'for');
    if (list) {
      o.report.loseAll('vue-slot-list', 'Slots given in a v-for have names worked out while the page runs; the form has slots by name.', template);
      return false;
    }
    const slot = slotOf(given, template.children, around, o, child);
    if (!slot) return false;
    slots.push(slot);
    const condition = directive(template, 'if');
    if (condition) {
      o.report.took(condition);
      const test = expressionOf(condition, around, o);
      if (test) slot.children = [{ kind: 'when', branches: [{ test, children: slot.children }], at: o.report.at(template) }];
      o.report.trust('vue-slot-if', `The slot ${slot.name} is given only while a condition holds; in the form it is always given and may be empty.`, condition);
    }
    for (const p of template.props) {
      if (p === given || p === condition) continue;
      if (isDirective(p) && (p.name === 'else' || p.name === 'else-if')) o.report.loseAll('vue-slot-else', 'One slot is chosen here from several with v-else, which the form has no place for; put the condition inside the slot.', p);
      else o.report.took(p);
    }
    return false;
  });
  const said = rest.some((c) => !(isText(c) && !c.content.trim()) && c.type !== 3);
  if (said) slots.unshift({ name: 'children', args: [], children: viewOf(rest, around, o) });
  else rest.forEach((c) => o.report.took(c));
  return slots;
}

function slotOf(d: DirectiveNode, children: El['children'], around: Around, o: Owner, child: ChildFacts | null): Slots[number] | null {
  o.report.took(d);
  if (d.arg && !('isStatic' in d.arg && d.arg.isStatic)) {
    o.report.loseAll('vue-dynamic-slot', 'The name of this slot is worked out while the page runs; the form has slots by name.', d);
    return null;
  }
  const slot = d.arg && 'content' in d.arg ? String(d.arg.content) : 'default';
  const name = slotName(slot, child ? (n) => child.props.has(n) : () => false);
  const written = o.markup.written(d);
  const param = written?.is === 'params' ? written.params[0] : undefined;
  if (!param) return { name, args: [], children: viewOf(children, around, o) };
  const given = slotProps(param, around, o);
  const shown = o.holding(given.name, () => viewOf(children, given.inner, o));
  return { name, args: [given.name], children: given.locals ? [{ kind: 'group', locals: [given.locals], children: shown, at: o.report.at(d) }] : shown };
}

/**
 * The prop a slot is in the form. A slot and a prop may share a name in Vue (`title` as text or as markup), and a
 * component has one prop of a name, so the slot steps aside: `titleSlot`. Both sides of the component ask here.
 */
export function slotName(slot: string, isProp: (name: string) => boolean): string {
  const name = slotProp(slot);
  return isProp(name) ? `${name}Slot` : name;
}

/**
 * `#item="{ row, index: i }"`: a slot is given one object; each name taken from it is a member of that object. A pattern
 * inside another, or a rest, is taken apart where the markup stands.
 */
function slotProps(param: t.Function['params'][number], around: Around, o: Owner): { name: string; inner: Around; locals?: t.VariableDeclaration } {
  const locals = new Map(around.locals);
  const shapes = new Map<string, Shape>(around.shapes);
  const taken = new Set([...o.taken, ...allNames(param), ...[...around.locals.values()].flatMap((m) => ('name' in m ? [m.name] : m.is === 'value' ? [...freeNames(m.value)] : []))]);
  const target = t.isAssignmentPattern(param) ? param.left : param;
  o.report.took(param, target);
  if (t.isIdentifier(target)) {
    const name = o.taken.has(target.name) ? freshName(target.name, taken) : target.name;
    locals.set(target.name, { is: 'plain', name });
    return { name, inner: { ...around, locals, shapes } };
  }
  const name = freshName('scope', taken);
  const from = (key: string): t.Expression => member(t.identifier(name), key);
  const simple = t.isObjectPattern(target) && target.properties.every((p) => t.isObjectProperty(p) && keyOf(p) !== null && t.isIdentifier(t.isAssignmentPattern(p.value) ? p.value.left : p.value));
  if (t.isObjectPattern(target) && !simple) {
    const [pattern] = o.code.rewrite(t.arrowFunctionExpression([copy(target)], t.blockStatement([])), how(around)).params;
    const names = namesOf(pattern);
    namesOf(target).forEach((local, i) => locals.set(local, { is: 'plain', name: names[i]! }));
    return { name, inner: { ...around, locals, shapes }, locals: t.variableDeclaration('const', [standsAt(t.variableDeclarator(pattern as t.ObjectPattern, t.identifier(name)), param)]) };
  }
  if (t.isObjectPattern(target)) {
    for (const p of target.properties) {
      const key = t.isRestElement(p) ? null : keyOf(p);
      const value = t.isObjectProperty(p) ? p.value : null;
      const local = t.isAssignmentPattern(value) ? value.left : value;
      if (key === null || !t.isIdentifier(local)) continue;
      o.report.took(p, (p as t.ObjectProperty).key, value, local);
      let meaning: t.Expression = from(key);
      if (t.isAssignmentPattern(value)) {
        const fallback = o.code.rewrite(copy(value.right), how(around));
        meaning = t.conditionalExpression(t.binaryExpression('===', from(key), t.identifier('undefined')), fallback, from(key));
      }
      locals.set(local.name, { is: 'value', value: meaning } satisfies Meaning);
    }
  } else o.report.loseAll('vue-slot-pattern', 'What a slot is given is an object; this pattern does not take it apart by name.', param);
  return { name, inner: { ...around, locals, shapes } };
}

/** `<slot name="item" :row="row">nothing here</slot>`: the markup prop, called with one object when it is given values. */
export function slotNode(el: El, around: Around, o: Owner): FormNode {
  const at = o.report.at(el);
  const written = attribute(el, 'name');
  const named = written ? valueOf(written, around, o) : t.stringLiteral('default');
  const members: (t.ObjectProperty | t.SpreadElement)[] = [];
  for (const p of el.props) {
    if (p === written || p === attribute(el, 'key') || (isDirective(p) && ['if', 'else-if', 'else', 'for', 'once', 'memo'].includes(p.name))) continue;
    if (isDirective(p) && p.name !== 'bind') {
      o.report.loseAll('vue-slot-directive', `v-${p.name} does nothing on a <slot>.`, p);
      continue;
    }
    const value = isDirective(p) ? expressionOf(p, around, o) : t.stringLiteral(p.value?.content ?? '');
    o.report.took(p);
    if (!value) continue;
    const name = isDirective(p) ? (p.arg && 'content' in p.arg && 'isStatic' in p.arg && p.arg.isStatic ? String(p.arg.content) : null) : (p as AttributeNode).name;
    if (name === null && isDirective(p) && p.arg) o.report.loseAll('vue-dynamic-attribute', 'The name of this value is worked out while the page runs.', p);
    else if (name === null) members.push(t.spreadElement(value));
    else members.push(t.objectProperty(propertyName(camelize(name)), value));
  }
  const shown = (value: t.Expression | null): FormNode => {
    const bare = value && unwrap(value);
    if (t.isConditionalExpression(bare)) {
      // `:name="wide ? 'row' : 'cell'"`: one slot or the other
      const branches = [{ test: bare.test, children: [shown(bare.consequent)] }, { test: null, children: [shown(bare.alternate)] }];
      return { kind: 'when', branches: anew(branches, () => o.branchKey()), at };
    }
    if (!t.isStringLiteral(bare)) o.report.loseAll('vue-dynamic-slot', 'The name of this slot is worked out while the page runs; the form has slots by name.', written ?? el);
    const slot = t.isStringLiteral(bare) ? bare.value : 'default';
    // one that is given values in another place is a function here too
    const called = members.length > 0 || o.givesValues(slot);
    const name = o.slot(slot, called ? ['scope'] : [], el);
    return { kind: 'slot', name, args: called ? [copy(t.objectExpression(members))] : [], fallback: viewOf(el.children, around, o), at };
  };
  return shown(named);
}

/** `<Teleport to="#modals">` */
function portalNode(el: El, around: Around, o: Owner): FormNode[] {
  const children = content(el, around, o, null).flatMap((s) => (s.name === 'children' ? s.children : []));
  const to = attribute(el, 'to');
  const disabled = attribute(el, 'disabled');
  for (const p of el.props) {
    if (p === to || p === disabled || p === attribute(el, 'key') || (isDirective(p) && ['if', 'else-if', 'else', 'for'].includes(p.name))) continue;
    o.report.loseAll('vue-teleport-option', 'The form has a portal with a place to go to and nothing more; this option of Teleport has no reading.', p);
  }
  if (disabled) {
    const value = isDirective(disabled) ? valueOf(disabled, around, o) : t.booleanLiteral(true);
    o.report.took(disabled);
    if (t.isBooleanLiteral(value, { value: true })) {
      if (to) valueOf(to, around, o);
      return [{ kind: 'group', children, at: o.report.at(el) }];
    }
    if (!t.isBooleanLiteral(value)) o.report.loseAll('vue-teleport-moves', 'Whether this Teleport is on changes while the page runs. Vue moves the same elements there and back; the form would make them anew.', disabled);
  }
  const target = to ? valueOf(to, around, o) : null;
  const find = (selector: t.Expression): t.Expression => t.callExpression(t.memberExpression(t.identifier('document'), t.identifier('querySelector')), [selector]);
  let place: t.Expression | null = target;
  if (t.isStringLiteral(target)) place = target.value === 'body' ? t.memberExpression(t.identifier('document'), t.identifier('body')) : find(target);
  else if (target) {
    const shape = o.shapes.of(target, around.shapes);
    if (only(shape, 'string')) place = find(target);
    else if (!only(shape, 'other', 'nothing')) o.report.loseAll('vue-teleport-target', 'Where this Teleport goes may be a selector or an element, and which cannot be told; give the value a type.', to!);
  }
  return [{ kind: 'portal', to: place, children, at: o.report.at(el) }];
}
