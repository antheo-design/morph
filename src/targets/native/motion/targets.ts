import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { STYLE_RULES } from '../../../native-check/style-table.js';
import { attributeName, attributeOf, bare, valueOfAttribute, viewOf, type FileView, type SourceElement } from '../elements/file.js';
import { SVG_TAGS } from '../elements/svg.js';
import { printColour } from '../look/css/colour.js';
import { only, quantity, sum as length } from '../look/css/quantity.js';
import { parseValue, printValue, substitute } from '../look/css/value.js';
import { lookOf } from '../look/engine.js';
import type { LookElement } from '../look/read/tree.js';
import { World } from '../look/world.js';
import type { NativeContext, NativeConversion } from '../plan.js';
import { notOnIos, UNKNOWN_ON_IOS } from '../ios-filters.js';
import { filterBoxOf, standsInWords } from '../look/moves.js';
import type { ElementPlan, Paint } from '../plan.js';
import { isMade } from './elements.js';
import { isMotionValue } from './values.js';

const TARGETS = /^(?:initial|animate|exit|variants|while(?:Tap|Focus|InView|Drag))$/;
const COLOURS = /color$|^(?:fill|stroke|background)$/i;

/** Motion's own names, and those of the web that motion-target of the output reads as something a phone has. */
const KNOWN = /^(?:x|y|z|translate[XYZ]|scale[XYZ]?|rotate[XYZ]?|skew[XY]?|origin[XYZ]|perspective|transformPerspective|path(?:Length|Offset|Spacing)|background|visibility|border(?:Top|Right|Bottom|Left)?)$/;
const PLACES = /^(?:x|y|translate[XY])$/;

/** Properties of a target that a phone has nothing for, and what is there instead. */
const LOST: readonly { names: RegExp; severity: 'info' | 'warning'; why: string }[] = [
  { names: /^(?:cursor|willChange|touchAction|WebkitTapHighlightColor)$/, severity: 'info', why: 'it says nothing on a phone' },
  { names: /^(?:clipPath|WebkitClipPath)$/, severity: 'warning', why: 'a phone cuts a box only along its corners, so all of the element shows from the start: move a box with overflow-hidden around it instead' },
  { names: /^(?:Webkit)?[mM]ask/, severity: 'warning', why: 'a style of a phone has no mask, so all of the element shows from the start' },
  { names: /^(?:WebkitB|b)ackdropFilter$/, severity: 'warning', why: 'what is behind the element is not blurred: put a BlurView of expo-blur behind it, and move its opacity' },
  { names: /^--/, severity: 'warning', why: 'a phone has no custom properties, so what uses this one does not move: put the value it stands for into the target of the element that shows it' },
];

/** Texts in targets and what a phone reads for them, for every file: a target can stand in another one than its element. */
interface Found {
  texts: Map<t.StringLiteral, string>;
  /** what was said of a place already, for several elements can share a target */
  said: Set<t.Node>;
}
const found = new WeakMap<NativeConversion, Found>();

function foundIn({ conversion }: NativeContext): Found {
  let all = found.get(conversion);
  if (!all) found.set(conversion, (all = { texts: new Map(), said: new Set() }));
  return all;
}

/** An entry of a target: `color: on ? 'red' : 'var(--fg)'`, with every value it can have as far as the source tells. */
interface Entry {
  property: string;
  node: t.ObjectProperty;
  values: t.Node[];
  /** the file it is written in */
  ctx: NativeContext;
}

/**
 * Values in targets that only a style sheet knows are worked out here, where the project's is at hand: `var(--accent)`,
 * and colours a phone cannot mix, such as `oklch(…)` or `tomato`. What a phone reads by other names or in other units is
 * put right when it runs (motion-target), for a target can be made then; what it has nothing for is said.
 */
