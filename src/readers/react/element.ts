import * as t from '@babel/types';
import { isJsxValue } from '../../form/scope.js';
import type { FormAttr, FormEvent, FormMotion, FormNode } from '../../form/types.js';
import { attributeName, domEvent, isEventProp, SILENT } from './attributes.js';
import { neutral } from './code.js';
import { pathOf } from './imports.js';
import { jsxAttributeText } from './jsx-text.js';
import { isMotionProp } from './motion.js';
import type { Reading } from './reading.js';
import { childrenView, givesMarkup, isMarkup, markupArguments, viewOf } from './view.js';

type ComponentNode = Extract<FormNode, { kind: 'component' }>;

/** What a JSX tag stands for, worked out from its name and where that name comes from. */
type Target =
  | { kind: 'tag'; tag: string; motion: boolean }
  | { kind: 'component'; name: string; picks: t.Expression | null; motion: boolean }
  | { kind: 'fragment' | 'presence' };

/** `<div …>…</div>` in every spelling React code gives it, as one node (or its children, for a fragment). */
export function elementView(el: t.JSXElement, r: Reading): FormNode[] {
  const { openingElement: open, closingElement: close } = el;
  r.took(el, open, close);
  tookName(open.name, r);
  if (close) tookName(close.name, r);
  const target = targetOf(open.name, r);
  const key = attributeOf(open, 'key');
  let nodes: FormNode[];
  switch (target.kind) {
    case 'fragment':
      nodes = childrenView(el.children, r);
      for (const a of open.attributes) if (a !== key) r.unread('react-fragment-prop', 'A fragment is given something other than a key, which React ignores.', a);
      break;
    case 'presence':
      nodes = [{ kind: 'presence', attrs: plainAttributes(open, r), children: childrenView(el.children, r), at: r.at(el) }];
      break;
    case 'tag':
      nodes = [tagNode(el, target.tag, target.motion, r)];
      break;
    case 'component':
      nodes = [componentNode(el, target, r)];
      break;
  }
  if (!key) return nodes;
  r.took(key, key.name);
  return [{ kind: 'keyed', key: valueOf(key, r) as t.Expression, children: nodes, at: r.at(key) }];
}

function targetOf(name: t.JSXOpeningElement['name'], r: Reading): Target {
  if (t.isJSXNamespacedName(name)) return { kind: 'tag', tag: `${name.namespace.name}:${name.name.name}`, motion: false };
  if (t.isJSXIdentifier(name) && !isJsxValue(name)) return { kind: 'tag', tag: name.name, motion: false };
  const path = pathOf(name) ?? [];
  const root = path[0] ?? '';
  const written = path.join('.');
  // a prop, a constant or a row's own name: the value says which component it is
  const { imports } = r.file;
  const local = r.names.has(root) || r.types.has(root) || r.helpers.has(root);
  if (local || (!imports.get(root) && !isModuleName(root, r))) return { kind: 'component', name: written, picks: memberOf(path), motion: false };
  const animated = r.file.animated.get(written);
  if (animated) return animatedTarget(animated, r);
  const motion = imports.motion(name);
  if (motion?.[0] === 'motion' && motion.length === 2) return { kind: 'tag', tag: motion[1]!, motion: true };
  if (motion?.[0] === 'AnimatePresence') return { kind: 'presence' };
  const react = imports.react(name);
  // StrictMode and Profiler show their children and nothing else
  if (react === 'Fragment' || react === 'StrictMode' || react === 'Profiler') return { kind: 'fragment' };
  // React 19 lets a context stand for its provider
  if (path.length === 1 && (r.file.contexts.has(root) || /[a-z]Context$/.test(root))) return { kind: 'component', name: `${root}.Provider`, picks: null, motion: false };
  return { kind: 'component', name: react ?? written, picks: null, motion: false };
}

function isModuleName(name: string, r: Reading): boolean {
  return r.file.components.has(name) || r.file.contexts.has(name) || r.file.moduleTypes.has(name) || r.file.animated.has(name);
}

