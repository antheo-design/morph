import * as t from '@babel/types';
import { hasPartStates } from '../cascade/match.js';
import type { NativeContext, NativeConversion } from '../../plan.js';
import type { LookElement, LookFile } from '../read/tree.js';
import type { Look } from '../engine.js';
import { vary, World, type Settle } from '../world.js';
import type { Asking } from './asking.js';
import type { StyleBook } from './sheet.js';
import { whenever } from './when.js';

/**
 * `group-data-[size=sm]/item:p-2` in one component asks an element of another that has the class `group/item`. On the web
 * the style sheet sees both; here the one tells the other when the app runs (native-runtime/look-group).
 */

interface Told {
  element: LookElement;
  name: string;
  /** its attributes as code, before any pass has changed them */
  says: t.ObjectExpression;
  /** the name of what a part of a library is in */
  part?: string | null;
  /** said of the place an element stands in, and not of what it holds */
  isAround?: boolean;
}

/** An element that is what others look for inside them, and when. */
interface Held {
  element: LookElement;
  name: string;
  fits: t.Expression;
}

const held = new WeakMap<NativeContext, readonly Held[]>();
const sought = new WeakMap<NativeConversion, Set<string>>();
const soughtIn = (conversion: NativeConversion): Set<string> => {
  let names = sought.get(conversion);
  if (!names) sought.set(conversion, (names = new Set()));
  return names;
};

/** Remembers that an element looks for something inside it. */
export const seekHeld = (conversion: NativeConversion, name: string): void => void soughtIn(conversion).add(name);

const told = new WeakMap<NativeContext, Told[]>();
const asked = new WeakMap<NativeConversion, Set<string>>();

/** Remembers that a component asks a group around it. */
export function askGroup(conversion: NativeConversion, name: string): void {
  const names = asked.get(conversion);
  if (names) names.add(name);
  else asked.set(conversion, new Set([name]));
}

/** Reads what each group of a file says of itself, while its attributes are still as they were written. */
export function readGroups(ctx: NativeContext, file: LookFile): void {
  const found: Told[] = [];
  for (const element of file.elements) {
    if (!element.source) continue;
    const names = [...element.classes.keys()].filter((name) => /^group(?:\/|$)/.test(name));
    if (!names.length) continue;
    const says = t.objectExpression(
      element.source.node.openingElement.attributes.flatMap((a): (t.ObjectProperty | t.SpreadElement)[] => {
        if (t.isJSXSpreadAttribute(a)) return [t.spreadElement(t.cloneNode(a.argument))];
        if (!t.isJSXIdentifier(a.name) || !/^(?:data|aria)-/.test(a.name.name)) return [];
        // `data-active` alone is the text "true"
        const value = !a.value ? t.booleanLiteral(true) : t.isJSXExpressionContainer(a.value) ? a.value.expression : a.value;
        return t.isExpression(value) ? [t.objectProperty(t.stringLiteral(a.name.name), t.cloneNode(value))] : [];
      }),
    );
    if (says.properties.length || hasPartStates(element)) for (const name of names) found.push({ element, name, says });
  }
  told.set(ctx, found);
}

/** Keeps the groups another component asks, once all files are written, and has the state of those that are parts of a library held. */
export function keepAsked(ctx: NativeContext, asking: Asking): void {
  const names = asked.get(ctx.conversion);
  const kept = (told.get(ctx) ?? []).filter(({ name }) => names?.has(name));
  for (const one of kept) if (hasPartStates(one.element)) one.part = asking.whole(one.element);
  told.set(ctx, kept);
}

/** What the elements of a file are for those in other components that ask for a part of a selector (see marks.ts), as code. */
export function keepMarks(ctx: NativeContext, look: Look, asking: Asking, book: StyleBook, settle: (element: LookElement) => Settle): void {
  const kept = told.get(ctx) ?? [];
  for (const name of asked.get(ctx.conversion) ?? []) {
    for (const [element, fits] of look.marks.wornBy(name)) {
      if (element.file?.ctx !== ctx) continue;
      const when = whenever(book, asking.site(element, 'inside'), vary((world) => world.holds(fits), (a, b) => a === b, World.open.settledBy(settle(element))), (does) => does);
      if (t.isBooleanLiteral(when, { value: false })) continue;
      kept.push({ element, name, says: t.objectExpression([t.objectProperty(t.identifier('fits'), when ?? t.booleanLiteral(true))]) });
    }
    for (const { element, fits, isAround } of look.useSites.answersTo(name)) {
      if (element.file?.ctx !== ctx) continue;
      const when = whenever(book, asking.site(element, 'inside'), vary((world) => world.holds(fits), (a, b) => a === b, World.open.settledBy(settle(element))), (does) => does);
      kept.push({ element, name, isAround, says: t.objectExpression([t.objectProperty(t.identifier('fits'), when ?? t.booleanLiteral(true))]) });
    }
  }
  told.set(ctx, kept);
}