export function readTargets(ctx: NativeContext): void {
  const view = viewOf(ctx);
  const look = lookOf(ctx.conversion);
  const file = look.file(ctx);
  const { texts, said } = foundIn(ctx);
  for (const { node, name, tag, scope } of view.elements) {
    if (tag === name) continue;
    if (tag === null) {
      // `motion.create(Card)` moves a component, and what a style sheet says for that is not at hand
      if (isMade(view, { name, tag, scope })) for (const a of node.openingElement.attributes) if (t.isJSXAttribute(a) && TARGETS.test(attributeName(a))) readCalled(ctx, valueOfAttribute(a), scope, `<${name}>`, attributeName(a) === 'variants');
      continue;
    }
    const element = file.of(node);
    if (!element) continue;
    const lost = new Losses(said, `<${name}>`, SVG_TAGS.has(tag));
    const targets = node.openingElement.attributes.flatMap((a) => (t.isJSXAttribute(a) && TARGETS.test(attributeName(a)) ? [entriesOf(view, valueOfAttribute(a), scope, attributeName(a) === 'variants', new Set())] : []));
    const isSoft = soften(ctx, element, targets.flat());
    for (const entries of targets) {
      for (const entry of entries) {
        if (isSoft && entry.property === 'filter') lost.sayLeft(entry);
        else lost.say(entry);
        for (const text of entry.values) if (t.isStringLiteral(text)) settle(ctx, entry, text, name, (isDark) => settled(look, element, entry.property, text.value, isDark), texts);
      }
    }
  }
}

/**
 * The same for a target that is handed to a function: `animate(ref.current, { … })`, `controls.start({ … })`. Which element
 * it moves is only known when it runs, so what a style sheet says for that element cannot be put in here.
 */
export function readCalled(ctx: NativeContext, target: t.Node, scope: Scope, caller: string, isVariants = false): void {
  const { said } = foundIn(ctx);
  const lost = new Losses(said, caller, false);
  for (const entry of entriesOf(viewOf(ctx), target, scope, isVariants, new Set())) {
    const unknown = entry.values.find((value) => t.isStringLiteral(value) && ONLY_CSS.test(value.value));
    if (t.isStringLiteral(unknown) && !said.has(entry.node)) {
      said.add(entry.node);
      entry.ctx.report('native-motion', 'warning', `${unknown.value} in a target of ${caller} is left out: a phone does not read it, and which element it is for is only known when it runs. Give the value itself.`, entry.node);
    }
    lost.say(entry);
  }
}
/** What may move on the box around a filter: where an element is, how large, and how much of it is seen. */
export const OF_BOX = /^(?:x|y|z|opacity|visibility|filter|zIndex|top|right|bottom|left|width|height|(?:min|max)(?:Width|Height)|margin\w*|(?:translate|scale|rotate|skew|origin)[XYZ]?|transform(?:Perspective|Origin)?|perspective)$/;
/** What is drawn in the place of the box of an element. */
const MASKED = /^(?:background-clip|mask-image|clip-path)$/;

const softened = new WeakMap<NativeContext, Map<t.Node, Extract<Paint, { kind: 'filter' }>>>();
/** How the view of SwiftUI stands around an element whose `filter` Motion moves; null for one that has none. */
export const softnessOf = (ctx: NativeContext, node: t.Node): Extract<Paint, { kind: 'filter' }> | null => softened.get(ctx)?.get(node) ?? null;

/** `style={{ filter: useTransform(…) }}` */
function hasMovingFilter({ node, scope }: SourceElement): boolean {
  const style = attributeOf(node, 'style');
  let moves = false;
  if (style) t.traverseFast(valueOfAttribute(style), (n) => void (moves ||= t.isObjectProperty(n) && keyOf(n) === 'filter' && t.isExpression(n.value) && isMotionValue(n.value, scope)));
  return moves;
}