/** `motion.create(Card)`, `motion.create('div')`, `motion(Link)`: what is animated. */
function animatedTarget(inside: t.Expression, r: Reading): Target {
  if (t.isStringLiteral(inside)) return { kind: 'tag', tag: inside.value, motion: true };
  const path = pathOf(inside);
  return { kind: 'component', name: path?.join('.') ?? 'Animated', picks: path ? null : neutral(inside, r), motion: true };
}

function memberOf(path: string[]): t.Expression {
  const [root = '', ...rest] = path;
  return rest.reduce<t.Expression>((o, p) => t.memberExpression(o, t.identifier(p)), t.identifier(root));
}

function tookName(name: t.JSXOpeningElement['name'], r: Reading): void {
  r.took(name);
  if (t.isJSXMemberExpression(name)) {
    tookName(name.object, r);
    r.took(name.property);
  } else if (t.isJSXNamespacedName(name)) r.took(name.namespace, name.name);
}

function attributeOf(open: t.JSXOpeningElement, name: string): t.JSXAttribute | undefined {
  return open.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name }));
}

function nameOf(a: t.JSXAttribute): string {
  return t.isJSXNamespacedName(a.name) ? `${a.name.namespace.name}:${a.name.name.name}` : a.name.name;
}

/** The raw expression of an attribute; `true` for a bare one. */
function rawValue(a: t.JSXAttribute, r: Reading): t.Expression | true {
  const v = a.value;
  r.took(a, a.name, v);
  if (t.isJSXNamespacedName(a.name)) r.took(a.name.namespace, a.name.name);
  if (!v) return true;
  if (t.isJSXExpressionContainer(v)) {
    if (!t.isJSXEmptyExpression(v.expression)) return v.expression;
    r.took(v.expression);
    return true;
  }
  if (!t.isStringLiteral(v)) return v;
  const text = t.stringLiteral(jsxAttributeText(v.value));
  text.loc = v.loc;
  return text;
}

function valueOf(a: t.JSXAttribute, r: Reading): t.Expression | true {
  const raw = rawValue(a, r);
  return raw === true ? true : neutral(raw, r);
}

function plainAttributes(open: t.JSXOpeningElement, r: Reading): FormAttr[] {
  return open.attributes.flatMap((a): FormAttr[] => {
    if (t.isJSXSpreadAttribute(a)) return [spread(a, r)];
    return nameOf(a) === 'key' ? [] : [{ name: nameOf(a), value: valueOf(a, r), at: r.at(a) }];
  });
}

function spread(a: t.JSXSpreadAttribute, r: Reading): FormAttr {
  r.took(a);
  return { name: '...', value: neutral(a.argument, r), at: r.at(a) };
}

function tagNode(el: t.JSXElement, tag: string, motion: boolean, r: Reading): FormNode {
  const open = el.openingElement;
  const attrs: FormAttr[] = [];
  const events: FormEvent[] = [];
  const moves: FormMotion = { props: [] };
  let ref: t.Expression | null = null;
  let children: FormNode[] | null = null;
  const ordered = open.attributes.some((a) => t.isJSXSpreadAttribute(a));
  const type = attributeOf(open, 'type')?.value;
  for (const a of open.attributes) {
    if (t.isJSXSpreadAttribute(a)) {
      attrs.push(spread(a, r));
      continue;
    }
    const name = nameOf(a);
    const at = r.at(a);
    const after = ordered ? { after: attrs.length } : {};
    if (name === 'key') continue;
    if (name === 'ref') ref = valueOf(a, r) as t.Expression;
    else if (name === 'children') children = viewOf(rawValue(a, r) as t.Expression, r);
    else if (name === 'dangerouslySetInnerHTML') children = [{ kind: 'html', value: innerHtml(rawValue(a, r) as t.Expression, r), at }];
    else if (SILENT.has(name)) r.file.account.leftOut(a);
    else if (motion && isMotionProp(name)) moves.props.push({ name, value: bare(valueOf(a, r)), ...after, at });
    else if (isEventProp(name) && a.value) events.push({ ...domEvent(name, tag, t.isStringLiteral(type) ? type : undefined), handler: bare(valueOf(a, r)), first: [], ...after, at });
    else attrs.push({ name: attributeName(name, tag), value: valueOf(a, r), at });
  }
  const written = childrenView(el.children, r);
  if (children && written.length === 0) return { kind: 'element', tag, attrs, events, ref, motion: motion ? moves : null, children, at: r.at(el) };
  if (children) r.unread('react-children-twice', 'The element is given children both as a prop and between its tags; React shows the ones between the tags.', open);
  return { kind: 'element', tag, attrs, events, ref, motion: motion ? moves : null, children: written, at: r.at(el) };
}

