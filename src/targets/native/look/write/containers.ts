import * as t from '@babel/types';
import type { NativeContext } from '../../plan.js';
import { printValue, word, type Part } from '../css/value.js';
import type { Look } from '../engine.js';
import { ROOM, SPAN_OF, VARS, WINDOW } from '../native/values.js';
import type { Reading } from '../native/reading.js';
import type { LookElement } from '../read/tree.js';
import { leavesOf, vary, World, type Question, type Settle } from '../world.js';
import { componentAround, type Asking } from './asking.js';

/**
 * `@container card (max-width: 420px)`: a style that asks how large a box around the element is, in this component or in
 * another. The box tells what is in it when it is laid out (native-runtime/look-contain).
 */
export interface Container {
  element: LookElement;
  names: readonly string[];
  /** its height counts as well */
  both: boolean;
  /** only what stands right in it asks for its width: `padding: 0 calc(50% - 200px)` */
  isRoom?: boolean;
}

type Least = Extract<Question, { kind: 'least' }>;

const found = new WeakMap<Look, readonly Container[]>();
const asked = new WeakMap<Look, Set<Container>>();

/** All elements of the conversion that are containers. */
export function containersOf(look: Look): readonly Container[] {
  let list = found.get(look);
  if (!list) found.set(look, (list = [...look.conversion.files.values()].flatMap((ctx) => look.file(ctx).elements).flatMap((element) => containerOf(look, element) ?? [])));
  return list;
}

function containerOf({ cascade }: Look, element: LookElement): Container | null {
  if (!element.source || element.tag === null || !['container', 'container-type'].some((name) => cascade.mentions(element, name))) return null;
  const words = (name: string): string[] => cascade.applied(element, name)[0]?.value.flatMap((part: Part) => word(part) ?? (part.type === 'slash' ? '/' : [])) ?? [];
  const short = words('container');
  const slash = short.indexOf('/');
  const type = words('container-type')[0] ?? (slash === -1 ? null : short[slash + 1]);
  if (type !== 'inline-size' && type !== 'size') return null;
  const named = words('container-name');
  return { element, names: (named.length ? named : slash === -1 ? [] : short.slice(0, slash)).filter((name) => name !== 'none'), both: type === 'size' };
}

/** The containers a question may be about. An element is in none of its own. */
export function containersFor(look: Look, element: LookElement, { of, side }: Pick<Least, 'of' | 'side'>): readonly Container[] {
  return containersOf(look).filter((one) => one.element !== element && (!of || one.names.includes(of)) && (side === 'width' || one.both));
}

const rooms = new WeakMap<LookElement, Container>();

/** How wide the box is that an element stands right in, as code; null when that is not one of its own component. */
export function roomAround(look: Look, element: LookElement): t.Expression | null {
  const { parent } = element;
  if (!element.source || !parent?.source || parent.tag === null || !/^(?:View|Pressable|ScrollView|Animated\.View)$/.test(parent.file?.ctx.elements.get(parent.start)?.host?.name ?? '')) return null;
  let room = rooms.get(parent);
  if (!room) rooms.set(parent, (room = { element: parent, names: [], both: false, isRoom: true }));
  askContainers(look, [room]);
  return t.callExpression(t.identifier(ROOM), [t.identifier(`${VARS}around:${element.start}`)]);
}

/** How large the nearest container is that an element is in, as code: what `cqw` and `cqh` are shares of. Without any it is the window. */
export function spanAround(look: Look, element: LookElement, side: 'width' | 'height'): t.Expression {
  const containers = containersFor(look, element, { of: '', side });
  if (!containers.length) return t.identifier(side === 'width' ? WINDOW.vw : WINDOW.vh);
  askContainers(look, containers);
  return t.callExpression(t.identifier(SPAN_OF), [placeAmong(containers, element), t.stringLiteral(side)]);
}

const placeAmong = (containers: readonly Container[], element: LookElement): t.Identifier => t.identifier(`${VARS}${isAmong(containers, element) ? `around:${element.start}` : 'top'}`);

/** Where an element that is handed a class has the size of its container from. */
export const placeOfSpan = (look: Look, element: LookElement): t.Identifier => placeAmong(containersOf(look), element);

/** Whether one of the containers stands in the component of an element: a hook at the top of that cannot see it. */
export function isAmong(containers: readonly Container[], element: LookElement): boolean {
  const fn = element.source && componentAround(element.source.path)?.node;
  return !fn || containers.some((one) => !!one.element.source && componentAround(one.element.source.path)?.node === fn);
}

/** Remembers that somebody asks for the size of some containers. */
export function askContainers(look: Look, containers: readonly Container[]): void {
  const all = asked.get(look) ?? new Set();
  for (const one of containers) all.add(one);
  asked.set(look, all);
}