/** Whether a view of SwiftUI draws the `filter` of an element inside the box that Motion moves; then its paint is taken. */
function soften(ctx: NativeContext, element: LookElement, targets: readonly Entry[]): boolean {
  const plan: ElementPlan | undefined = ctx.elements.get(element.start);
  const paints = plan?.look?.paints.filter((paint) => paint.property === 'filter' && paint.paint?.kind === 'filter') ?? [];
  const { source } = element;
  if (!plan || !source || !(paints.length || targets.some(isFiltering) || hasMovingFilter(source))) return false;
  if (plan.host === null || (plan.host.from === 'react-native-svg' && plan.host.name !== 'Svg') || standsInWords(element, plan)) return false;
  if (plan.look?.paints.some(({ property }) => MASKED.test(property))) return false;
  if (targets.some(({ property }) => !OF_BOX.test(property))) return false;
  const box = filterBoxOf(lookOf(ctx.conversion), element, () => undefined);
  if (!box) return false;
  // a side that Motion moves is as long as that says, but for one that goes to the size of what is in it
  const goesAuto = (side: string): boolean => targets.some(({ property, values }) => property === side && values.some((value) => t.isStringLiteral(value, { value: 'auto' })));
  const sides = new Set(targets.flatMap(({ property }) => (goesAuto(property) ? [] : [property])));
  const left = (given: typeof box.fits): typeof box.fits => (given === 'both' ? (sides.has('width') ? (sides.has('height') ? undefined : 'height') : sides.has('height') ? 'width' : 'both') : given && sides.has(given) ? undefined : given);
  const [fits, fills] = [left(box.fits), left(box.fills)];
  let all = softened.get(ctx);
  if (!all) softened.set(ctx, (all = new Map()));
  all.set(source.node, { kind: 'filter', ...(fits ? { fits } : {}), ...(fills ? { fills } : {}) });
  for (const paint of paints) paint.takenBy = 'motion';
  return true;
}

const textsOf = ({ values }: Entry): string[] => values.flatMap((value) => (t.isStringLiteral(value) ? [value.value] : t.isTemplateLiteral(value) ? [value.quasis.map(({ value: { raw } }) => raw).join('…')] : []));
const CLEAR = /^\s*(?:none|blur\(0(?:px)?\))?\s*$/;
/** Whether a target gives an element a filter that iOS does not draw by itself, or one that nothing here can read. */
const isFiltering = (entry: Entry): boolean => {
  if (entry.property !== 'filter') return false;
  const texts = textsOf(entry);
  return texts.length < entry.values.filter((value) => !t.isNullLiteral(value)).length || texts.some((text) => !CLEAR.test(text.replace(/\b(?:brightness|opacity)\([^)]*\)/g, '')));
};

