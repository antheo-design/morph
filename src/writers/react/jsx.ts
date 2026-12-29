import * as t from '@babel/types';
import { propLocal } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { sameCode } from '../../form/same.js';
import { atOf, within } from '../../form/at.js';
import type { At, FormAttr, FormEvent, FormMotion, FormNode } from '../../form/types.js';
import { id, toReact } from './code.js';
import { reactAttribute, reactEvent, type FieldType } from './react-names.js';
import type { Writing } from './writing.js';

type Of<K extends FormNode['kind']> = Extract<FormNode, { kind: K }>;
type Child = t.JSXElement['children'][number];

/** Markup of the form as one expression: JSX, or the choice, list or call that gives it. */
export function markup(nodes: readonly FormNode[], w: Writing, key: t.Expression | null = null): t.Expression {
  const [only] = nodes;
  if (!only) return t.nullLiteral();
  if (nodes.length > 1) return fragment(children(nodes, w), w, key);
  switch (only.kind) {
    case 'element':
      return element(only, w, key);
    case 'component':
      return component(only, w, key);
    case 'presence':
      return presence(only, w, key);
    case 'when':
      return choice(only.branches, w, key);
    case 'keyed':
      return key ? fragment(children(nodes, w), w, key) : markup(only.children, w, toReact(only.key, w));
    case 'portal':
      return t.callExpression(id(w.file.use('react-dom', 'createPortal')), [
        markup(only.children, w),
        only.to ? toReact(only.to, w) : t.memberExpression(id('document'), id('body')),
        ...(key ? [key] : []),
      ]);
    case 'group':
      return only.locals?.length ? onTheSpot(only.locals, only.children, w, key) : markup(only.children, w, key);
    default:
      // text, a value, a list or a slot has nothing of its own to put a key on
      return key ? fragment(children(nodes, w), w, key) : plain(only, w);
  }
}

function plain(node: Of<'text' | 'value' | 'each' | 'slot' | 'html'>, w: Writing): t.Expression {
  switch (node.kind) {
    case 'text':
      return textLiteral(node.value);
    case 'value':
      return toReact(node.expr, w);
    case 'each':
      return list(node, w);
    case 'slot':
      return slot(node, w);
    case 'html':
      w.file.refuse('react-html-beside', 'Inner HTML stands beside other content. React sets the HTML of an element only when it has nothing else in it; give it an element of its own.', node.at);
      return t.nullLiteral();
  }
}

/** Constants that belong to one place in the markup need a function around them, called at once. */
function onTheSpot(locals: readonly t.VariableDeclaration[], nodes: readonly FormNode[], w: Writing, key: t.Expression | null): t.Expression {
  const body = t.blockStatement([...locals.map((d) => toReact(d, w)), t.returnStatement(markup(nodes, w, key))]);
  return t.callExpression(t.arrowFunctionExpression([], body), []);
}

/** The branches as `test && <b/>` or a chain of `? :`. */
export function choice(branches: Of<'when'>['branches'], w: Writing, key: t.Expression | null = null): t.Expression {
  const [first, second] = branches;
  if (first?.test && first.children.length && branches.length === (second ? 2 : 1)) {
    const [falsy] = second?.children ?? [];
    // `count && <b/>` shows a 0; with an own branch that shows the test's value that is what is meant
    const shows = second ? !second.test && second.children.length === 1 && falsy?.kind === 'value' && sameCode(falsy.expr, first.test) : showsNothing(first.test, w);
    if (shows) {
      const inside = markup(first.children, w, key);
      // `a && (b && <b/>)` would be laid out as one chain, and read as one condition
      if (!t.isLogicalExpression(inside)) return t.logicalExpression('&&', toReact(first.test, w), inside);
    }
  }
  const shown = branches.map((b) => {
    const test = b.test && toReact(b.test, w);
    // a key that is chosen by the same test is that branch's own
    const own = test && t.isConditionalExpression(key) && sameCode(key.test, test) ? key : null;
    const made = markup(b.children, w, own ? own.consequent : key);
    if (own) key = own.alternate;
    return { test, made };
  });
  return shown.reduceRight<t.Expression>((rest, b) => (b.test ? t.conditionalExpression(b.test, b.made, rest) : b.made), t.nullLiteral());
}

/** Whether React shows nothing for the value when it is falsy: it shows a 0 and NaN. Or whether the source had `&&` all the same. */
function showsNothing(test: t.Expression, w: Writing): boolean {
  if (w.file.wasAnd(test)) return true;
  const kinds = w.kinds.of(test);
  return kinds !== null && !kinds.has('number');
}

