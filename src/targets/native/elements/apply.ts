import * as t from '@babel/types';
import type { ElementPlan, NativeContext, TextRun } from '../plan.js';
import { renameElement } from '../tree.js';
import { translate, type NativeAttributes } from './attributes.js';
import { negated } from '../look/write/sheet.js';
import { attribute, call, child, element, element as made, words } from './build.js';
import { attributeName, attributeOf, hasSpread, valueOfAttribute, viewOf, type FileView, type SourceElement } from './file.js';
import type { Host } from './hosts.js';
import { componentFunction, FILLED, isOnlyText, returnsOf, shownIn, type Shown } from './shows.js';
import { isSilentPart, UNDRAWN } from './svg.js';
import { stylesAtRun } from './style-at-run.js';
import { tagRule } from './tags.js';
import { Arranger } from './text.js';

/** Names a package and React Native both use: the package's gets a longer one. */
const LONGER: Readonly<Record<string, string>> = { Text: 'SvgText', Image: 'SvgImage', Symbol: 'SvgSymbol', Pattern: 'SvgPattern', Filter: 'SvgFilter', Mask: 'SvgMask', Path: 'Path' };

/** Asks for a host by its plan and gives the name to write. Motion uses it too, for the component it animates. */
export function hostName(ctx: NativeContext, host: { name: string; from: string }): string {
  if (host.from.startsWith('helper:')) return ctx.helper(host.from.slice('helper:'.length), host.name);
  const as = host.from === 'react-native-svg' ? LONGER[host.name] : undefined;
  return ctx.use(host.from, host.name, as ? { as } : undefined);
}

/** Which ends of an element's words are ends of a line, as `endsOfLine` says: asked while its neighbours are as they were written. */
type LineEnds = ReturnType<Shown['endsOfLine']>;
const WHOLE: LineEnds = { start: true, end: true };

/** Writes the decisions into the tree: names, attributes, and a Text around every word. */
export function applyElements(ctx: NativeContext, hosts: ReadonlyMap<t.Node, Host>): void {
  const view = viewOf(ctx);
  // attributes first, in the order of the source, while every element still has the children it was written with
  const made = new Map<t.Node, { host: Host; attributes: NativeAttributes; ends: LineEnds }>();
  for (const element of view.elements) {
    const host = hosts.get(element.node);
    if (host) made.set(element.node, { host, attributes: translate(view, element, host), ends: host.isText ? shownIn(view).endsOfLine(element) : WHOLE });
  }
  // then the innermost first: a parent moves its children as they are by then
  for (const element of [...view.elements].reverse()) {
    const found = made.get(element.node);
    if (found) write(view, element, found.host, found.attributes, found.ends);
    else if (element.tag === null) insideComponent(view, element);
  }
  roots(view);
  sweep(view);
  hideInText(view);
  surround(ctx);
}

/** Components that take no children of their own to paint over or under. */
const LEAVES = /^(?:Image|Picture|TextInput|TextField|Checkbox|Radio|Range|Video|Audio|Frame|Html|Meter|Select|FileField|DateField|Hidden|Sketch)$/;

/**
 * Puts what the other passes asked for around an element (a mask, a clip) and under or over its content (a skin, a
 * `::before`). An element that holds only words or nothing cannot hold a layer: a box around it does.
 */
function surround(ctx: NativeContext): void {
  const done = new Set<t.Node>();
  viewOf(ctx).program.traverse({
    JSXElement: {
      exit(path) {
        const { node } = path;
        const { start } = node.openingElement;
        const plan = start == null ? undefined : ctx.elements.get(start);
        if (!plan || done.has(node) || (!plan.wraps.length && !plan.layers.length)) return;
        done.add(node);
        const layers = (place: 'under' | 'over'): t.JSXElement[] => plan.layers.filter((layer) => layer.place === place).map((layer) => layer.element);
        let made = node;
        const holds = !plan.isText && !LEAVES.test(plan.host?.name ?? '');
        if (plan.layers.length && holds) {
          node.children = [...layers('under'), ...node.children, ...layers('over')];
          node.openingElement.selfClosing = false;
          node.closingElement = t.jsxClosingElement(t.cloneNode(node.openingElement.name));
        } else if (plan.layers.length) made = element(ctx.use('react-native', 'View'), [], [...layers('under'), made, ...layers('over')]);
        for (const wrap of [...plan.wraps].reverse()) (plan.around ??= []).unshift((made = element(hostName(ctx, wrap), [...wrap.props].map(([name, value]) => attribute(name, value)), [made])));
        if (made === node) return;
        // in a list React looks for the key on the outermost element
        const key = attributeOf(node, 'key');
        if (key) {
          node.openingElement.attributes = node.openingElement.attributes.filter((a) => a !== key);
          made.openingElement.attributes.unshift(key);
        }
        path.replaceWith(made);
        path.skip();
      },
    },
  });
}

