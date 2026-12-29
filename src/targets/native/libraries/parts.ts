import * as t from '@babel/types';
import { noFile, siteAddress } from '../addresses.js';
import { attributeName, attributeOf, bare, passesOn, valueOfAttribute, viewOf, type FileView, type SourceElement } from '../elements/file.js';
import { isIconElement } from '../look/read/icons.js';
import type { NativeContext } from '../plan.js';
import { drawsNothing, holdsOnly, partOf, type Part } from './drawn.js';
import { helperOf } from './imports.js';
import { lossOf, libraryOf, RADIX } from './table.js';
import { exportsOf, gives, takesOf } from './takes.js';
import { isDrawn, sdkPartOf } from './ui-sdk.js';

/** What every element may have written on it, whatever it is: React's own, what the look and elements passes take, and marks such as `tremor-id`. */
const ALWAYS = /^(?:className|class|style|key|ref|children|id|suppressHydrationWarning|(?!aria-)[a-z][a-z\d]*-[\w-]*)$/;

/** Plans each part of a mapped library: its host, for the look pass to style, and says which props do nothing here. */
export function planParts(ctx: NativeContext): void {
  const view = viewOf(ctx);
  for (const element of view.elements) {
    // what stands around a box and draws none has no style of its own
    if (passesOn(element.node)) {
      ctx.plan(element.node).isNoElement = true;
      continue;
    }
    const origin = view.originOf(element.name.split('.')[0] ?? '', element.scope);
    if (origin ? libraryOf(origin.from)?.kind === 'package' : element.tag === null && attributeOf(element.node, 'aria-hidden') && isIconElement(view, element)) hideFromReaders(element.node);
    const part = partOf(view, element);
    const behaves = part ? null : sdkPartOf(view, element);
    if (behaves) {
      if (isDrawn(behaves)) ctx.plan(element.node).host = { name: element.name, from: 'helper:sdk-parts', form: 'native' };
      else if (!attributeOf(element.node, 'render')) ctx.plan(element.node).isNoElement = true;
      continue;
    }
    if (!part) {
      if (element.tag === null) lostThrough(ctx, view, element);
      continue;
    }
    if (part.isWhole && !gives(part.piece, part.name)) {
      ctx.report('native-library', 'error', `<${element.name}> has no native form: the ${part.piece} helper has no ${part.name}.`, element.node);
      continue;
    }
    if (part.piece === 'lib-input-otp' && part.name === 'OTPInput') dressContainer(element);
    lostOn(ctx, element, [part], new Set());
    if (holdsOnly(part)) ctx.plan(element.node).isNoElement = true;
    if (!drawsNothing(part)) ctx.plan(element.node).host = { name: element.name, from: `helper:${part.piece}`, form: 'native', part: part.name };
  }
}

/**
 * `DialogOverlay.displayName = DialogPrimitive.Overlay.displayName`: the parts here are plain functions that have no such
 * name, so the one the web package gives them is written.
 */
export function namePartsAsOnTheWeb(ctx: NativeContext): void {
  const view = viewOf(ctx);
  view.program.traverse({
    // `Accordion.displayName = 'Accordion'`, where that is a part by another name: the part is no component of this file
    ExpressionStatement(path) {
      const { expression } = path.node;
      const left = t.isAssignmentExpression(expression) ? expression.left : null;
      if (!t.isMemberExpression(left) || left.computed || !t.isIdentifier(left.property, { name: 'displayName' }) || !t.isIdentifier(left.object)) return;
      const held = path.scope.getBinding(left.object.name)?.path.node;
      const init = t.isVariableDeclarator(held) ? held.init : null;
      const first = t.isMemberExpression(init) ? init.object : init;
      const origin = t.isIdentifier(first) ? view.originOf(first.name, path.scope) : null;
      if (origin && helperOf(origin.from, origin.name)) path.remove();
    },
    MemberExpression(path) {
      const { node, parent } = path;
      if (node.computed || !t.isIdentifier(node.property, { name: 'displayName' }) || (t.isAssignmentExpression(parent) && parent.left === node)) return;
      const of = node.object;
      const [first, member] = t.isIdentifier(of) ? [of.name, null] : t.isMemberExpression(of) && !of.computed && t.isIdentifier(of.object) && t.isIdentifier(of.property) ? [of.object.name, of.property.name] : ['', null];
      const origin = first ? view.originOf(first, path.scope) : null;
      const helper = origin && helperOf(origin.from, origin.name);
      if (!origin || !helper) return;
      const whole = helper.name === '*';
      const part = whole ? member : member === null ? helper.name : `${helper.name}.${member}`;
      if (!part || !exportsOf(helper.piece).has(part.split('.')[0] ?? '')) return;
      const library = Object.values(RADIX).find(([, piece]) => piece === helper.piece)?.[0] ?? '';
      const name = whole ? (part === 'Root' ? library : part.startsWith(library) ? part : library + part) : part;
      path.replaceWith(t.stringLiteral(name || part));
    },
  });
}