function list(node: Of<'each'>, w: Writing): t.Expression {
  const params: t.ArrowFunctionExpression['params'] = [];
  if (node.item) params.push(toReact(node.item, w) as t.Identifier);
  else if (node.index) params.push(id(w.inner('_', ...node.children)));
  const several = node.children.length > 1;
  let { index } = node;
  // elsewhere rows without a key are told apart by their place, which is what the index says in React
  const byPlace = !node.key && w.file.unit.source !== 'react' && (several || ['element', 'component', 'when'].includes(node.children[0]?.kind ?? ''));
  if (byPlace && !index) {
    index = w.inner('index', node);
    if (!node.item) params.push(id('_'));
  }
  if (index) params.push(id(index));
  const key = node.key ? toReact(node.key, w) : byPlace ? id(index!) : null;
  // rows of several nodes without a key for the row are children of the list itself, each with its own
  const row = several && !key ? t.arrayExpression(node.children.map((n) => markup([n], w))) : markup(node.children, w, key);
  const body = node.locals.length ? t.blockStatement([...node.locals.map((d) => toReact(d, w)), t.returnStatement(row)]) : row;
  return mapped(node.list, t.arrowFunctionExpression(params, body), w);
}

/** `list.map(row)`, `list?.map(row)` for one that may be missing, `Array.from(list, row)` for one made there. */
function mapped(over: t.Expression, row: t.Expression, w: Writing): t.Expression {
  if (t.isLogicalExpression(over, { operator: '??' }) && t.isArrayExpression(over.right) && over.right.elements.length === 0) {
    return t.optionalCallExpression(t.optionalMemberExpression(toReact(over.left, w), id('map'), false, true), [row], false);
  }
  const made = toReact(over, w);
  if (t.isCallExpression(made) && made.arguments.length === 1 && t.isMemberExpression(made.callee) && t.isIdentifier(made.callee.object, { name: 'Array' }) && t.isIdentifier(made.callee.property, { name: 'from' })) {
    return t.callExpression(made.callee, [made.arguments[0]!, row]);
  }
  return t.callExpression(t.memberExpression(made, id('map')), [row]);
}

function slot(node: Of<'slot'>, w: Writing): t.Expression {
  const prop = 'props' in w.of ? w.of.props.find((p) => propLocal(p.name) === node.name) : undefined;
  const name = id(w.local(node.name));
  let shown: t.Expression = name;
  if (node.args.length || node.called) {
    const args = node.args.map((a) => toReact(a, w));
    shown = prop && !prop.optional ? t.callExpression(name, args) : t.optionalCallExpression(name, args, true);
  }
  return node.fallback.length ? t.logicalExpression('??', shown, markup(node.fallback, w)) : shown;
}

function children(nodes: readonly FormNode[], w: Writing): Child[] {
  return nodes.flatMap((n): Child[] => {
    if (n.kind === 'text') return [textChild(n.value)];
    if (n.kind === 'group' && !n.locals?.length) return children(n.children, w);
    const made = markup([n], w);
    return [t.isJSXElement(made) || t.isJSXFragment(made) ? made : t.jsxExpressionContainer(made)];
  });
}

/** Characters nobody would see in the source, which an editor or a formatter could lose. */
const UNSEEN = /[\u0000-\u001f\u007f-\u00a0\u00ad\u2000-\u200f\u2028-\u202f\u2060\u3000\ufeff]/;
const EVERY_UNSEEN = new RegExp(UNSEEN, 'g');

function textLiteral(value: string): t.StringLiteral {
  const literal = t.stringLiteral(value);
  if (UNSEEN.test(value)) {
    const raw = JSON.stringify(value).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'").replace(EVERY_UNSEEN, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    literal.extra = { rawValue: value, raw: `'${raw}'` };
  }
  return literal;
}

/** Text as it stands between tags, unless JSX or a formatter would read something else in it. */
function textChild(value: string): Child {
  const safe = !/[{}<>]|&#?\w+;| {2}/.test(value) && !UNSEEN.test(value);
  return safe ? t.jsxText(value) : t.jsxExpressionContainer(textLiteral(value));
}

function fragment(inside: Child[], w: Writing, key: t.Expression | null): t.Expression {
  if (!key) return t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), inside);
  return tag(t.jsxIdentifier(w.file.react('Fragment')), [attribute('key', key)], inside);
}

function tag(name: t.JSXOpeningElement['name'], given: (t.JSXAttribute | t.JSXSpreadAttribute)[], inside: Child[]): t.JSXElement {
  return t.jsxElement(t.jsxOpeningElement(name, given, inside.length === 0), inside.length ? t.jsxClosingElement(copy(name)) : null, inside);
}

/** `Card`, `Dialog.Root`, `motion.div`, `svg:path`. */
function tagName(path: string): t.JSXOpeningElement['name'] {
  if (path.includes(':')) {
    const [space = '', name = ''] = path.split(':');
    return t.jsxNamespacedName(t.jsxIdentifier(space), t.jsxIdentifier(name));
  }
  const [root = '', ...rest] = path.split('.');
  return rest.reduce<t.JSXIdentifier | t.JSXMemberExpression>((object, name) => t.jsxMemberExpression(object, t.jsxIdentifier(name)), t.jsxIdentifier(root));
}

