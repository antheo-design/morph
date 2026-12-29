import type { Binding, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { writeChildren } from '../elements/apply.js';
import { attributeName, attributeOf, valueOfAttribute, viewOf, type FileView, type SourceElement } from '../elements/file.js';
import { SVG_TAGS } from '../elements/svg.js';
import type { NativeContext, Paint } from '../plan.js';
import { renameElement } from '../tree.js';
import { softnessOf } from './targets.js';
import { isMotionValue, motionName } from './values.js';

/** Props of Motion the helpers take as they are. */
const KEPT = /^(?:initial|animate|exit|whileTap|whileFocus|whileInView|whileDrag|viewport|variants|transition|custom|inherit|onAnimationStart|onAnimationComplete|onTap|onTapStart|onTapCancel|onViewportEnter|onViewportLeave|drag(?:Constraints|Elastic|Momentum|Transition|DirectionLock|SnapToOrigin|Listener|Controls)?|onDrag(?:Start|End|TransitionEnd)?|onDirectionLock|onMeasureDragConstraints|onPan(?:SessionStart|Start|End)?|layout(?:Id|Crossfade)?|onLayoutAnimation(?:Start|Complete))$/;
/** Props that need a finger followed: the element gets the gesture of motion-drag with them. */
const FOLLOWS = /^(?:drag|onPan(?:SessionStart|Start|End)?)$/;
/** Props that glide to another place or size: they come with motion-layout. */
const GLIDES = /^layout(?:Id)?$/;
const HOVER = /^(?:whileHover|onHover(?:Start|End))$/;

/** What `<Reorder.Group>` and `<Reorder.Item>` have besides. */
const REORDER = /^(?:axis|values|onReorder|value)$/;
/** `Group` or `Item` for an element of Motion's Reorder. */
const reorderPart = ({ name, tag }: SourceElement): 'Group' | 'Item' | null => (tag === null ? null : name.endsWith('.Group') ? 'Group' : name.endsWith('.Item') ? 'Item' : null);

/** What does not move yet, by the props that ask for it. */
const LEFT_OUT: readonly { props: RegExp; say: string }[] = [
  { props: /^on(?:Before)?LayoutMeasure$/, say: 'nothing is measured before a layout moves, for the phone moves the view itself' },
  { props: /^dragPropagation$/, say: 'only the innermost element under the finger is dragged' },
  { props: /^(?:transformTemplate|transformValues)$/, say: 'the transform is Motion\'s own, without what this makes of it' },
  { props: /^onUpdate$/, say: 'it is not called while the element moves; useMotionValueEvent on a motion value is' },
];

/** The components of React Native that a helper has with Motion's props. */
const READY: ReadonlySet<string> = new Set(['View', 'Text', 'Pressable', 'Image', 'ScrollView', 'TextInput']);

/** Variables that hold refs: two components of a file may both call theirs `ref`. */
type Refs = Set<Binding>;

function note(refs: Refs, name: string, scope: Scope): void {
  const binding = scope.getBinding(name);
  if (binding) refs.add(binding);
}

/** Refs of what `useScroll` follows: `useScroll({ container: ref })`. One without a container needs a scroll view around it. */
function scrolledRefs(ctx: NativeContext, view: FileView): Refs {
  const refs: Refs = new Set();
  view.program.traverse({
    CallExpression(path) {
      const { callee, arguments: given } = path.node;
      if (!t.isIdentifier(callee) || motionName(callee.name, path.scope) !== 'useScroll') return;
      const [options] = given;
      const container = t.isObjectExpression(options) ? options.properties.find((p) => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'container' })) : undefined;
      if (t.isObjectProperty(container)) {
        if (t.isIdentifier(container.value)) note(refs, container.value.name, path.scope);
      } else if (!options || t.isObjectExpression(options)) {
        ctx.report('native-scroll', 'warning', 'This useScroll follows the page. On a phone the page is a scroll view around the component: put the screen in <MotionScroll> of morph-native/motion-scroll, and it follows that one. In none it stays at 0.', path.node);
      }
    },
  });
  return refs;
}