function write(view: FileView, element: SourceElement, host: Host, made: NativeAttributes, ends: LineEnds): void {
  const { ctx } = view;
  const { node } = element;
  const plan = ctx.plan(node);
  const { openingElement } = node;
  // the motion pass may have made the host another component of the same kind
  const planned = plan.host ?? host;
  renameElement(node, plan.isSizedByStyle ? ctx.helper('element-drawing', 'Drawing') : hostName(ctx, planned));
  const kept = openingElement.attributes.filter((a): a is t.JSXAttribute => t.isJSXAttribute(a) && ['className', 'class', 'style', 'key', 'ref'].includes(attributeName(a)) && !(made.takesRef && attributeName(a) === 'ref'));
  const written = attributeOf(node, 'children');
  if (written && !node.children.length) node.children = [child(valueOfAttribute(written))];
  const key = kept.filter((a) => attributeName(a) === 'key');
  const rest = kept.filter((a) => attributeName(a) !== 'key');
  // an SVG that hands on what it was given keeps the order too: what comes after the spread wins
  const handsOn = host.from === 'react-native-svg' && hasSpread(node) ? view.ctx.helper('element-svg', host.name === 'Svg' ? 'svgProps' : /^Text|^TSpan/.test(host.name) ? 'svgTextProps' : 'shapeProps') : null;
  const own = host.web || handsOn ? inOrder(openingElement.attributes, made, rest, handsOn) : [...made.spreads.map((s) => t.jsxSpreadAttribute(s)), ...rest, ...[...made.props].map(([name, value]) => attribute(name, value))];
  openingElement.attributes = [...key, ...own];
  plan.hidden ??= made.hidden;
  if (made.words) node.children = [child(made.words)];
  for (const [name, value] of plan.attrs) {
    openingElement.attributes = openingElement.attributes.filter((a) => !t.isJSXAttribute(a) || attributeName(a) !== name);
    if (value) openingElement.attributes.push(attribute(name, value));
  }
  arrange(view, element, host, plan, ends);
  openingElement.selfClosing = !node.children.length;
  node.closingElement = node.children.length ? t.jsxClosingElement(t.cloneNode(openingElement.name)) : null;
}

/** For a component that takes the web's attributes: each in the place it was written, before or after a spread. */
function inOrder(source: t.JSXOpeningElement['attributes'], made: NativeAttributes, kept: readonly t.JSXAttribute[], through: string | null): t.JSXOpeningElement['attributes'] {
  const left = new Map(made.props);
  const out: t.JSXOpeningElement['attributes'] = made.spreads.map((s) => t.jsxSpreadAttribute(s));
  for (const a of source) {
    if (t.isJSXSpreadAttribute(a)) out.push(through ? t.jsxSpreadAttribute(call(through, a.argument)) : a);
    else if (kept.includes(a)) out.push(a);
    else {
      const name = made.renamed.get(a) ?? attributeName(a);
      const value = left.get(name);
      if (value === undefined) continue;
      left.delete(name);
      out.push(attribute(name, value));
    }
  }
  const added = [...left].map(([name, value]) => attribute(name, value));
  // what the element is by itself comes first, so that a spread can say otherwise
  const isLabel = !source.some((a) => t.isJSXAttribute(a) && attributeName(a) === 'aria-labelledby');
  const isOwn = (a: t.JSXAttribute): boolean => ['role', 'accessible', 'accessibilityLabel'].includes(attributeName(a)) || (isLabel && attributeName(a) === 'aria-label');
  return [...added.filter(isOwn), ...out, ...added.filter((a) => !isOwn(a))];
}