function attribute(name: string, value: t.Expression | true): t.JSXAttribute | t.JSXSpreadAttribute {
  // a name JSX cannot write (`:x`, `@click` on an element left as it is) still is one an element can have
  if (!/^[A-Za-z_$][\w$-]*(:[A-Za-z_$][\w$-]*)?$/.test(name)) return t.jsxSpreadAttribute(t.objectExpression([t.objectProperty(t.stringLiteral(name), value === true ? t.stringLiteral('') : value)]));
  const [space, local] = name.split(':');
  const named = local === undefined ? t.jsxIdentifier(name) : t.jsxNamespacedName(t.jsxIdentifier(space!), t.jsxIdentifier(local));
  if (value === true) return t.jsxAttribute(named, null);
  // JSX reads entities, line breaks and backslashes in a quoted attribute its own way
  if (t.isStringLiteral(value) && !/["\\\r\n]|&#?\w+;/.test(value.value) && !UNSEEN.test(value.value)) return t.jsxAttribute(named, t.stringLiteral(value.value));
  return t.jsxAttribute(named, t.jsxExpressionContainer(value));
}

type Given = t.JSXAttribute | t.JSXSpreadAttribute;

interface Other {
  /** how many attributes stand before it, where the form says so; -1 for what goes first when nothing says */
  after?: number | undefined;
  /** where it stood in the source; null when nothing says */
  at: At | null;
  made: Given;
}

/**
 * Attributes, events, animation props and slots in the order the form gives them: beside a spread it decides which one
 * wins. The form keeps them in separate lists, so in a React file they go back to where they stood.
 */
function inOrder(attrs: readonly FormAttr[], others: readonly Other[], write: (a: FormAttr) => Given, w: Writing): Given[] {
  const all = attrs.map((a, i) => ({ place: i, at: a.at as At | null, made: a.name === '...' ? t.jsxSpreadAttribute(toReact(a.value as t.Expression, w)) : write(a) }));
  for (const o of others) all.push({ place: o.after === undefined ? attrs.length : o.after < 0 ? o.after : o.after - 0.5, at: o.at, made: o.made });
  all.sort((a, b) => a.place - b.place);
  return ((w.file.unit.source === 'react' && asTheyStood(all, attrs)) || all).map((x) => x.made);
}

/** The same in the order of their places; null when a place is missing, or the places say otherwise than the form. */
function asTheyStood<T extends { place: number; at: At | null }>(all: readonly T[], attrs: readonly FormAttr[]): T[] | null {
  if (all.some((x) => !x.at)) return null;
  const sorted = [...all].sort((a, b) => a.at!.line - b.at!.line || a.at!.column - b.at!.column);
  const spread = attrs.some((a) => a.name === '...');
  const kept = spread ? all.map((x) => x.place) : attrs.map((_, i) => i);
  const now = sorted.map((x) => x.place).filter((place) => spread || (place >= 0 && place < attrs.length));
  return kept.every((place, i) => place === now[i]) ? sorted : null;
}

/** An element's key and ref, which go first. `key` is React code already. */
function keyAndRef(node: Of<'element' | 'component'>, key: t.Expression | null, w: Writing): Other[] {
  const placed = (name: string, code: t.Expression, made: t.Expression): Other => {
    // code that was made while reading, or comes from another place, has none here
    const at = atOf(code, w.file.unit.file);
    return { after: -1, at: within(at, node.at) ? at : null, made: attribute(name, made) };
  };
  return [...(key ? [placed('key', key, key)] : []), ...(node.ref ? [placed('ref', node.ref, toReact(node.ref, w))] : [])];
}

const valueOf = (a: FormAttr, w: Writing): t.Expression | true => (a.value === true ? true : toReact(a.value, w));

function motionProps(motion: FormMotion | null | undefined, w: Writing): Other[] {
  return (motion?.props ?? []).map((p) => ({ after: p.after, at: p.at, made: attribute(p.name, bareTrue(toReact(p.value, w))) }));
}

/** `layout={true}` as people write it. */
const bareTrue = (value: t.Expression): t.Expression | true => (t.isBooleanLiteral(value, { value: true }) ? true : value);

function element(node: Of<'element'>, w: Writing, key: t.Expression | null): t.Expression {
  const type = fieldType(node);
  const others = [
    ...keyAndRef(node, key, w),
    ...node.events.map((e) => ({ after: e.after, at: e.at, made: attribute(eventProp(e, node, type, w), toReact(e.handler, w)) })),
    ...motionProps(node.motion, w),
  ];
  const given = inOrder(node.attrs, others, (a) => attribute(reactAttribute(a.name, node.tag), valueOf(a, w)), w);
  const [html] = node.children;
  const inside = node.children.length === 1 && html?.kind === 'html' ? [] : children(node.children, w);
  if (html?.kind === 'html' && !inside.length) given.push(attribute('dangerouslySetInnerHTML', t.objectExpression([t.objectProperty(id('__html'), toReact(html.value, w))])));
  return tag(tagName(node.motion ? `${w.file.motion('motion')}.${node.tag}` : node.tag), given, inside);
}

/** The `type` a field is written with; null when it is worked out or may come from a spread. */
function fieldType(node: Of<'element'>): FieldType {
  const type = node.attrs.find((a) => a.name === 'type');
  if (type) return type.value !== true && t.isStringLiteral(type.value) ? type.value.value : null;
  return node.attrs.some((a) => a.name === '...') ? null : undefined;
}

function eventProp(e: FormEvent, node: Of<'element'>, type: FieldType, w: Writing): string {
  const prop = reactEvent(e.name, node.tag, type, e.capture);
  if (prop && !e.first.length) return prop;
  w.file.refuse('react-event', `React has no prop that hears ${e.name}${e.first.length ? ` with .${e.first.join('.')}` : ''} on <${node.tag}>.`, e.at);
  return `on${e.name}`;
}

function component(node: Of<'component'>, w: Writing, key: t.Expression | null): t.Expression {
  const picked = node.picks && !node.motion ? pathOf(node.picks) : null;
  // a tag is a name with a capital or a member of something; any other choice gets a name first
  if (node.picks && !node.motion && (!picked || (picked.length === 1 && /^[a-z]/.test(w.local(picked[0]!))))) {
    const name = w.fresh('Tag');
    const picks = w.file.unit.source === 'react' ? node.picks : t.tsAsExpression(node.picks, t.tsTypeReference(w.file.reactType('ElementType')));
    return onTheSpot([t.variableDeclaration('const', [t.variableDeclarator(id(name), picks)])], [{ ...node, picks: id(name) }], w, key);
  }
  const content = node.slots.find((s) => s.name === 'children' && (s.after === undefined || s.after >= node.props.length));
  const others = [
    ...keyAndRef(node, key, w),
    ...node.events.map((e) => ({ after: e.after, at: e.at, made: attribute(e.name, toReact(e.handler, w)) })),
    ...motionProps(node.motion, w),
    ...node.slots.filter((s) => s !== content).map((s) => ({ after: s.after, at: s.children[0]?.at ?? null, made: attribute(s.name, slotValue(s, w)) })),
  ];
  const given = inOrder(node.props, others, (a) => attribute(a.name, valueOf(a, w)), w);
  const inside: Child[] = !content ? [] : content.args.length || content.called ? [t.jsxExpressionContainer(slotValue(content, w))] : children(content.children, w);
  return tag(tagName(componentName(node, w)), given, inside);
}

/** Components React itself exports, by the names the form has for them. */
const FROM_REACT = new Set(['Suspense', 'SuspenseList', 'Activity', 'ViewTransition', 'Profiler', 'StrictMode']);

function componentName(node: Of<'component'>, w: Writing): string {
  if (node.motion) return w.file.animated.get(animatedKey(node))?.local ?? node.name;
  const path = node.picks && pathOf(node.picks);
  if (path) return [w.local(path[0]!), ...path.slice(1)].join('.');
  return !w.file.taken.has(node.name) && FROM_REACT.has(node.name) ? w.file.react(node.name) : node.name;
}

/** What an animated component is told apart by. */
export function animatedKey(node: Of<'component'>): string {
  return node.picks ? JSON.stringify(node.picks, (key, v: unknown) => (key === 'loc' || key === 'start' || key === 'end' || key === 'extra' ? undefined : v)) : node.name;
}

function pathOf(e: t.Expression): string[] | null {
  if (t.isIdentifier(e)) return [e.name];
  if (!t.isMemberExpression(e) || e.computed || !t.isIdentifier(e.property)) return null;
  const object = pathOf(e.object as t.Expression);
  return object && [...object, e.property.name];
}

function slotValue(s: Of<'component'>['slots'][number], w: Writing): t.Expression {
  const shown = markup(s.children, w);
  return s.args.length || s.called ? t.arrowFunctionExpression(s.args.map(id), shown) : shown;
}

function presence(node: Of<'presence'>, w: Writing, key: t.Expression | null): t.Expression {
  const given = inOrder(node.attrs, [], (a) => attribute(a.name, valueOf(a, w)), w);
  if (key) given.unshift(attribute('key', key));
  return tag(tagName(w.file.motion('AnimatePresence')), given, children(node.children, w));
}