/** Refs that `animate` is given: the scope of useAnimate, and `ref.current` in a call of it. */
function animatedRefs(view: FileView): Refs {
  const refs: Refs = new Set();
  view.program.traverse({
    VariableDeclarator(path) {
      const { id, init } = path.node;
      if (!t.isArrayPattern(id) || !t.isCallExpression(init) || !t.isIdentifier(init.callee) || motionName(init.callee.name, path.scope) !== 'useAnimate') return;
      const [scope] = id.elements;
      if (t.isIdentifier(scope)) note(refs, scope.name, path.scope);
    },
    CallExpression(path) {
      const { callee, arguments: given } = path.node;
      const [subject] = given;
      if (!t.isIdentifier(callee) || motionName(callee.name, path.scope) !== 'animate') return;
      const node = t.isTSNonNullExpression(subject) ? subject.expression : subject;
      if (t.isMemberExpression(node) && t.isIdentifier(node.object) && t.isIdentifier(node.property, { name: 'current' })) note(refs, node.object.name, path.scope);
    },
  });
  return refs;
}

interface Found {
  /** elements that get Motion's props */
  elements: SourceElement[];
  /** those of them that go to the height or width of their content */
  auto: ReadonlySet<t.Node>;
  /** Motion's props that stand before a spread, by element: what the spread holds wins over them */
  early: ReadonlyMap<t.Node, ReadonlySet<string>>;
  /** scroll views that `useScroll` follows */
  scrolls: ReadonlySet<t.Node>;
  /** elements a finger drags or pans, and the names of components of the author's that are */
  dragged: ReadonlySet<t.Node | string>;
  /** the same for those whose place or size glides */
  gliding: ReadonlySet<t.Node | string>;
}
const found = new WeakMap<NativeContext, Found>();

/** Whether an element is one of Motion's: `<motion.div>`, `<m.li>`. */
export const isMotionElement = (element: SourceElement): boolean => element.tag !== null && element.tag !== element.name;

/** Whether a component is made by `motion(Card)` or `motion.create(Card)`. */
export function isMade(view: FileView, element: Pick<SourceElement, 'name' | 'tag' | 'scope'>): boolean {
  const value = element.tag === null && !element.name.includes('.') ? view.valueOf(element.name, element.scope) : null;
  return t.isCallExpression(value) && madeOf(value, view) !== null;
}

/** The component in `motion(Card)`, or null when a call is something else. */
function madeOf(call: t.CallExpression, view: FileView): t.Expression | null {
  const callee = t.isMemberExpression(call.callee) && t.isIdentifier(call.callee.property, { name: 'create' }) ? call.callee.object : call.callee;
  if (!t.isIdentifier(callee) || !/^m(?:otion)?$/.test(motionName(callee.name, view.program.scope) ?? '')) return null;
  const [component] = call.arguments;
  return t.isExpression(component) ? component : null;
}

/** What each motion element keeps of its props, and what it says when something is lost. */
export function analyseElements(ctx: NativeContext): void {
  const view = viewOf(ctx);
  const refs = animatedRefs(view);
  const scrolled = scrolledRefs(ctx, view);
  const scrolls = new Set<t.Node>();
  const elements: SourceElement[] = [];
  const auto = new Set<t.Node>();
  const early = new Map<t.Node, Set<string>>();
  const dragged = new Set<t.Node | string>();
  const gliding = new Set<t.Node | string>();
  for (const element of view.elements) {
    const isMotions = isMotionElement(element);
    const hasRef = (held: Refs): boolean => element.tag !== null && element.node.openingElement.attributes.some((a) => t.isJSXAttribute(a) && attributeName(a) === 'ref' && isRefTo(valueOfAttribute(a), element.scope, held));
    if (hasRef(scrolled)) scrolls.add(element.node);
    const isAnimated = hasRef(refs);
    if (!isMotions && !isAnimated && !isMade(view, element)) continue;
    if (element.tag !== null) elements.push(element);
    if (goesAuto(view, element)) auto.add(element.node);
    const { attributes } = element.node.openingElement;
    const part = reorderPart(element);
    const follows = part === 'Item' ? attributes[0] : attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && FOLLOWS.test(attributeName(a)) && !isOff(valueOfAttribute(a)));
    if (follows) {
      if (!dragged.size) ctx.report('native-root', 'warning', 'A drag needs <GestureHandlerRootView style={{ flex: 1 }}> of react-native-gesture-handler around the app: without one this component throws as soon as it is shown. expo-router brings none by itself: put it in the root layout.', follows);
      dragged.add(element.tag === null ? element.name : element.node);
    }
    const glides = part === 'Item' ? null : attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && GLIDES.test(attributeName(a)) && !isOff(valueOfAttribute(a)));
    if (glides) {
      if (!gliding.size) ctx.report('native-motion', 'info', `${attributeName(glides)} moves the box itself to its new place and size, by the curve and the time of Motion. What is in it is laid out for the new size at once, where a browser stretches it on the way; and it glides whenever its place changes, not only when it is drawn again.`, glides);
      gliding.add(element.tag === null ? element.name : element.node);
      const asks = attributeOf(element.node, 'layoutDependency');
      if (asks) ctx.report('native-motion', 'warning', 'layoutDependency is not asked here: the element glides at every change of its place, not only when this value changes.', asks);
    }
    const spread = attributes.findIndex((a) => t.isJSXSpreadAttribute(a));
    if (spread > 0) early.set(element.node, new Set(attributes.slice(0, spread).flatMap((a) => (t.isJSXAttribute(a) && KEPT.test(attributeName(a)) ? [attributeName(a)] : []))));
    if (isMotions || element.tag === null) readProps(ctx, element);
  }
  found.set(ctx, { elements, auto, early, scrolls, dragged, gliding });
}

