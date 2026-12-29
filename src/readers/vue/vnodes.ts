import * as t from '@babel/types';
import { asMarkup } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { At, FormNode } from '../../form/types.js';
import { together } from '../../form/live/listeners.js';
import { bareProp, fitted } from './component-node.js';
import { Given } from './element.js';
import { componentProp } from './names.js';
import { only, parts, present, type Shape } from '../../form/live/shapes.js';
import { isCall, isFunc, isMember, isStill, keyOf, memberKey, resultOf, type Func } from '../../form/live/tree.js';
import { TOP, type Owner, type Tag } from './view.js';

/**
 * Markup made by calls: `h('li', { class: 'row' }, [name])`. What Vue makes of one is what a template with the same tag,
 * props and children is, so it is read into the same nodes. `args` are what the call is given, already in the form's words;
 * `node` is the call as it is written, for the tag and for messages; `isLocal` says that the tag is a constant of the code
 * around it, and no name of the component. Null when the call cannot be read, which is reported.
 */
export function drawn(node: t.CallExpression | t.OptionalCallExpression, args: t.Expression[], isLocal: boolean, o: Owner): FormNode[] | null {
  const type = node.arguments[0];
  if (!t.isExpression(type)) return null;
  const [picks, second, third, ...more] = args;
  // `h('p', 'text')` and `h('ul', items)` leave the props out
  const noProps = args.length === 2 && isChildren(second!, o);
  const props = noProps || !second ? null : second;
  const children = noProps ? second : third;
  if (args.length === 2 && !noProps && !isProps(second!)) {
    o.report.loseAll('vue-h-arguments', 'Whether this second value is the props or the content cannot be told; give both, with null for no props.', node);
    return null;
  }
  const at = o.report.at(node);
  const named = nameOf(type, picks!, isLocal, o);
  const content = [...(children ? [children] : []), ...more];
  const nodes = made(named, picks!, props, content, at, o, node);
  return nodes;
}

/**
 * What a component's own render function draws: the constants it works out first, and a branch for each early return. It
 * runs each time something it read has changed, as a view does.
 */
export function renderedBy(fn: Func, o: Owner): FormNode[] {
  o.report.took(fn);
  if (fn.async || fn.generator) {
    o.report.loseAll('vue-render-function', 'A render function gives its nodes at once; this one does not.', fn);
    return [];
  }
  const script = { world: 'script' } as const;
  if (!t.isBlockStatement(fn.body)) return shownBy(o.code.rewrite(copy(fn.body), script), o);
  const body = o.code.rewrite(copy(fn.body), script);
  o.report.took(body);
  return returned(body.body, o);
}

/** What a list of statements that ends by returning nodes gives. */
function returned(statements: t.Statement[], o: Owner): FormNode[] {
  const { report } = o;
  const locals: t.VariableDeclaration[] = [];
  const inLocals = (nodes: FormNode[], at: t.Node): FormNode[] => (locals.length ? [{ kind: 'group', locals, children: nodes, at: report.at(at) }] : nodes);
  for (const [i, s] of statements.entries()) {
    if (t.isVariableDeclaration(s, { kind: 'const' })) {
      locals.push(s);
      continue;
    }
    if (t.isReturnStatement(s)) {
      report.took(s);
      statements.slice(i + 1).forEach((rest) => report.leftOut(rest));
      return inLocals(s.argument ? shownBy(s.argument, o) : [], s);
    }
    if (t.isIfStatement(s) && alwaysReturns(s.consequent)) {
      const block = (b: t.Statement): t.Statement[] => (t.isBlockStatement(b) ? (report.took(b), b.body) : [b]);
      report.took(s);
      const yes = returned(block(s.consequent), o);
      const no = returned([...(s.alternate ? block(s.alternate) : []), ...statements.slice(i + 1)], o);
      return inLocals([{ kind: 'when', branches: [{ test: s.test, children: yes }, ...(no.length ? [{ test: null, children: no }] : [])], at: report.at(s) }], s);
    }
    report.loseAll('vue-render-code', 'A render function is read as constants, early returns and what it returns at the end; this does something else.', s);
  }
  return [];
}