/** `className` of an OTPInput is for the field nobody sees, and what is seen is the box around it, which has a name of its own for its classes. */
function dressContainer({ node: { openingElement } }: SourceElement): void {
  const named = (name: string): t.JSXAttribute | undefined => openingElement.attributes.find((one): one is t.JSXAttribute => t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name }));
  const container = named('containerClassName');
  if (!container) return;
  const field = named('className');
  openingElement.attributes = openingElement.attributes.filter((one) => one !== field);
  container.name = t.jsxIdentifier('className');
}

/** `aria-hidden="true"` is a word on the web and a boolean to an icon of a phone. */
function hideFromReaders(node: t.JSXElement): void {
  for (const attribute of node.openingElement.attributes) {
    if (t.isJSXAttribute(attribute) && attributeName(attribute) === 'aria-hidden' && t.isStringLiteral(attribute.value)) attribute.value = t.jsxExpressionContainer(t.booleanLiteral(attribute.value.value === 'true'));
  }
}

/** Names the attributes of an element that none of the parts they reach does anything with. */
function lostOn(ctx: NativeContext, element: SourceElement, parts: Part[], own: ReadonlySet<string>): void {
  const takes = parts.map((part) => ({ part, takes: takesOf(part.piece, part.name) }));
  if (!takes.length || takes.some((one) => !one.takes)) return;
  if (takes.every((one) => one.takes?.nothing)) {
    ctx.report('native-library', 'info', `<${element.name}> draws nothing on a phone.`, element.node);
    return;
  }
  for (const attribute of element.node.openingElement.attributes) {
    if (!t.isJSXAttribute(attribute)) continue;
    const prop = attributeName(attribute);
    // a `loader` of next/image makes the address itself
    const site = prop === 'src' && !attributeOf(element.node, 'loader') ? siteAddress(valueOfAttribute(attribute), viewOf(ctx), element.scope) : null;
    if (site) ctx.report('native-image', site.always ? 'error' : 'warning', noFile('picture', site.text), attribute);
    if (ALWAYS.test(prop) || own.has(prop)) continue;
    const first = takes[0]?.part;
    if (!first || takes.some((one) => one.takes?.read.has(prop) || one.takes?.any)) continue;
    const { severity, why } = lossOf(first.piece, prop);
    ctx.report('native-library', severity, `\`${prop}\` of <${element.name}> does nothing here: ${why}.`, attribute);
  }
}

/** The usual wrapper (`<Drawer dismissible>` of `({ ...props }) => <DrawerPrimitive.Root {...props} />`) hands its props to a part. */
function lostThrough(ctx: NativeContext, view: FileView, element: SourceElement): void {
  if (element.name.includes('.')) return;
  const reached = reachedBy(view, element, 0);
  if (reached) lostOn(ctx, element, reached.parts, reached.own);
}

/** The parts the props of a project component reach, with those it takes itself; null when they go anywhere else too. */
function reachedBy(view: FileView, element: SourceElement, depth: number): { parts: Part[]; own: Set<string> } | null {
  const from = view.imported(element.name, element.scope);
  const home = from?.view ?? view;
  const node = componentOf(from ? home.topLevel(from.exported) : view.valueOf(element.name, element.scope));
  const props = node?.params[0];
  if (!node || depth > 3) return null;
  const own = new Set<string>();
  let rest: string | null = t.isIdentifier(props) ? props.name : null;
  if (t.isObjectPattern(props)) {
    for (const p of props.properties) {
      if (t.isRestElement(p)) rest = t.isIdentifier(p.argument) ? p.argument.name : null;
      else if (t.isIdentifier(p.key)) own.add(p.key.name);
      else if (t.isStringLiteral(p.key)) own.add(p.key.value);
    }
  }
  if (rest === null) return null;
  const parts: Part[] = [];
  let isKnown = true;
  let uses = 0;
  t.traverseFast(node.body, (n) => {
    if (t.isIdentifier(n, { name: rest })) uses++;
  });
  for (const inner of home.elements) {
    if (!inner.node.openingElement.attributes.some((a) => t.isJSXSpreadAttribute(a) && t.isIdentifier(bare(a.argument), { name: rest })) || !inner.path.findParent((p) => p.node === node)) continue;
    uses--;
    const part = partOf(home, inner);
    const further = part || inner.tag !== null ? null : reachedBy(home, inner, depth + 1);
    if (part) parts.push(part);
    else if (further) {
      parts.push(...further.parts);
      for (const name of further.own) own.add(name);
    } else isKnown = false;
  }
  // `props.open` or `useThing(props)`: read by something else than the parts
  return isKnown && uses === 0 && parts.length ? { parts, own } : null;
}

/** The function of a component, also inside `forwardRef` and `memo`. */
function componentOf(node: t.Node | null): t.Function | null {
  let inner = node;
  while (t.isCallExpression(inner)) inner = inner.arguments[0] ?? null;
  return t.isFunction(inner) ? inner : null;
}
