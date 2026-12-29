import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import { noFile, siteAddress } from '../addresses.js';
import { viewOf } from '../elements/file.js';
import { animated, Sheet } from '../motion/css.js';
import { DRAWN_AROUND } from '../ios-filters.js';
import type { ElementPlan, LookPaint, NativeContext, Paint } from '../plan.js';

/**
 * What no style of a phone paints, by a component around the element's own (native-runtime/skin-*): a blur behind it, a
 * gradient around a point, words cut out of a gradient, a fade, a shape, a blurred box. The element keeps its style and
 * all else it has; each of them is taken here and written once every other pass is done.
 */

type Kind = Paint['kind'];

/** What an element shows by itself, with no room for a layer under what is in it. */
const NO_LAYER = /^(?:Image|Picture|TextInput|TextField|Checkbox|Radio|Range|Video|Audio|Frame|Html|Meter|Select|FileField|DateField|Hidden|ScrollView|Grid|Canvas\w*|WebGLCanvas)$/;

/** A layer that lies between the background of an element and what is in it. */
const UNDER: ReadonlySet<Kind | undefined> = new Set<Kind | undefined>(['frost', 'sweep', 'layers']);

/** Whether a layer goes behind an element, for what is in it scrolls. */
const isBacked = (plan: ElementPlan | undefined): boolean => plan?.host?.name === 'ScrollView' && plan.host.from === 'react-native' && !movesHere(plan) && !plan.look?.paints.some((paint) => kindOf(paint) === 'filter');

/** What takes the place of an element's box, so that only one of them can. */
const MASKS: readonly (Kind | undefined)[] = ['cut', 'fade', 'mask', 'ring', 'clip', 'wipe'];

/** What is all of the mask of an element. */
const LONE: ReadonlySet<Kind | undefined> = new Set<Kind | undefined>(['cut', 'wipe']);

const taken = new WeakMap<NativeContext, Map<number, LookPaint[]>>();

/** The same of a `::before` or an `::after`, which the look pass makes a box of: what lies under it, or is all of it. */
const ofParts = new WeakMap<NativeContext, { plan: ElementPlan; part: string; paints: LookPaint[] }[]>();

function takeParts(ctx: NativeContext, plan: ElementPlan): void {
  const all = plan.look?.paints ?? [];
  for (const part of new Set(all.map((paint) => paint.part).filter(Boolean))) {
    const paints = all.filter((paint) => paint.part === part && paint.isBox && !paint.takenBy && (UNDER.has(kindOf(paint)) || kindOf(paint) === 'glow'));
    // a glow is all there is of its box
    const kept = paints.some((paint) => kindOf(paint) === 'glow') ? paints.filter((paint) => kindOf(paint) === 'glow') : paints;
    if (!kept.length) continue;
    for (const paint of kept) paint.takenBy = 'skin';
    ofParts.set(ctx, [...(ofParts.get(ctx) ?? []), { plan, part, paints: kept }]);
  }
}

/** Draws them once the parts are there. */
function writeParts(ctx: NativeContext, sheet: Sheet): void {
  for (const { plan, part, paints } of ofParts.get(ctx) ?? []) {
    const node = plan.parts?.get(part);
    if (!node) continue;
    const { openingElement, closingElement } = node;
    const host = valueOf(openingElement.name);
    const { name, props } = skinOf(ctx, paints, false, host, sheet);
    openingElement.attributes.unshift(attribute('of', host), ...props);
    openingElement.name = t.jsxIdentifier(name);
    if (closingElement) closingElement.name = t.jsxIdentifier(name);
  }
}