/** Whether one of its targets, or of its variants, has `height: 'auto'` or `width: 'auto'` in it. */
function goesAuto(view: FileView, element: SourceElement): boolean {
  const isAuto = (value: t.Node): boolean => {
    let has = false;
    t.traverseFast(value, (n) => void (has ||= t.isStringLiteral(n, { value: 'auto' })));
    return has;
  };
  const seen = new Set<t.Node>();
  const look = (node: t.Node, from: FileView, scope: Scope): boolean => {
    if (seen.has(node)) return false;
    seen.add(node);
    let has = false;
    t.traverseFast(node, (n) => {
      if (has) return;
      if (t.isObjectProperty(n) && t.isIdentifier(n.key) && /^(?:width|height)$/.test(n.key.name)) has = isAuto(n.value);
      else if (t.isIdentifier(n)) {
        const own = from.valueOf(n.name, scope);
        const other = own ? null : from.imported(n.name, scope);
        const value = own ?? other?.view.topLevel(other.exported);
        if (value && !t.isJSXElement(value)) has = look(value, other?.view ?? from, other ? other.view.program.scope : scope);
      }
    });
    return has;
  };
  return element.node.openingElement.attributes.some((a) => t.isJSXAttribute(a) && /^(?:initial|animate|exit|variants|while[A-Z]\w+)$/.test(attributeName(a)) && look(valueOfAttribute(a), view, element.scope));
}

function isRefTo(value: t.Expression, scope: Scope, refs: Refs): boolean {
  const binding = t.isIdentifier(value) ? scope.getBinding(value.name) : undefined;
  return !!binding && refs.has(binding);
}

function readProps(ctx: NativeContext, element: SourceElement): void {
  const { node, name, tag } = element;
  const { attributes } = node.openingElement;
  const lost = new Map<string, { names: string[]; at: t.Node }>();
  const hover: t.JSXAttribute[] = [];
  const left = new Set<t.Node>();
  for (const a of attributes) {
    if (!t.isJSXAttribute(a)) continue;
    const prop = attributeName(a);
    // the elements pass leaves Motion's props off a tag: they come back here, on a component that knows them
    if ((KEPT.test(prop) || (reorderPart(element) && REORDER.test(prop))) && tag !== null) ctx.plan(node).attrs.set(prop, valueOfAttribute(a));
    if (HOVER.test(prop)) hover.push(a);
    const out = LEFT_OUT.find(({ props }) => props.test(prop));
    if (out && !isOff(valueOfAttribute(a))) lost.set(out.say, { names: [...(lost.get(out.say)?.names ?? []), prop], at: lost.get(out.say)?.at ?? a });
    if (HOVER.test(prop) || out) left.add(a);
  }
  // a component of the author's takes its props as they are, without those that say nothing here
  if (tag === null) node.openingElement.attributes = attributes.filter((a) => !left.has(a));
  if (hover[0]) ctx.report('native-hover', 'info', `${list(hover.map(attributeName))} of <${name}> is left out: nothing rests on a phone's screen.`, hover[0]);
  for (const [say, { names, at }] of lost) ctx.report('native-motion', 'warning', `${list(names)} of <${name}> does nothing here: ${say}.`, at);
}

/** Whether an element of the file has Motion's props: it is a component that animates its host already. */
export const hasMotion = (ctx: NativeContext, node: t.Node): boolean => found.get(ctx)?.elements.some((element) => element.node === node) ?? false;