/** `<title>`, `{title && <title>…</title>}`: parts of an SVG that draw nothing, also when they are only there at times. */
function isSilent(view: FileView, part: t.Node): boolean {
  if (t.isJSXElement(part)) return isSilentPart(view.element(part)?.tag ?? '');
  if (t.isJSXExpressionContainer(part)) return isSilent(view, part.expression);
  if (t.isLogicalExpression(part, { operator: '&&' })) return isSilent(view, part.right);
  if (!t.isConditionalExpression(part)) return false;
  const sides = [part.consequent, part.alternate];
  return sides.some((side) => isSilent(view, side)) && sides.every((side) => t.isNullLiteral(side) || t.isIdentifier(side, { name: 'undefined' }) || isSilent(view, side));
}

/** The children of a part of an SVG: only `<text>` draws words, and in a `<foreignObject>` HTML starts again. */
function drawing(view: FileView, { node, scope, tag }: SourceElement): void {
  const arranger = new Arranger(view, shownIn(view), (run) => void view.ctx.plan(node).runs.push(run));
  const children = node.children.filter((c) => !isSilent(view, c));
  if (tag === 'text' || tag === 'tspan' || tag === 'textPath') node.children = children;
  else if (tag === 'foreignObject') node.children = arranger.inBox(children, scope, { items: false, pre: false });
  else if (tag === 'linearGradient' || tag === 'radialGradient') node.children = arranger.stops(children, scope);
  else node.children = arranger.inDrawing(children, scope);
}

/** Options are read by their select, not shown in their place; the parts of a drawing have rules of their own. */
const hasBoxInside = (host: Host): boolean => host.from !== 'react-native-svg' && !['Option', 'OptionGroup', 'Select'].includes(host.name) && !host.isText;

/** Decides how the children of every box stand, before anything is written: the look pass lays the box out by it. */
export function decideChildren(ctx: NativeContext, hosts: ReadonlyMap<t.Node, Host>): void {
  const view = viewOf(ctx);
  const shown = shownIn(view);
  for (const element of view.elements) {
    const { node, scope, tag } = element;
    const host = hosts.get(node);
    if (!host || !hasBoxInside(host) || !node.children.length) continue;
    const plan = ctx.plan(node);
    const facts = shown.factsOf(element);
    const line = facts.inner === 'items' ? false : new Arranger(view, shown, () => undefined).lineIn(node.children, scope, facts.pre || tag === 'pre');
    plan.children = line ? 'line' : facts.inner === 'items' ? 'items' : 'blocks';
    plan.spaced = line === 'spaced';
  }
}

/** Writes out the children an element gets by `{...props}`, so that a box can stand around them. */
export function writeChildren({ node, scope }: SourceElement): void {
  const { attributes } = node.openingElement;
  const spread = attributes.findLast((a) => t.isJSXSpreadAttribute(a));
  if (node.children.length || attributeOf(node, 'children') || !t.isIdentifier(spread?.argument)) return;
  const from = scope.getBinding(spread.argument.name)?.path.node;
  const pattern = t.isVariableDeclarator(from) ? from.id : from;
  // `({ children, ...props })`: the rest has none
  if (t.isObjectPattern(pattern) && pattern.properties.some((p) => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'children' }))) return;
  node.children = [t.jsxExpressionContainer(t.memberExpression(t.cloneNode(spread.argument), t.identifier('children')))];
  node.openingElement.selfClosing = false;
  node.closingElement = t.jsxClosingElement(t.cloneNode(node.openingElement.name));
}