/** How much of the width and the height of an element are its padding and border; null when that is not always the same. */
function insetOf(look: Look, element: LookElement, settle: Settle): [number, number] | null {
  const add = (r: Reading, sides: readonly string[]): number | null => {
    let all = 0;
    for (const side of sides) {
      const padding = look.cascade.mentions(element, `padding-${side}`) ? r.points(`padding-${side}`) : 0;
      const line = look.cascade.mentions(element, `border-${side}-width`) && !/^(?:none|hidden)?$/.test(r.word(`border-${side}-style`)) ? r.points(`border-${side}-width`) : 0;
      if (padding === null || line === null) return null;
      all += padding + line;
    }
    return all;
  };
  const insets = (sides: readonly string[]): (number | null)[] => leavesOf(vary((world) => add(look.read(element, world), sides), (a, b) => a === b, World.open.settledBy(settle)));
  const [[x = null, ...otherX], [y = null, ...otherY]] = [insets(['left', 'right']), insets(['top', 'bottom'])];
  return x === null || y === null || otherX.length || otherY.length ? null : [x, y];
}

/** Whether a padding is a share of what is around the element, which its style does not say in points. */
const hasShare = (look: Look, element: LookElement, settle: Settle): boolean =>
  ['left', 'right', 'top', 'bottom'].some((side) => look.cascade.mentions(element, `padding-${side}`) && leavesOf(vary((world) => /%/.test(printValue(look.read(element, world).value(`padding-${side}`))), (a, b) => a === b, World.open.settledBy(settle))).some(Boolean));

/** Has the asked elements of a file hear their size. Called before any scope is put around one, and gives what puts theirs there. */
export function hearContainers(ctx: NativeContext, look: Look, asking: Asking, settle: (element: LookElement) => Settle): () => void {
  const mine = new Map<LookElement, Container & { isBoth: boolean }>();
  for (const one of asked.get(look) ?? []) {
    if (one.element.file?.ctx !== ctx) continue;
    const other = mine.get(one.element);
    mine.set(one.element, { ...(one.isRoom && other ? other : one), isRoom: !!one.isRoom || !!other?.isRoom, isBoth: other ? true : false });
  }
  const scopes = [...mine.values()].map(({ element, names, both, isRoom, isBoth }) => {
    const source = element.source;
    if (!source) return () => {};
    const inset = insetOf(look, element, settle(element));
    // what it is at the time stands in the style the element is drawn with
    if (!inset && hasShare(look, element, settle(element))) ctx.report('native-style', 'warning', 'The styles in this element ask for its size, and its padding is a share of what is around it: they are told its size with that padding in it.', source.node.openingElement);
    const name = asking.nameOf('contain');
    const { attributes } = source.node.openingElement;
    const own = attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && a.name.name === 'onLayout');
    const before = own && t.isJSXExpressionContainer(own.value) && t.isExpression(own.value.expression) ? own.value.expression : null;
    const event = t.identifier('event');
    const hears = before
      ? t.arrowFunctionExpression([event], t.blockStatement([before, t.identifier(name)].map((fn) => t.expressionStatement(t.callExpression(fn, [t.cloneNode(event)])))))
      : t.identifier(name);
    source.node.openingElement.attributes = [...attributes.filter((a) => a !== own), t.jsxAttribute(t.jsxIdentifier('onLayout'), t.jsxExpressionContainer(hears))];
    return () => {
      const { node } = source;
      const inner = t.jsxElement(node.openingElement, node.closingElement, node.children);
      const key = inner.openingElement.attributes.find((a) => t.isJSXAttribute(a) && a.name.name === 'key');
      if (key) inner.openingElement.attributes = inner.openingElement.attributes.filter((a) => a !== key);
      const scope = (): t.JSXIdentifier => t.jsxIdentifier(ctx.helper('look-contain', 'ContainerScope'));
      const list = (items: readonly t.Expression[]): t.JSXExpressionContainer => t.jsxExpressionContainer(t.arrayExpression([...items]));
      node.openingElement = t.jsxOpeningElement(scope(), [
        ...(key ? [key] : []),
        ...(names.length ? [t.jsxAttribute(t.jsxIdentifier('names'), list(names.map((one) => t.stringLiteral(one))))] : []),
        ...(!inset ? [t.jsxAttribute(t.jsxIdentifier('inset'), t.stringLiteral('style'))] : []),
        ...(inset?.some((one) => one) ? [t.jsxAttribute(t.jsxIdentifier('inset'), list(inset.map((one) => t.numericLiteral(one))))] : []),
        ...(both ? [t.jsxAttribute(t.jsxIdentifier('both'))] : []),
        // it is one for `@container` as well, or only for what stands right in it
        ...(isRoom ? [t.jsxAttribute(t.jsxIdentifier('room'), t.stringLiteral(isBoth ? 'also' : 'only'))] : []),
      ]);
      node.closingElement = t.jsxClosingElement(scope());
      node.children = [t.jsxExpressionContainer(t.arrowFunctionExpression([t.identifier(name)], inner))];
    };
  });
  return () => scopes.forEach((write) => write());
}