const isOff = (value: t.Expression): boolean => t.isBooleanLiteral(value, { value: false }) || t.isNullLiteral(value) || t.isIdentifier(value, { name: 'undefined' });
const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** Gives every motion element a component with Motion's props, made once for each kind of host. */
export function applyElements(ctx: NativeContext): void {
  const view = viewOf(ctx);
  const made = new Map<string, string>();
  const { elements, auto, early, scrolls, dragged, gliding } = found.get(ctx) ?? { elements: [], auto: new Set(), early: new Map(), scrolls: new Set(), dragged: new Set(), gliding: new Set() };
  for (const node of scrolls) {
    const host = t.isJSXElement(node) ? ctx.plan(node).host : null;
    if (!t.isJSXElement(node)) continue;
    if (host?.name === 'ScrollView' && host.from === 'react-native') renameElement(node, ctx.helper('motion-scroll', 'MotionScroll'));
    else ctx.report('native-scroll', 'warning', 'useScroll follows this element, which does not scroll on a phone: give it overflow-y-auto or overflow-x-auto. Until then it stays at 0.', node);
  }
  for (const element of elements) {
    const { node, tag } = element;
    const { name } = node.openingElement;
    // a host with a path (`Animated.View`) or none is not one this pass can wrap
    if (!t.isJSXIdentifier(name)) continue;
    // what useScroll follows is a component of its own already
    const host = scrolls.has(node) ? null : ctx.plan(node).host;
    const part = reorderPart(element);
    const kind: Kind = { measures: auto.has(node), drags: dragged.has(node), glides: gliding.has(node), soft: part ? null : softnessOf(ctx, node) };
    const key = `${part ? `Reorder.${part} ` : ''}${name.name}${kind.measures ? ' auto' : ''}${kind.drags ? ' drag' : ''}${kind.glides ? ' layout' : ''}${kind.soft ? ` soft ${kind.soft.fits ?? ''} ${kind.soft.fills ?? ''}` : ''}`;
    let component = made.get(key);
    if (!component) {
      component = part ? reorderFor(ctx, name.name, part) : componentFor(ctx, name.name, host, tag ?? '', kind);
      made.set(key, component);
    }
    if (kind.drags && isShapeOf(host, tag ?? '')) ctx.report('native-drag', 'warning', `<${tag}> of an SVG is not dragged: a gesture holds a view, and a shape is none. Put drag on the <motion.svg>, or on a <motion.div> around it.`, node);
    renameElement(node, component);
    if (kind.measures && host && HOLDS_WORDS.test(`${host.from}#${host.name}`)) wordsInside(ctx, element);
    beforeSpreads(node, early.get(node) ?? new Set());
  }
  view.program.traverse({
    CallExpression(path) {
      const component = madeOf(path.node, view);
      if (!component) return;
      path.node.callee = t.identifier(ctx.helper('motion-element', 'createMotion'));
      const { parent } = path;
      const isIn = (some: ReadonlySet<t.Node | string>): boolean => t.isVariableDeclarator(parent) && t.isIdentifier(parent.id) && some.has(parent.id.name);
      path.node.arguments = [component, ...optionsFor(ctx, { measures: false, drags: isIn(dragged), glides: isIn(gliding), soft: null })];
    },
    JSXExpressionContainer(path) {
      // `<motion.span>{count}</motion.span>`: Motion writes the value itself, whenever it changes
      const { expression } = path.node;
      if (!path.parentPath.isJSXElement() || t.isJSXEmptyExpression(expression) || !isMotionValue(expression, path.scope)) return;
      path.replaceWith(t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier(ctx.helper('motion-element', 'MotionNumber')), [t.jsxAttribute(t.jsxIdentifier('value'), t.jsxExpressionContainer(expression))], true), null, [], true));
    },
  });
}

/** The helpers that give the words between their tags a Text themselves. */
const HOLDS_WORDS = /^helper:(?:element-(?:anchor#Anchor|box#Box|dialog#Dialog)|form-(?:form#(?:Form|Button|Fieldset)|label#Label))$/;

/**
 * What goes to the size of its content keeps the content in a view of its own, and then a helper sees that view and no
 * words: they get their Text in there.
 */
function wordsInside(ctx: NativeContext, element: SourceElement): void {
  writeChildren(element);
  const { openingElement, children } = element.node;
  if (children.every((child) => t.isJSXElement(child) || (t.isJSXText(child) && !child.value.trim()))) return;
  const given: t.JSXAttribute[] = [];
  openingElement.attributes = openingElement.attributes.filter((a) => {
    const name = t.isJSXAttribute(a) ? attributeName(a) : null;
    if (!t.isJSXAttribute(a) || (name !== 'textStyle' && name !== 'row')) return true;
    given.push(name === 'textStyle' ? t.jsxAttribute(t.jsxIdentifier('style'), a.value) : a);
    return false;
  });
  const tag = t.jsxIdentifier(ctx.helper('text-content', 'Content'));
  children.splice(0, children.length, t.jsxElement(t.jsxOpeningElement(tag, given), t.jsxClosingElement(tag), [...children]));
}

function beforeSpreads({ openingElement }: t.JSXElement, names: ReadonlySet<string>): void {
  const { attributes } = openingElement;
  const at = attributes.findIndex((a) => t.isJSXSpreadAttribute(a));
  if (at < 0 || !names.size) return;
  const isEarly = (a: t.Node): boolean => t.isJSXAttribute(a) && names.has(attributeName(a));
  openingElement.attributes = [...attributes.slice(0, at), ...attributes.slice(at).filter(isEarly), ...attributes.slice(at).filter((a) => !isEarly(a))];
}

/** `const ReorderItemView = createReorderItem(View)`. */
function reorderFor(ctx: NativeContext, local: string, part: 'Group' | 'Item'): string {
  const name = nameFor(ctx, `Reorder${part}${local.replace(/^Native(?=[A-Z])/, '')}`);
  ctx.prelude.module.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), t.callExpression(t.identifier(ctx.helper('motion-reorder', `createReorder${part}`)), [t.identifier(local)]))]));
  return name;
}