function arrange(view: FileView, element: SourceElement, host: Host, plan: ElementPlan, ends: LineEnds): void {
  const { node, scope, tag } = element;
  // a list makes the ScrollView itself, and gives its words a Text
  const inScroll = host.web && !!plan.scroll && host.name !== 'List';
  if (host.name === 'Sketch') return void (node.children = []);
  if (inScroll) writeChildren(element);
  if (host.from === 'react-native-svg') {
    const ref = host.name === 'Svg' ? attributeOf(node, 'ref') : undefined;
    if (ref) ref.value = t.jsxExpressionContainer(call(view.ctx.helper('element-svg', 'svgView'), valueOfAttribute(ref)));
    // a step of a filter that is not drawn asks for nothing inside it
    if (UNDRAWN.has(tag ?? '')) node.children = [];
    drawing(view, element);
    return;
  }
  if (FILLED.has(node) && !host.isText && hasBoxInside(host)) {
    // code writes words into this box: here is the Text for them
    const text = made(view.ctx.use('react-native', 'Text'), []);
    node.children = [text];
    plan.runs.push({ kind: 'text', element: text });
    return;
  }
  if (!node.children.length || !(host.isText || hasBoxInside(host))) return;
  const shown = shownIn(view);
  const facts = shown.factsOf(element);
  const pre = facts.pre || tag === 'pre';
  const arranger = new Arranger(view, shown, (run) => void plan.runs.push(run));
  if (host.isText) {
    const parent = view.parentOf(element);
    const within = parent?.tag ? (view.ctx.elements.get(parent.node.openingElement.start ?? -1)?.isText ?? false) : false;
    node.children = arranger.inText(node.children, scope, pre, within ? { start: false, end: false } : ends, !within && shown.keepsEnds(element));
    return;
  }
  const items = facts.inner === 'items';
  node.children = host.web && !inScroll ? arranger.inComponent(node.children, scope, items) : arranger.inBox(node.children, scope, { items, pre }, plan.children === 'line');
}

/** A component of the project or a library: it takes its children as they are, but not tags of the web. */
function insideComponent(view: FileView, element: SourceElement): void {
  const { node, scope } = element;
  const inScroll = !!view.ctx.elements.get(node.start ?? -1)?.scroll;
  if (inScroll) writeChildren(element);
  if (!node.children.length) return;
  const plan = view.ctx.plan(node);
  const arranger = new Arranger(view, shownIn(view), (run) => void plan.runs.push(run));
  if (inScroll) return void (node.children = arranger.inBox(node.children, scope, { items: shownIn(view).factsOf(element).inner === 'items', pre: false }, false));
  const around = view.parentOf(element);
  const inBox = around?.tag && !(view.ctx.elements.get(around.node.openingElement.start ?? -1)?.isText ?? false);
  // a provider or a fragment shows its children where it stands itself: a line of them is laid out by the box around it
  if (/(?:^|\.)(?:Fragment|Suspense|StrictMode|Provider|AnimatePresence)$/.test(element.name) && (inBox || !around)) node.children = arranger.inBox(node.children, scope, { items: !isOnlyText(shownIn(view).children(node, scope)), pre: false, isLoose: /(?:^|\.)Fragment$/.test(element.name) }, true);
  else node.children = arranger.inComponent(node.children, scope, false, node);
}

/** What components return, and fragments held by props and constants: words there get a Text, as nobody around can give them one. */
function roots(view: FileView): void {
  const { ctx } = view;
  const runs: TextRun[] = [];
  const arranger = new Arranger(view, shownIn(view), (run) => void runs.push(run));
  view.program.traverse({
    Function(path) {
      const { node } = path;
      if (!isComponent(node, path.parent)) return;
      if (t.isExpression(node.body)) {
        node.body = arranger.root(node.body, path.scope);
        return;
      }
      const values = new Set<t.Node>(returnsOf(node));
      path.traverse({
        ReturnStatement(at) {
          if (at.node.argument && values.has(at.node.argument)) at.node.argument = arranger.root(at.node.argument, at.scope);
        },
      });
    },
    JSXFragment(path) {
      // a fragment in markup is part of what is around it
      if (path.parentPath.isJSXElement() || path.parentPath.isJSXFragment() || view.around(path)) return;
      const made = arranger.root(path.node, path.scope);
      if (made !== path.node) path.replaceWith(made);
      path.skip();
    },
  });
  if (runs.length) rootRuns.set(ctx, runs);
}

/** Tags that are no element on a phone and stand where no parent has dealt with them, as in `{last && <br/>}`. */
function sweep(view: FileView): void {
  const styles = stylesAtRun(view.ctx);
  view.program.traverse({
    JSXElement(path) {
      const tag = view.element(path.node)?.tag;
      const kind = tag ? tagRule(tag)?.kind : undefined;
      const inside = path.parentPath.isJSXElement() || path.parentPath.isJSXFragment();
      const put = (value: t.Expression): void => void path.replaceWith(inside ? t.jsxExpressionContainer(value) : value);
      if (kind === 'break') put(t.stringLiteral('\n'));
      else if (kind === 'soft-break') put(t.stringLiteral('\u200b'));
      else if (tag === 'style' && styles.has(path.node)) path.replaceWith(element(view.ctx.helper('look-frames', 'StyleFrames'), [attribute('css', styles.get(path.node)?.css ?? t.stringLiteral(''))]));
      else if (kind === 'nothing') put(t.nullLiteral());
      else if (kind === 'children') path.replaceWith(t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), path.node.children));
    },
  });
}