const bare = (value: t.Expression | true): t.Expression => (value === true ? t.booleanLiteral(true) : value);

/** `{ __html: x }` as x; anything else is asked for its `__html`. */
function innerHtml(value: t.Expression, r: Reading): t.Expression {
  if (t.isObjectExpression(value) && value.properties.length === 1) {
    const [p] = value.properties;
    if (t.isObjectProperty(p) && t.isIdentifier(p.key, { name: '__html' }) && t.isExpression(p.value)) {
      r.took(value, p, p.key);
      return neutral(p.value, r);
    }
  }
  return t.optionalMemberExpression(neutral(value, r), t.identifier('__html'), false, true);
}

function componentNode(el: t.JSXElement, target: Extract<Target, { kind: 'component' }>, r: Reading): ComponentNode {
  const open = el.openingElement;
  const node: ComponentNode = { kind: 'component', name: target.name, picks: target.picks, props: [], events: [], ref: null, slots: [], at: r.at(el) };
  const moves: FormMotion = { props: [] };
  const ordered = open.attributes.some((a) => t.isJSXSpreadAttribute(a));
  for (const a of open.attributes) {
    if (t.isJSXSpreadAttribute(a)) {
      node.props.push(spread(a, r));
      continue;
    }
    const name = nameOf(a);
    const at = r.at(a);
    const after = ordered ? { after: node.props.length } : {};
    if (name === 'key') continue;
    const raw = rawValue(a, r);
    if (name === 'ref') node.ref = neutral(bare(raw), r);
    else if (target.motion && isMotionProp(name)) moves.props.push({ name, value: neutral(bare(raw), r), ...after, at });
    else if (raw !== true && takesMarkup(raw, name, r)) node.slots.push({ ...slotOf(name, raw, r), ...after });
    else if (isEventProp(name) && raw !== true) node.events.push({ name, handler: neutral(raw, r), capture: false, passive: false, first: [], ...after, at });
    else node.props.push({ name, value: raw === true ? true : neutral(raw, r), at });
  }
  if (target.motion) node.motion = moves;
  const content = contentOf(el, r);
  if (content) node.slots = [...node.slots.filter((s) => s.name !== 'children'), content];
  return node;
}

/** Whether an attribute's value is markup (or a function that gives some), so the component is given nodes and not a value. */
function takesMarkup(raw: t.Expression, name: string, r: Reading): boolean {
  if (name === 'children') return true;
  if (t.isArrowFunctionExpression(raw) || t.isFunctionExpression(raw)) return !isEventProp(name) && givesMarkup(raw, r) && markupArguments(raw) !== null;
  return isMarkup(raw, r);
}

function slotOf(name: string, raw: t.Expression, r: Reading): ComponentNode['slots'][number] {
  if (t.isArrowFunctionExpression(raw) || t.isFunctionExpression(raw)) {
    const given = markupArguments(raw);
    if (given) return { name, ...given(r) };
  }
  return { name, args: [], children: viewOf(raw, r) };
}

/** What stands between the tags: nodes, or one function the component calls with values (`{(open) => <p/>}`). */
function contentOf(el: t.JSXElement, r: Reading): ComponentNode['slots'][number] | null {
  const said = el.children.filter((c) => !(t.isJSXText(c) && c.value.trim() === '') && !(t.isJSXExpressionContainer(c) && t.isJSXEmptyExpression(c.expression)));
  const [only] = said;
  if (said.length === 1 && t.isJSXExpressionContainer(only) && (t.isArrowFunctionExpression(only.expression) || t.isFunctionExpression(only.expression))) {
    const given = markupArguments(only.expression);
    if (given && givesMarkup(only.expression, r)) {
      for (const c of el.children) if (c !== only) r.file.account.leftOut(c);
      r.took(only);
      return { name: 'children', ...given(r) };
    }
  }
  const children = childrenView(el.children, r);
  return children.length ? { name: 'children', args: [], children } : null;
}