function alwaysReturns(s: t.Statement): boolean {
  if (t.isReturnStatement(s)) return true;
  if (t.isBlockStatement(s)) return s.body.some(alwaysReturns);
  return t.isIfStatement(s) && alwaysReturns(s.consequent) && s.alternate !== null && s.alternate !== undefined && alwaysReturns(s.alternate);
}

type Named = { is: 'element'; tag: string } | { is: 'fragment' } | { is: 'tag'; tag: Tag; name: string };

function nameOf(type: t.Expression, picks: t.Expression, isLocal: boolean, o: Owner): Named {
  const n = unwrap(type);
  if (t.isStringLiteral(n)) {
    o.report.took(type, n);
    return { is: 'element', tag: n.value };
  }
  const path = pathOf(n);
  const tag = path && !isLocal ? o.tag(path.join('.')) : null;
  if (!tag || tag.is === 'unknown') return { is: 'tag', tag: { is: 'value', name: path?.join('.') ?? 'component', picks }, name: path?.join('.') ?? 'component' };
  // the tag is in the form by its name
  o.report.leftOut(type);
  return tag.is === 'vue' && tag.name === 'Fragment' ? { is: 'fragment' } : { is: 'tag', tag, name: path!.join('.') };
}

function pathOf(n: t.Node): string[] | null {
  if (t.isIdentifier(n)) return [n.name];
  const key = isMember(n) ? memberKey(n) : null;
  const object = isMember(n) && key !== null ? pathOf(unwrap(n.object)) : null;
  return object && key !== null ? [...object, key] : null;
}

function made(named: Named, picks: t.Expression, props: t.Expression | null, content: t.Expression[], at: At, o: Owner, node: t.Node): FormNode[] | null {
  const keyed = (key: t.Expression | null, n: FormNode[]): FormNode[] => (key ? [{ kind: 'keyed', key, children: n, at }] : n);
  if (named.is === 'fragment') {
    const given = new Given(props, TOP, o, 'component');
    return keyed(given.key, content.flatMap((c) => shownBy(c, o)));
  }
  if (named.is === 'element' || named.tag.is === 'motion') {
    const motion = named.is === 'tag' && named.tag.is === 'motion';
    const given = new Given(props, TOP, o, motion ? 'motion' : 'element');
    const tag = named.is === 'element' ? named.tag : (named.tag as Extract<Tag, { is: 'motion' }>).tag;
    const children = given.content ?? content.flatMap((c) => shownBy(c, o));
    return keyed(given.key, [{ kind: 'element', tag, attrs: given.attrs, events: given.events, ref: given.ref, motion: motion || given.motion.props.length ? given.motion : null, children, at }]);
  }
  const { tag } = named;
  if (tag.is === 'presence') {
    const given = new Given(props, TOP, o, 'component');
    const slots = slotsOf(content, o);
    const attrs = [...given.attrs, ...given.events.map((e) => ({ name: e.name, value: e.handler, at: e.at }))];
    return keyed(given.key, [{ kind: 'presence', attrs, children: slots.flatMap((s) => (s.name === 'children' ? s.children : [])), at }]);
  }
  if (tag.is !== 'component' && tag.is !== 'value') {
    o.report.loseAll('vue-h-tag', `${named.name} is drawn by a call here; the reader knows Vue's own components only in a template.`, node);
    return null;
  }
  const child = tag.is === 'component' && tag.file ? o.child(tag.file) : null;
  const inFiles = tag.is === 'component' && tag.file !== null;
  const given = new Given(props, TOP, o, 'component', (written) => ({ name: componentProp(written), bare: bareProp(written, child, inFiles) }), tag.is === 'component' ? tag.from : null);
  const name = tag.is === 'component' ? tag.name : named.name;
  return keyed(given.key, [{ kind: 'component', name, picks: tag.is === 'value' ? picks : null, props: given.attrs, events: together(given.events, o.taken), ref: given.ref, slots: fitted(slotsOf(content, o), child, TOP, o, node), at }]);
}