/** The text of a child that is nothing else, and that child with another text. */
const textOfChild = (node: t.Node | undefined): string | null => (t.isJSXText(node) ? node.value : t.isJSXExpressionContainer(node) && t.isStringLiteral(node.expression) ? node.expression.value : null);

/**
 * Words in the middle of a sentence that are hidden at times, as `<span className="hidden sm:inline">`. The style of a Text
 * inside another Text cannot hide it, so it is only there while it shows, and of the spaces on both sides one goes with it.
 */
function hideInText(view: FileView): void {
  const { ctx } = view;
  const plans = [...ctx.elements.values()];
  if (!plans.some((plan) => plan.isText && plan.hidden)) return;
  const texts = new Set<t.Node>([...plans.flatMap((plan) => plan.runs), ...(rootRuns.get(ctx) ?? [])].flatMap((run) => (run.kind === 'text' ? [run.element] : [])));
  const planOf = (node: t.Node | null | undefined) => (t.isJSXElement(node) && node.openingElement.start != null ? ctx.elements.get(node.openingElement.start) : undefined);
  view.program.traverse({
    JSXElement: {
      exit(path) {
        const { node } = path;
        const plan = planOf(node);
        const around = path.findParent((p) => p.isJSXElement())?.node;
        if (!plan?.isText || !plan.hidden || !around || !(texts.has(around) || planOf(around)?.isText)) return;
        const { hidden } = plan;
        const parent = path.parentPath.node;
        if (!t.isJSXElement(parent) && !t.isJSXFragment(parent)) {
          path.replaceWith(hidden === true ? t.nullLiteral() : t.conditionalExpression(negated(hidden), node, t.nullLiteral()));
          path.skip();
          return;
        }
        const at = parent.children.indexOf(node);
        const [before, after] = [textOfChild(parent.children[at - 1]), textOfChild(parent.children[at + 1])];
        const isSpaced = before !== null && before.endsWith(' ') && !!after?.startsWith(' ');
        const shown = isSpaced ? t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), [words(' '), node]) : node;
        parent.children = [
          ...parent.children.slice(0, at - (isSpaced ? 1 : 0)),
          ...(isSpaced ? [words(before.slice(0, -1))] : []),
          ...(hidden === true ? [] : [child(t.logicalExpression('&&', negated(hidden), shown))]),
          ...parent.children.slice(at + 1),
        ];
        path.skip();
      },
    },
  });
}

/** Runs that belong to no element of the source: made where a component returns bare words. */
export const rootRuns = new WeakMap<NativeContext, TextRun[]>();

/** `(count: number) => …` */
function takesPlain(param: t.Node | undefined): boolean {
  const type = t.isIdentifier(param) && t.isTSTypeAnnotation(param.typeAnnotation) ? param.typeAnnotation.typeAnnotation : null;
  return t.isTSStringKeyword(type) || t.isTSNumberKeyword(type) || t.isTSBooleanKeyword(type) || t.isTSArrayType(type);
}

/** Whether React renders the function: its name says so, or `forwardRef` and `memo` take it. React hands it props, so one that takes a word or a number is none. */
function isComponent(fn: t.Function, parent: t.Node): boolean {
  // what a class shows: `class Boundary extends Component { render() { … } }`
  if (t.isClassMethod(fn)) return !fn.static && t.isIdentifier(fn.key, { name: 'render' });
  if (takesPlain(fn.params[0])) return false;
  if ((t.isFunctionDeclaration(fn) || t.isFunctionExpression(fn)) && fn.id) return /^[A-Z]/.test(fn.id.name);
  if (t.isVariableDeclarator(parent)) return t.isIdentifier(parent.id) && /^[A-Z]/.test(parent.id.name);
  return t.isExportDefaultDeclaration(parent) || (t.isCallExpression(parent) && componentFunction(parent) === fn);
}