/** Texts that only a style sheet, or a browser, can read. */
const ONLY_CSS = /\b(?:var|oklch|oklab|lch|lab|color|color-mix)\(/;

/** What is said of the targets of one element: the way there and the way back are one loss. */
class Losses {
  private readonly properties = new Set<string>();

  constructor(private readonly said: Set<t.Node>, private readonly of: string, private readonly isShape: boolean) {}

  say(entry: Entry): void {
    if (this.said.has(entry.node)) return;
    this.said.add(entry.node);
    const lost = lossOf(entry, this.isShape);
    if (lost) this.report(entry, lost.severity, `${entry.property} in a target of ${this.of} is left out: ${lost.why}.`);
    else if (isFiltering(entry)) {
      const [name] = textsOf(entry).flatMap((text) => [...text.matchAll(/([\w-]+)\(/g)].flatMap(([, one = '']) => (/^(?:brightness|opacity)$/.test(one) ? [] : [one])));
      this.report(entry, 'warning', name ? `${name}() in a target of ${this.of} shows on Android only: ${notOnIos(name)}. Move the opacity with it, so that the element comes and goes there too.` : `filter in a target of ${this.of}: ${UNKNOWN_ON_IOS}.`);
    }
  }

  /** What not even a view of SwiftUI around the element draws. */
  sayLeft(entry: Entry): void {
    if (this.said.has(entry.node)) return;
    const [name] = /\bsepia(?=\()/.exec(textsOf(entry).join(' ')) ?? [];
    if (name) this.report(entry, 'warning', `${name}() in a target of ${this.of} shows on Android only: ${notOnIos(name)}.`);
  }

  private report({ property, ctx, node }: Entry, severity: 'info' | 'warning', message: string): void {
    if (!this.properties.has(property)) ctx.report('native-motion', severity, message, node);
    this.properties.add(property);
  }
}

function settle(ctx: NativeContext, entry: Entry, text: t.StringLiteral, name: string, read: (isDark: boolean) => string | null, texts: Found['texts']): void {
  if (!COLOURS.test(entry.property) && !text.value.includes('var(')) return;
  const [light, dark] = [read(false), read(true)];
  const known = texts.get(text);
  if (light === null) {
    if (known === undefined) entry.ctx.report('native-motion', 'warning', `${text.value} in a target of <${name}> is not known here, so ${entry.property} is left out: no style sheet of the project says what it is for this element.`, text);
    return;
  }
  // a target that two elements share, each with its own value of a variable: one text cannot be both
  if (known !== undefined) {
    if (known !== light) ctx.report('native-motion', 'warning', `${text.value} in a target of <${name}> is ${known} here, as for another element with this target, and not ${light}: give this one its own.`, text);
    return;
  }
  if (light === text.value) return;
  texts.set(text, light);
  if (light !== dark) entry.ctx.report('native-motion', 'warning', `${text.value} in a target of <${name}> is ${light} here, its value in the light theme: in the dark one it is ${dark ?? 'another'}. Give each theme its own target with useColorScheme.`, text);
}

/** Why an entry does nothing on a phone, or null. Of one that is a condition, any value that is lost counts. */
function lossOf({ property, values }: Entry, isShape: boolean): { severity: 'info' | 'warning'; why: string } | null {
  const lost = LOST.find(({ names }) => names.test(property));
  if (lost) return lost;
  // a shape is drawn by attributes, which are many more
  if (!KNOWN.test(property) && !isShape && !(property in STYLE_RULES)) return { severity: 'warning', why: 'a phone has no such style' };
  if (/^background(?:Image|Position|Size|Repeat)/.test(property)) return { severity: 'warning', why: 'a picture or a gradient behind an element does not move: put a second element over this one, and move its opacity' };
  const texts = values.flatMap((value) => (t.isStringLiteral(value) ? [value.value] : t.isTemplateLiteral(value) ? [value.quasis.map(({ value: { raw } }) => raw).join('0')] : []));
  if (property === 'background' && texts.some((text) => /gradient\(|url\(/.test(text))) return { severity: 'warning', why: 'a picture or a gradient behind an element does not move: put a second element over this one, and move its opacity' };
  const sum = STYLE_RULES[property] === 'length' || PLACES.test(property) ? texts.find((text) => /\b(?:calc|min|max|clamp)\(/.test(text) && !text.includes('var(') && !canAdd(text, property)) : undefined;
  return sum ? { severity: 'warning', why: `a phone cannot work out ${sum} while it runs: give a number, or a share alone` } : null;
}

/** Whether a sum of CSS comes to something a phone reads: points, a share, or for a place the two after each other. */
function canAdd(text: string, property: string): boolean {
  const [part] = parseValue(text);
  const q = quantity(part, { em: length('px', 16), rem: 16 });
  return q?.kind === 'sum' && (PLACES.test(property) || only(q, '%') !== null || !q.of['%']);
}

function settled(look: ReturnType<typeof lookOf>, element: LookElement, property: string, text: string, isDark: boolean): string | null {
  // a colour a phone reads stays as it is written
  if (/^(?:#|rgba?\()/.test(text) && !text.includes('var(')) return text;
  const world = World.open.settledBy((question) => (question.kind === 'dark' ? isDark : undefined));
  const parts = text.includes('var(') ? substitute(parseValue(text), (name) => look.cascade.variable(element, name, world)) : parseValue(text);
  if (!parts) return null;
  const colour = COLOURS.test(property) ? look.read(element, world).colourOf(parts) : null;
  if (colour) return colour.a === 0 ? 'rgba(0, 0, 0, 0)' : printColour(colour);
  return text.includes('var(') ? printValue(parts) : text;
}

/** The entries of a target, or of every variant, through conditions, functions and constants, also those of other files. */
function entriesOf(view: FileView, value: t.Node, scope: Scope, isVariants: boolean, seen: Set<t.Node>): Entry[] {
  const node = t.isExpression(value) ? bare(value) : value;
  if (seen.has(node)) return [];
  seen.add(node);
  const inside = (next: t.Node | null | undefined, variants = isVariants): Entry[] => (next ? entriesOf(view, next, scope, variants, seen) : []);
  if (t.isConditionalExpression(node)) return [...inside(node.consequent), ...inside(node.alternate)];
  if (t.isLogicalExpression(node)) return [...inside(node.left), ...inside(node.right)];
  if (t.isArrowFunctionExpression(node) && t.isExpression(node.body)) return inside(node.body);
  if (t.isFunction(node)) return returnsOf(node).flatMap((returned) => inside(returned));
  if (t.isIdentifier(node) || t.isMemberExpression(node)) {
    const held = heldBy(view, node, scope);
    return held ? entriesOf(held.view, held.node, held.scope, isVariants, seen) : [];
  }
  if (!t.isObjectExpression(node)) return [];
  return node.properties.flatMap((p): Entry[] => {
    if (t.isSpreadElement(p)) return inside(p.argument);
    if (t.isObjectMethod(p)) return isVariants ? returnsOf(p).flatMap((returned) => inside(returned, false)) : [];
    const key = keyOf(p);
    if (key === null) return isVariants ? inside(p.value, false) : [];
    if (isVariants) return inside(p.value, false);
    if (key === 'transition') return [];
    if (key === 'transitionEnd') return inside(p.value);
    return [{ property: key, node: p, values: valuesOf(view, p.value, scope), ctx: view.ctx }];
  });
}

const keyOf = (p: t.ObjectProperty): string | null => (t.isStringLiteral(p.key) ? p.key.value : t.isIdentifier(p.key) && !p.computed ? p.key.name : null);

/** What a function gives back, as far as it says so in its own body. */
function returnsOf(fn: t.Function): t.Expression[] {
  const out: t.Expression[] = [];
  const look = (node: t.Node): void => {
    if (t.isReturnStatement(node)) return void (node.argument && out.push(node.argument));
    if (t.isFunction(node) || t.isExpression(node)) return;
    for (const key of t.VISITOR_KEYS[node.type] ?? []) for (const child of [(node as unknown as Record<string, t.Node | t.Node[] | null>)[key]].flat()) if (child) look(child);
  };
  look(fn.body);
  return out;
}

/** What a name stands for, or `variants.open` of one: a constant of this file, or of the one it is imported from. */
function heldBy(view: FileView, node: t.Identifier | t.MemberExpression, scope: Scope): { view: FileView; node: t.Node; scope: Scope } | null {
  if (t.isIdentifier(node)) {
    const own = view.valueOf(node.name, scope);
    if (own) return { view, node: own, scope };
    const other = view.imported(node.name, scope);
    const value = other?.view.topLevel(other.exported);
    return other && value ? { view: other.view, node: value, scope: other.view.program.scope } : null;
  }
  const { object, property } = node;
  const held = t.isIdentifier(object) || t.isMemberExpression(object) ? heldBy(view, object, scope) : null;
  const table = held && t.isExpression(held.node) ? bare(held.node) : null;
  const name = !node.computed && t.isIdentifier(property) ? property.name : t.isStringLiteral(property) ? property.value : null;
  const entry = t.isObjectExpression(table) ? table.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && keyOf(p) === name) : undefined;
  return held && entry ? { ...held, node: entry.value } : null;
}

/** The values an entry can have: keyframes, both sides of a condition, a constant. */
function valuesOf(view: FileView, value: t.Node, scope: Scope): t.Node[] {
  const node = t.isExpression(value) ? bare(value) : value;
  if (t.isArrayExpression(node)) return node.elements.flatMap((e) => (e ? valuesOf(view, e, scope) : []));
  if (t.isConditionalExpression(node)) return [...valuesOf(view, node.consequent, scope), ...valuesOf(view, node.alternate, scope)];
  if (t.isLogicalExpression(node)) return [...valuesOf(view, node.left, scope), ...valuesOf(view, node.right, scope)];
  if (t.isIdentifier(node) || t.isMemberExpression(node)) {
    const held = heldBy(view, node, scope);
    // a constant that is a text; what is worked out stays what it is
    const text = held && t.isExpression(held.node) ? bare(held.node) : null;
    return [t.isStringLiteral(text) ? text : node];
  }
  return [node];
}

/** Writes what was found into the targets of all files, which are still the ones that were read. */
export function writeTargets(ctx: NativeContext): void {
  const { texts } = foundIn(ctx);
  for (const [node, text] of texts) {
    node.value = text;
    node.extra = undefined;
  }
  texts.clear();
}