type Slots = Extract<FormNode, { kind: 'component' }>['slots'];

/** What a component is given to draw: nodes, a function that gives them, or a function for each slot. */
function slotsOf(content: t.Expression[], o: Owner): Slots {
  const [only] = content;
  const node = only && unwrap(only);
  if (content.length === 1 && isFunc(node)) return [slotOf('default', node, o, only!)];
  if (content.length === 1 && t.isObjectExpression(node)) {
    o.report.took(only, node);
    return node.properties.flatMap((p): Slots => {
      const name = t.isSpreadElement(p) ? null : keyOf(p);
      const fn = t.isObjectProperty(p) && t.isExpression(p.value) ? unwrap(p.value) : null;
      if (name === null || !isFunc(fn)) {
        if (name === '$stable') return (o.report.leftOut(p), []);
        o.report.loseAll('vue-slots-object', 'The slots given here are not written out as functions by name.', p);
        return [];
      }
      o.report.took(p, (p as t.ObjectProperty).key);
      return [slotOf(name, fn, o, fn)];
    });
  }
  const children = content.flatMap((c) => shownBy(c, o));
  return children.length ? [{ name: 'children', args: [], children }] : [];
}

function slotOf(slot: string, fn: Func, o: Owner, at: t.Node): Slots[number] {
  const name = o.slotName(slot);
  const [param] = fn.params;
  const result = resultOf(fn);
  if (param && !t.isIdentifier(param)) o.report.loseAll('vue-slot-pattern', 'What this slot is given is taken apart in its parameter; take it by one name.', param);
  o.report.took(at, fn, param, t.isBlockStatement(fn.body) ? fn.body : null, t.isBlockStatement(fn.body) ? fn.body.body[0] : null);
  const args = t.isIdentifier(param) ? [param.name] : [];
  // a slot that does more than give its nodes is run where they stand
  const children = result ? shownBy(result, o) : [{ kind: 'value' as const, expr: t.callExpression(fn, args.map((a) => t.identifier(a))), at: o.report.at(at) }];
  return { name, args, children };
}

/**
 * What a value among the children of an `h` call shows. Vue draws nothing for null, undefined, true and false, each item of
 * a list, a node as it is, and anything else as text, which is also what React does with a child.
 */
export function shownBy(value: t.Expression, o: Owner): FormNode[] {
  const { report } = o;
  const [inner] = o.own.given(value, 'markupChild') ?? [];
  if (inner) {
    o.own.tookCall(value);
    return shownBy(inner, o);
  }
  const n = unwrap(value);
  const at = report.at(value);
  const markup = asMarkup(n);
  if (markup) return markup;
  if (t.isStringLiteral(n) || t.isNumericLiteral(n)) {
    report.took(value, n);
    return n.value === '' ? [] : [{ kind: 'text', value: String(n.value), at }];
  }
  if (t.isNullLiteral(n) || t.isBooleanLiteral(n) || t.isIdentifier(n, { name: 'undefined' })) {
    report.took(value, n);
    return [];
  }
  if (t.isArrayExpression(n)) {
    report.took(value, n);
    return n.elements.flatMap((e) => {
      if (!e) return [];
      if (!t.isSpreadElement(e)) return shownBy(e, o);
      report.took(e);
      return shownBy(e.argument, o);
    });
  }
  if (t.isConditionalExpression(n) && (hasMarkup(n.consequent) || hasMarkup(n.alternate))) {
    report.took(value, n);
    const [yes, no] = [shownBy(n.consequent, o), shownBy(n.alternate, o)];
    return [{ kind: 'when', branches: [{ test: n.test, children: yes }, ...(no.length ? [{ test: null, children: no }] : [])], at }];
  }
  if (t.isLogicalExpression(n, { operator: '&&' }) && hasMarkup(n.right) && isStill(n.left)) {
    report.took(value, n);
    // a number or text that counts as false is shown
    const shows = parts(o.shapes.of(n.left)).some((p: Shape) => p.is === 'number' || p.is === 'unknown');
    return [{ kind: 'when', branches: [{ test: n.left, children: shownBy(n.right, o) }, ...(shows ? [{ test: null, children: [{ kind: 'value' as const, expr: n.left, at }] }] : [])], at }];
  }
  return slotShown(n, value, at, o) ?? rows(n, at, o) ?? [{ kind: 'value', expr: value, at }];
}