/** What a motion component does besides moving its values. */
interface Kind {
  /** goes to the size of its content */
  measures: boolean;
  /** follows a finger */
  drags: boolean;
  /** glides to its new place and size */
  glides: boolean;
  /** has a `filter` that moves, which a view of SwiftUI around it draws on iOS */
  soft: Extract<Paint, { kind: 'filter' }> | null;
}

/** The second argument of `createMotion`, when there is one. The gestures come only with components that ask for them. */
function optionsFor(ctx: NativeContext, { measures, drags, glides, soft }: Kind): t.ObjectExpression[] {
  const options = [
    ...(measures ? [t.objectProperty(t.identifier('measures'), t.booleanLiteral(true))] : []),
    ...(drags ? [t.objectProperty(t.identifier('drag'), t.identifier(ctx.helper('motion-drag', 'DragSurface')))] : []),
    ...(soft ? [t.objectProperty(t.identifier('soft'), t.callExpression(t.identifier(ctx.helper('motion-soft', 'softly')), [...(soft.fits ? [t.stringLiteral(soft.fits)] : []), ...(soft.fits && soft.fills ? [t.stringLiteral(soft.fills)] : [])]))] : []),
    ...(glides ? [t.objectProperty(t.identifier('layout'), t.identifier(ctx.helper('motion-layout', 'useLayoutMoves')))] : []),
  ];
  return options.length ? [t.objectExpression(options)] : [];
}

const isShapeOf = (host: { from: string } | null, tag: string): boolean => host?.from === 'react-native-svg' && tag !== 'svg' && SVG_TAGS.has(tag);

function componentFor(ctx: NativeContext, local: string, host: { name: string; from: string } | null, tag: string, { measures, drags, glides, soft }: Kind): string {
  // words have no height of their own to go to: a Text is measured by itself
  const isBox = measures && host?.name !== 'Text' && host?.name !== 'ScopedText';
  if (!drags && !glides && !soft && host?.from === 'react-native' && READY.has(host.name) && (!isBox || host.name === 'View')) return ctx.helper('motion-elements', isBox ? 'MotionAutoView' : `Motion${host.name}`);
  const isShape = isShapeOf(host, tag);
  const name = nameFor(ctx, `${isShape ? 'Motion' : drags ? 'Draggable' : glides ? 'Gliding' : 'Motion'}${isBox ? 'Auto' : ''}${soft ? 'Soft' : ''}${local.replace(/^(?:Native|Svg|Motion)(?=[A-Z])/, '')}`);
  const create = isShape ? ctx.helper('motion-shape', 'createMotionShape') : ctx.helper('motion-element', 'createMotion');
  ctx.prelude.module.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), t.callExpression(t.identifier(create), [t.identifier(local), ...(isShape ? [] : optionsFor(ctx, { measures: isBox, drags, glides, soft }))]))]));
  return name;
}

/** A name of its own for a component this pass makes. */
function nameFor(ctx: NativeContext, wanted: string): string {
  const taken = new Set<string>();
  t.traverseFast(ctx.ast, (n) => {
    if (t.isIdentifier(n) || t.isJSXIdentifier(n)) taken.add(n.name);
  });
  const other = wanted.replace(/^(?:Motion|Draggable|Gliding|Reorder)/, 'Animated');
  let name = taken.has(wanted) ? other : wanted;
  for (let i = 2; taken.has(name); i++) name = `${other}${i}`;
  return name;
}