/** What the elements of a file are for those that look for such a thing inside them, wherever that is (`:has()`), as code. */
export function keepHeld(ctx: NativeContext, look: Look, asking: Asking, book: StyleBook, settle: (element: LookElement) => Settle): void {
  const kept: Held[] = [];
  for (const name of soughtIn(ctx.conversion)) {
    for (const [element, fits] of look.marks.heldBy(name)) {
      if (element.file?.ctx !== ctx) continue;
      const when = whenever(book, asking.site(element, 'inside'), vary((world) => world.holds(fits), (a, b) => a === b, World.open.settledBy(settle(element))), (does) => does);
      if (!t.isBooleanLiteral(when, { value: false })) kept.push({ element, name, fits: when ?? t.booleanLiteral(true) });
    }
  }
  held.set(ctx, kept);
}

/** Puts what asks, and what answers, around the elements of a file. */
export function writeHeld(ctx: NativeContext, asking: Asking): void {
  const text = (name: string, value: string): t.JSXAttribute => t.jsxAttribute(t.jsxIdentifier(name), t.jsxExpressionContainer(t.stringLiteral(value)));
  const code = (name: string, value: t.Expression): t.JSXAttribute => t.jsxAttribute(t.jsxIdentifier(name), t.jsxExpressionContainer(value));
  for (const { element, name, setter } of asking.holders) if (element.source) standIn(element.source.node, ctx.helper('look-holds', 'HoldScope'), [text('name', name), code('set', t.identifier(setter))]);
  for (const { element, name, fits } of held.get(ctx) ?? []) if (element.source) standIn(element.source.node, ctx.helper('look-holds', 'Holdable'), [text('name', name), code('fits', fits)]);
}

/** What the uses of a component in a file say of what stands in them, as attributes that go on with the props (see insides.ts). */
export function keepInsides(ctx: NativeContext, look: Look, asking: Asking, book: StyleBook, settle: (element: LookElement) => Settle): void {
  for (const { use, name, fit } of look.insides.said((one) => one.file?.ctx === ctx)) {
    const when = whenever(book, asking.site(use, 'inside'), vary((world) => world.holds(fit), (a, b) => a === b, World.open.settledBy(settle(use))), (does) => does);
    if (!use.source || t.isBooleanLiteral(when, { value: false })) continue;
    use.source.node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(name), when ? t.jsxExpressionContainer(t.logicalExpression('||', when, t.identifier('undefined'))) : null));
  }
}

/**
 * Puts a GroupScope in, or around, each of them. Nothing is written to an element after this: a scope around it takes its
 * place in the tree.
 */
export function writeGroups(ctx: NativeContext): void {
  for (const { element, name, says, part, isAround } of told.get(ctx) ?? []) {
    if (!element.source) continue;
    const { node } = element.source;
    const attributes = [
      t.jsxAttribute(t.jsxIdentifier('name'), name.includes('"') ? t.jsxExpressionContainer(t.stringLiteral(name)) : t.stringLiteral(name)),
      t.jsxAttribute(t.jsxIdentifier('says'), t.jsxExpressionContainer(says)),
      ...(part ? [t.jsxAttribute(t.jsxIdentifier('part'), t.jsxExpressionContainer(t.identifier(part)))] : []),
    ];
    const scope = (): t.JSXIdentifier => t.jsxIdentifier(ctx.helper('look-group', 'GroupScope'));
    const plan = ctx.elements.get(element.start);
    // a Grid counts its children, a Text holds bare words, a button or a part of a library looks for them to put them in a
    // Text, and children among the props cannot be seen
    const looksForWords = hasPartStates(element) || !!plan?.host?.from.startsWith('helper:');
    const isOutside = isAround || plan?.isText || plan?.host?.name === 'Grid' || (looksForWords && !node.children.every((c) => t.isJSXElement(c) || (t.isJSXText(c) && !c.value.trim()))) || !node.children.some((c) => !t.isJSXText(c) || c.value.trim());
    if (!isOutside) {
      node.children = [t.jsxElement(t.jsxOpeningElement(scope(), attributes), t.jsxClosingElement(scope()), node.children)];
      continue;
    }
    standIn(node, scope().name, attributes);
  }
}

/** Puts a component around an element, which moves into a node of its own: whoever holds this one holds the outermost. */
function standIn(node: t.JSXElement, name: string, attributes: readonly t.JSXAttribute[]): void {
  const inner = t.jsxElement(node.openingElement, node.closingElement, node.children);
  const key = inner.openingElement.attributes.find((a) => t.isJSXAttribute(a) && a.name.name === 'key');
  if (key) inner.openingElement.attributes = inner.openingElement.attributes.filter((a) => a !== key);
  node.openingElement = t.jsxOpeningElement(t.jsxIdentifier(name), [...(key ? [key] : []), ...attributes]);
  node.closingElement = t.jsxClosingElement(t.jsxIdentifier(name));
  node.children = [inner];
}