/** `slots.item?.({ row })`, or what is drawn where the slot is not given: `slots.item?.() ?? 'nothing'` */
function slotShown(n: t.Expression, value: t.Expression, at: At, o: Owner): FormNode[] | null {
  if (t.isLogicalExpression(n, { operator: '??' })) {
    const [slot] = slotShown(unwrap(n.left), n.left, at, o) ?? [];
    if (slot?.kind !== 'slot') return null;
    o.report.took(value, n);
    return [{ ...slot, fallback: shownBy(n.right, o) }];
  }
  const call = isCall(n) ? n : null;
  const name = call ? unwrap(call.callee as t.Expression) : n;
  if (!t.isIdentifier(name) || !o.code.slots.has(name.name)) return null;
  o.report.took(value, n, name);
  return [{ kind: 'slot', name: name.name, args: call ? call.arguments.filter((a): a is t.Expression => t.isExpression(a)) : [], fallback: [], at }];
}

/** `items.map((item) => h('li', { key: item.id }, item.name))` */
function rows(n: t.Expression, at: At, o: Owner): FormNode[] | null {
  if (!isMapped(n, o)) return null;
  const [fn] = n.arguments;
  const nodes = asMarkup(unwrap(resultOf(fn)!));
  if (!nodes || fn.params.length > 2) return null;
  const [item, index] = fn.params;
  if ((item && !t.isLVal(item)) || (index && !t.isIdentifier(index))) return null;
  o.report.took(n, n.callee, n.callee.property, fn, index, t.isBlockStatement(fn.body) ? fn.body : null, t.isBlockStatement(fn.body) ? fn.body.body[0] : null);
  const [only] = nodes;
  const keyed = nodes.length === 1 && only?.kind === 'keyed' ? only : null;
  return [{ kind: 'each', list: n.callee.object, item: (item as t.LVal | undefined) ?? null, index: t.isIdentifier(index) ? index.name : null, key: keyed?.key ?? null, locals: [], children: keyed?.children ?? nodes, at }];
}

function hasMarkup(node: t.Expression): boolean {
  const n = unwrap(node);
  if (asMarkup(n)) return true;
  if (t.isConditionalExpression(n)) return hasMarkup(n.consequent) || hasMarkup(n.alternate);
  if (t.isArrayExpression(n)) return n.elements.some((e) => t.isExpression(e) && hasMarkup(e));
  return t.isLogicalExpression(n) && hasMarkup(n.right);
}

/** What `h(type, x)` takes for content: a list, a text, a node, a function. An object is taken for props. */
function isChildren(node: t.Expression, o: Owner): boolean {
  return only(o.shapes.of(node), 'list', 'string', 'number', 'function', 'markup') || isMapped(unwrap(node), o);
}

/** `items.map((item) => h('li', …))`, where `items` is a list, or nothing says what it is. */
function isMapped(n: t.Expression, o: Owner): n is t.CallExpression & { callee: t.MemberExpression; arguments: [Func] } {
  if (!t.isCallExpression(n) || !t.isMemberExpression(n.callee) || memberKey(n.callee) !== 'map' || n.arguments.length !== 1) return false;
  const [fn] = n.arguments;
  const result = isFunc(fn) ? resultOf(fn) : null;
  if (!result || !hasMarkup(result)) return false;
  const { is } = present(o.shapes.of(n.callee.object));
  if (is === 'unknown') o.report.trust('vue-h-list', 'Nothing says what is gone through with map() here; it is taken to be a list.', n.callee.object);
  return is === 'list' || is === 'unknown';
}

function isProps(node: t.Expression): boolean {
  const n = unwrap(node);
  return t.isObjectExpression(n) || t.isNullLiteral(n) || t.isIdentifier(n, { name: 'undefined' });
}