/** Takes the paints that can be drawn, so that the look pass neither reports them nor writes what stands in for them. */
export function takePaints(ctx: NativeContext): void {
  const mine = new Map<number, LookPaint[]>();
  taken.set(ctx, mine);
  for (const { node, path } of viewOf(ctx).elements) {
    const plan = ctx.elements.get(node.openingElement.start ?? -1);
    if (!plan?.look) continue;
    takeParts(ctx, plan);
    const own = plan.look.paints.filter((paint) => !paint.takenBy && !paint.part && paint.paint);
    // an element of a sentence is no box, and a glow is all there is of its element
    const can = plan.inSentence || isInText(ctx, node) ? [] : own.filter((paint) => paint.paint && canHold(plan, paint.paint.kind));
    const mask = can.find((paint) => MASKS.includes(kindOf(paint)));
    const isFiltered = canFilter(plan, own, !!mask);
    // the edge of a box is drawn by what moves the box
    if (kindOf(mask) === 'ring' && !movesHere(plan)) continue;
    const kept = can.filter((paint) => (kindOf(paint) === 'filter' ? isFiltered : !MASKS.includes(kindOf(paint)) || (LONE.has(kindOf(mask)) ? kindOf(paint) === kindOf(mask) : !LONE.has(kindOf(paint)))));
    if (!kept.length) continue;
    for (const paint of kept) paint.takenBy = 'skin';
    // `url(${cover})`: what is known of the address is known where the element stands
    for (const { paint } of kept) {
      if (paint?.kind !== 'layers' || !t.isTemplateLiteral(paint.image)) continue;
      for (const part of paint.image.expressions) {
        const site = t.isExpression(part) ? siteAddress(part, viewOf(ctx), path.scope) : null;
        if (site) ctx.report('native-image', 'warning', noFile('picture', site.text), node.openingElement);
      }
    }
    const running = kept.find((paint) => kindOf(paint) === 'filter' && !/^[\w-]+\([^`$]*\)$/.test(paint.css));
    if (running) ctx.report('native-filter', 'info', `${running.written}: ${DRAWN_AROUND}.`, node.openingElement);
    const frost = kept.find((paint) => kindOf(paint) === 'frost');
    if (frost) ctx.report('native-frost', 'info', `${frost.written}: iOS blurs what is behind the element. Android covers it in the same tone instead, unless the app gives BlurView a BlurTargetView to blur.`, node.openingElement);
    mine.set(plan.start, kept);
  }
}

const kindOf = (paint: LookPaint | undefined): Kind | undefined => paint?.paint?.kind;

function canHold(plan: ElementPlan, kind: Kind): boolean {
  if (kind === 'glow') return !plan.isText && !NO_LAYER.test(plan.host?.name ?? '');
  // Motion plays the box as a whole, and a control has a box of its own
  if (kind === 'lines') return !plan.motion && /^(?:View|Text)$/.test(plan.host?.name ?? '') && !plan.look?.paints.some((one) => one.paint && one.paint.kind !== 'lines' && !one.part);
  if (UNDER.has(kind)) return isBacked(plan) || !plan.isText && !NO_LAYER.test(plan.host?.name ?? '');
  return true;
}

/** Whether a view of SwiftUI may stand around an element for its `filter`. */
function canFilter({ look, host, motion, isText }: ElementPlan, paints: readonly LookPaint[], isMasked: boolean): boolean {
  if (!movesHere({ look, motion })) return true;
  // a filter that moves with its box is all that stands around it, and what Motion plays is played by the element
  return !isMasked && paints.every((paint) => kindOf(paint) === 'filter' || !paint.paint) && !(motion && standsInside({ host, isText }));
}

/** Whether an element holds no view that all it shows could be in, or takes touches where it stands. */
const standsInside = ({ host, isText }: Pick<ElementPlan, 'host' | 'isText'>): boolean => isText || NO_LAYER.test(host?.name ?? '') || CONTROL.test(host?.name ?? '');

const movesHere = ({ look, motion }: Pick<ElementPlan, 'look' | 'motion'>): boolean => !!motion || !!look && (look.changes.length > 0 || look.animations.length > 0);

const CONTROL = /^(?:Pressable|Button|Anchor)$/;

/** Whether an element stands among the words of a Text, which holds no other view. */
function isInText(ctx: NativeContext, node: t.JSXElement): boolean {
  const around = viewOf(ctx).elements.find((element) => element.node === node)?.path.findParent((path) => path.isJSXElement() || path.isFunction());
  return !!around?.isJSXElement() && (ctx.elements.get(around.node.openingElement.start ?? -1)?.isText ?? false);
}

/** Writes them: `<View style={…}>` becomes `<Skin of={View} under={<Frost blur={8} />} style={…}>`. */
export function writePaints(ctx: NativeContext): void {
  const mine = taken.get(ctx);
  if (!mine?.size && !ofParts.has(ctx)) return;
  const done = new Set<number>();
  const sheet = new Sheet(ctx, 'wipes');
  writeParts(ctx, sheet);
  traverse(ctx.ast, {
    JSXElement({ node }) {
      const { openingElement, closingElement } = node;
      const paints = mine?.get(openingElement.start ?? -1);
      if (!paints || done.has(openingElement.start ?? -1)) return;
      done.add(openingElement.start ?? -1);
      const isText = ctx.elements.get(openingElement.start ?? -1)?.isText ?? false;
      const letters = valueOf(openingElement.name);
      if (paints.some((paint) => kindOf(paint) === 'lines')) return perLine(ctx, node, paints, isText);
      const isFiltered = paints.some((paint) => kindOf(paint) === 'filter');
      const moves = isFiltered ? movingBox(ctx, letters, false) : null;
      const outlines = paints.filter((paint) => kindOf(paint) === 'outline');
      const others = paints.filter((paint) => !/^(?:filter|outline)$/.test(kindOf(paint) ?? ''));
      const plan = ctx.elements.get(openingElement.start ?? -1);
      const fits = fitsOf(paints);
      const isAlone = !others.length && !isFiltered;
      const lined = outlines.length && isText ? outlinedOf(ctx, outlines, letters, isAlone) : null;
      if (outlines.length && !isText) {
        // the words of a box stand in a Text of their own
        const texts = plan?.runs.filter((run) => run.kind === 'text') ?? [];
        for (const { element } of texts) outlineRun(ctx, element, outlines);
        if (!texts.length || texts.length < (plan?.runs.length ?? 0)) ctx.report('native-still', 'warning', `${outlines[0]?.written}: only words that are known to be words get an outline here: give what stands in the element the type string.`, openingElement);
        if (isAlone) return;
      }
      if (lined && isAlone) {
        openingElement.attributes.unshift(...lined.props);
        openingElement.name = t.jsxIdentifier(lined.name);
        if (closingElement) closingElement.name = t.jsxIdentifier(lined.name);
        return;
      }
      const host = lined ? t.identifier(lined.name) : letters;
      const { name, props, apart } = moves
        ? { name: ctx.helper('skin-filter-moves', 'MovingFiltered'), props: [...(moves.box ? [attribute('box', moves.box)] : []), ...(plan && standsInside(plan) ? [t.jsxAttribute(t.jsxIdentifier('inside'))] : []), ...fits] }
        : isFiltered && !others.length
          ? { name: ctx.helper('skin-filter', 'Filtered'), props: fits }
          : skinOf(ctx, others, isText, letters, sheet);
      const tag = t.jsxIdentifier(name);
      const under = isBacked(ctx.elements.get(openingElement.start ?? -1)) ? props.findIndex((prop) => prop.name.name === 'under') : -1;
      if (under >= 0) {
        // the background stays where it is while the content goes
        const backed = ctx.helper('skin-backed', 'Backed');
        const [behind] = props.splice(under, 1);
        const isMasked = paints.some((paint) => MASKS.includes(kindOf(paint)));
        const rest = isMasked ? [attribute('of', t.identifier(backed)), ...props.filter((prop) => prop.name.name !== 'whole')] : [];
        openingElement.attributes.unshift(...rest, attribute('scroll', host), t.jsxAttribute(t.jsxIdentifier('behind'), behind?.value));
        openingElement.name = isMasked ? tag : t.jsxIdentifier(backed);
        if (closingElement) closingElement.name = t.cloneNode(openingElement.name);
        return;
      }
      // the box around words plays what they play, so the words themselves are a Text and no more
      const inBox = apart && !lined && t.isIdentifier(host, { name: 'MotionText' });
      const own = attribute(isFiltered && !moves ? 'filtered' : 'of', inBox ? t.identifier(ctx.use('react-native', 'Text')) : host);
      // a mask or a layer goes around the filter, and the filter around the element
      if (outlines.length && !isText && others.some((paint) => kindOf(paint) === 'cut')) props.push(t.jsxAttribute(t.jsxIdentifier('lined')));
      openingElement.attributes.unshift(...(isFiltered && !moves && others.length ? [attribute('of', t.identifier(ctx.helper('skin-filter', 'Filtered'))), ...fits] : []), own, ...props, ...(lined?.props ?? []));
      openingElement.name = tag;
      if (closingElement) closingElement.name = tag;
    },
  });
  sheet.finish();
}

/** Which sides of a filtered box are as long as what is in it, and which of them may be made longer: `<Filtered fits="both" fills="width">`. */
function fitsOf(paints: readonly LookPaint[]): t.JSXAttribute[] {
  const filters = paints.filter((paint) => kindOf(paint) === 'filter');
  return (['fits', 'fills'] as const).flatMap((name) => {
    const said = (paint: Paint | null): string | undefined => (paint?.kind === 'filter' ? paint[name] : undefined);
    const [only, ...more] = new Set(filters.map(({ paint }) => said(paint)));
    if (!more.length) return only ? [attribute(name, t.stringLiteral(only))] : [];
    // while none of them holds there is no filter, and the box is as large as with one
    const value = whichever([...filters.slice(0, -1), { ...(filters[filters.length - 1] as LookPaint), while: null }], (paint) => (said(paint) ? t.stringLiteral(said(paint) as string) : t.identifier('undefined')));
    return value ? [attribute(name, value)] : [];
  }).concat(filters.some(({ paint }) => paint?.kind === 'filter' && paint.tells) ? [t.jsxAttribute(t.jsxIdentifier('tells'))] : []);
}

/** `<PerLine of={View}>`: a background for each line of the words in it, or of the words it is. */
function perLine(ctx: NativeContext, { openingElement, closingElement }: t.JSXElement, paints: readonly LookPaint[], isText: boolean): void {
  const runs = ctx.elements.get(openingElement.start ?? -1)?.runs ?? [];
  const host = valueOf(openingElement.name);
  if (!isText && (runs.length !== 1 || runs[0]?.kind !== 'text')) return void ctx.report('native-still', 'warning', `${paints[0]?.written}: only words that are known to be words get a background for each line here: give what stands in the element the type string.`, openingElement);
  const moves = movingBox(ctx, host, true);
  // while it changes at times only, one background goes and another comes
  const when = whichever(paints, () => t.booleanLiteral(true));
  openingElement.attributes.unshift(attribute('of', host), ...(isText ? [t.jsxAttribute(t.jsxIdentifier('words'))] : []), ...(moves?.box ? [attribute('box', moves.box)] : []), ...(when && !t.isBooleanLiteral(when) ? [attribute('off', t.unaryExpression('!', when))] : []));
  openingElement.name = t.jsxIdentifier(ctx.helper('skin-lines', 'PerLine'));
  if (closingElement) closingElement.name = t.cloneNode(openingElement.name);
}

function outlineRun(ctx: NativeContext, { openingElement, closingElement }: t.JSXElement, outlines: readonly LookPaint[]): void {
  const { name, props } = outlinedOf(ctx, outlines, valueOf(openingElement.name), true);
  openingElement.attributes.unshift(...props);
  openingElement.name = t.jsxIdentifier(name);
  if (closingElement) closingElement.name = t.jsxIdentifier(name);
}

/** `<Outlined lettered={Text} outline={{ width: 1, color: '#fff' }}>`; `isAlone`: nothing else stands around the words that could play what they play. */
function outlinedOf(ctx: NativeContext, paints: readonly LookPaint[], letters: t.Expression, isAlone: boolean): { name: string; props: t.JSXAttribute[] } {
  const moves = movingBox(ctx, letters, true);
  const words = moves && t.isIdentifier(letters, { name: 'MotionText' }) ? t.identifier(ctx.use('react-native', 'Text')) : letters;
  const entry = (name: string, value: unknown): t.ObjectProperty => t.objectProperty(t.identifier(name), literal(value));
  const outline = whichever(paints, (paint) => (paint.kind === 'outline' ? t.objectExpression([entry('width', paint.width), entry('color', paint.color), ...(paint.under ? [entry('under', true)] : [])]) : t.nullLiteral()));
  return {
    name: ctx.helper('skin-outline', 'Outlined'),
    props: [
      attribute('lettered', words),
      ...(outline ? [attribute('outline', outline)] : []),
      ...(isAlone && moves?.box ? [attribute('box', moves.box)] : []),
      // what a component around the words says of them is worked out by the words, and so by what draws around them
      ...(t.isIdentifier(letters) && letters.name.startsWith('ScopedText') ? [attribute('asks', t.identifier(ctx.helper('text-scope', 'useTextStyle')))] : []),
    ],
  };
}

/** What an element that moves needs around or in its mask: a box that plays the CSS of its style, or all that Motion plays. */
function movingBox(ctx: NativeContext, tagName: t.Expression, apart: boolean): { box: t.Expression | null } | null {
  const name = t.isIdentifier(tagName) ? tagName.name : null;
  if (name === null || /^(?:Moving|Animated)/.test(name)) return { box: t.memberExpression(t.identifier(ctx.use('react-native-reanimated', 'default', { as: 'Animated' })), t.identifier('View')) };
  return /^(?:Motion|Draggable|Gliding|Reorder)/.test(name) ? { box: apart ? t.identifier(ctx.helper('motion-elements', 'MotionView')) : null } : null;
}

interface Skinned {
  name: string;
  props: t.JSXAttribute[];
  /** its words stand in a box that moves */
  apart?: boolean;
}

function skinOf(ctx: NativeContext, paints: readonly LookPaint[], isText: boolean, tagName: t.Expression, sheet: Sheet): Skinned {
  const props: t.JSXAttribute[] = [];
  const add = (name: string, kinds: readonly Kind[], made: (paint: Paint) => t.Expression): void => {
    const value = whichever(paints.filter((one) => kinds.includes(kindOf(one) as Kind)), made);
    if (value) props.push(attribute(name, value));
  };
  const drawn = ({ kind, ...lists }: Extract<Paint, { kind: 'layers' }>): t.Expression => tag(ctx.helper('skin-layers', 'Layers'), lists);
  // a layer among those may lie under the border, or in a box of its own
  if (paints.some((one) => kindOf(one) === 'layers')) props.push(t.jsxAttribute(t.jsxIdentifier('whole')));
  add('under', ['frost', 'sweep', 'layers'], (paint) =>
    paint.kind === 'frost'
      ? tag(ctx.helper('skin-frost', 'Frost'), { blur: paint.blur })
      : paint.kind === 'sweep'
        ? tag(ctx.helper('skin-paint', 'Sweep'), { ...(paint.from ? { from: paint.from } : {}), ...(paint.at.every((x) => x === 0.5) ? {} : { at: paint.at }), colors: paint.colors, positions: paint.positions })
        : paint.kind === 'layers'
          ? drawn(paint)
          : t.nullLiteral(),
  );
  const glow = paints.find((one) => kindOf(one) === 'glow')?.paint;
  if (glow?.kind === 'glow') {
    add('blur', ['glow'], (paint) => literal(paint.kind === 'glow' ? paint.blur : 0));
    if (paints.some(({ paint }) => paint?.kind === 'glow' && paint.gradient)) add('gradient', ['glow'], (paint) => literal(paint.kind === 'glow' ? paint.gradient : null));
    return { name: ctx.helper('skin-paint', 'Glow'), props };
  }
  if (!paints.some((one) => MASKS.includes(kindOf(one)))) return { name: ctx.helper('skin-box', 'Skin'), props };
  const cuts = paints.flatMap(({ paint }) => (paint?.kind === 'cut' ? [paint] : []));
  if (cuts.some((one) => one.gradient !== null)) add('cut', ['cut'], (paint) => literal(paint.kind === 'cut' ? paint.gradient : null));
  if (cuts.some((one) => one.gradient === null)) add('cutOf', ['cut'], (paint) => (paint.kind === 'cut' && paint.gradient === null ? drawn(paint.layers) : t.nullLiteral()));
  const layered = (paint: Paint): t.Expression => {
    const { kind, sketched, ...lists } = { sketched: undefined, ...paint };
    return tag(ctx.helper('look-mask-layers', 'MaskCover'), { ...lists, ...(sketched ? { draws: t.identifier(ctx.helper('skin-layers', 'Layers')) } : {}) });
  };
  const covers = (paint: Paint): t.Expression => {
    if (paint.kind === 'ring') return t.stringLiteral('ring');
    return paint.kind === 'mask' ? layered(paint) : literal(paint.kind === 'fade' ? paint.gradient : null);
  };
  const [clips, fades] = [paints.filter((one) => kindOf(one) === 'clip'), paints.filter((one) => /^(?:fade|mask|ring)$/.test(kindOf(one) ?? ''))];
  if (clips.length && fades.some((one) => kindOf(one) !== 'ring')) {
    // a shape, and a mask that shows only in it
    const shape = whichever(clips, (paint) => literal(paint.kind === 'clip' ? paint.shape : null)) ?? t.nullLiteral();
    const cover = whichever(fades.filter((one) => kindOf(one) !== 'ring'), (paint) => (paint.kind === 'fade' ? tag(ctx.helper('look-mask-layers', 'MaskCover'), { image: paint.gradient }) : layered(paint)));
    const name = t.jsxIdentifier(ctx.helper('skin-shape', 'Shape'));
    props.push(attribute('mask', t.jsxElement(t.jsxOpeningElement(name, [attribute('clip', shape)]), t.jsxClosingElement(name), [t.isJSXElement(cover) ? cover : t.jsxExpressionContainer(orNothing(cover ?? t.nullLiteral()))])));
  } else {
    add('mask', ['clip'], (paint) => tag(ctx.helper('skin-shape', 'Shape'), { clip: paint.kind === 'clip' ? paint.shape : null }));
    add('mask', ['fade', 'mask', 'ring'], covers);
  }
  const wipes = paints.flatMap(({ paint }) => (paint?.kind === 'wipe' ? [paint.run] : []));
  if (wipes.length) {
    const styles = animated(ctx, sheet, wipes, 'box');
    props.push(attribute('mask', tag(ctx.helper('skin-wipe', 'Wipe'), { style: styles.length === 1 ? styles[0] : t.arrayExpression(styles) })));
  }
  const isCut = paints.some((one) => kindOf(one) === 'cut');
  if (isText && isCut) props.push(t.jsxAttribute(t.jsxIdentifier('words')));
  const apart = isCut || isText;
  const moves = movingBox(ctx, tagName, apart);
  if (!moves) return { name: ctx.helper('skin-mask', 'Masked'), props };
  if (moves.box) props.push(attribute('box', moves.box));
  return { name: ctx.helper('skin-moves', apart ? 'MovingWords' : 'MovingMasked'), props, apart };
}

/** The one that holds, as code: `open ? 'linear-gradient(…)' : null`. */
function whichever(paints: readonly LookPaint[], made: (paint: Paint) => t.Expression): t.Expression | null {
  return paints.reduceRight<t.Expression | null>((otherwise, { paint, while: when }) => {
    if (!paint) return otherwise;
    if (!when) return made(paint);
    const test = when();
    // `side === 'left' ? a : side !== 'left' ? b : null` asks one thing twice, and TypeScript finds fault with that
    const rest = t.isConditionalExpression(otherwise) && areOpposite(test, otherwise.test) ? otherwise.consequent : otherwise;
    return t.conditionalExpression(test, made(paint), rest ?? t.nullLiteral());
  }, null);
}

const OPPOSITE: Readonly<Record<string, string>> = { '===': '!==', '!==': '===', '==': '!=', '!=': '==' };
/** Whether one of two tests holds just when the other does not: `open` and `!open`, `a === b` and `a !== b`. */
function areOpposite(a: t.Expression, b: t.Expression): boolean {
  if (t.isUnaryExpression(a, { operator: '!' }) && t.isNodesEquivalent(a.argument, b)) return true;
  if (t.isUnaryExpression(b, { operator: '!' }) && t.isNodesEquivalent(b.argument, a)) return true;
  return t.isBinaryExpression(a) && t.isBinaryExpression(b) && OPPOSITE[a.operator] === b.operator && t.isNodesEquivalent(a.left, b.left) && t.isNodesEquivalent(a.right, b.right);
}

/** `a ? <b/> : null` as what `children` of one element may be. */
const orNothing = (value: t.Expression): t.Expression => (t.isConditionalExpression(value) ? t.conditionalExpression(value.test, value.consequent, orNothing(value.alternate)) : t.isNullLiteral(value) ? t.identifier('undefined') : value);

const literal = (value: unknown): t.Expression => (t.isExpression(value as t.Node) ? t.cloneNode(value as t.Expression) : (t.valueToNode(value) as t.Expression));

const attribute = (name: string, value: t.Expression): t.JSXAttribute => t.jsxAttribute(t.jsxIdentifier(name), t.isStringLiteral(value) && !/["\\\n]/.test(value.value) ? value : t.jsxExpressionContainer(value));

const tag = (name: string, props: Readonly<Record<string, unknown>>): t.JSXElement =>
  t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier(name), Object.entries(props).map(([prop, value]) => attribute(prop, literal(value))), true), null, [], true);

/** The name of an element as a value: `Animated.View`. */
function valueOf(name: t.JSXOpeningElement['name']): t.Expression {
  if (t.isJSXMemberExpression(name)) return t.memberExpression(valueOf(name.object), t.identifier(name.property.name));
  return t.identifier(t.isJSXIdentifier(name) ? name.name : name.name.name);
}
