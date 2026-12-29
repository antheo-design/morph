import * as t from '@babel/types';
import type { ElementPlan, LookAnimation, LookChange, LookTiming, NativeContext, TimingChoice } from '../../plan.js';
import { attributeOf, textOfAttribute, valueOfAttribute } from '../../elements/file.js';
import { milliseconds } from '../../motion/css.js';
import { textOfEase, timesOf } from './run-code.js';
import { renameElement } from '../../tree.js';
import type { Look, StyleTree } from '../engine.js';
import type { Moves, Moving } from '../moves.js';
import { shapeTransform, transformOrigin } from '../native/paint.js';
import { isCode, same } from '../native/values.js';
import type { LookElement } from '../read/tree.js';
import { leavesOf, vary, World, type Settle } from '../world.js';
import type { Asking } from './asking.js';
import type { StyleBook } from './sheet.js';

/**
 * The transforms of the shapes in a drawing. A phone draws a shape with a matrix and no list of steps, around no place but
 * the corner of the drawing, and Reanimated's CSS moves its paint alone. So a shape that CSS turns, or that `@keyframes`
 * turn, is drawn by a component that works its matrix out (native-runtime/look-shape).
 */

/** The attributes that say where a shape is, and how large. */
const PLACES: ReadonlySet<string> = new Set(['d', 'points', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2']);

/** Shapes whose own box can be worked out from their attributes. */
const BOXED: ReadonlySet<string> = new Set(['Circle', 'Ellipse', 'Rect', 'Path', 'Line', 'Polygon', 'Polyline', 'Image']);

/** What of a shape is a number and nothing else. */
const NUMBERS: ReadonlySet<string> = new Set(['opacity', 'fillOpacity', 'strokeOpacity', 'strokeWidth', 'strokeDashoffset']);

interface Placed {
  element: LookElement;
  /** the transform it has by itself; null for none */
  transform: StyleTree | null;
  origin: StyleTree;
  /** the size of the box that origin and shares are of; null for the shape's own */
  box: t.Expression[] | null;
  /** the shapes a group is made of, when the box is what they fill */
  parts: t.Expression | null;
  runs: readonly LookAnimation[];
  /** the numbers of the shape that have a `transition` beside those */
  changes: readonly LookChange[];
  /** its `transition`; null when the next transform is there at once */
  moving: Moving | null;
}

export class Shapes {
  private readonly placed: Placed[] = [];

  constructor(
    private readonly ctx: NativeContext,
    private readonly look: Look,
    private readonly asking: Asking,
    private readonly book: StyleBook,
    private readonly moves: Moves,
    private readonly settle: (element: LookElement) => Settle,
  ) {}

  /** Takes the transform of a shape, and the `@keyframes` that change it. */
  decide(element: LookElement, plan: ElementPlan): void {
    const { cascade } = this.look;
    const runs = this.moves.turnsOf(element);
    const isTurned = ['transform', 'translate', 'rotate', 'scale'].some((one) => cascade.mentions(element, one));
    if (!runs.length && !isTurned) return;
    const { source } = element;
    if (!source) return;
    const tree = (read: Parameters<typeof this.read>[1]): StyleTree => this.read(element, read);
    const own = tree(shapeTransform);
    const has = leavesOf(own).some((steps) => isCode(steps) || (Array.isArray(steps) && steps.length > 0));
    if (!runs.length && !has) return;
    const stands = (why: string, property = 'transform'): void => {
      this.look.lossesOf(element).push({ property, written: cascade.applied(element, property)[0]?.written ?? property, why, severity: 'warning', line: source.node.loc?.start.line ?? 0 });
      this.moves.standStill(element, runs);
      this.moves.still(element, 'transform', own);
    };
    // another pass draws it with a component of its own, which has its own way to move it
    if (source.name !== element.tag) return stands('a shape that a library moves is not turned by CSS as well: say it in the props of the library');
    const changes = runs.length ? (plan.look?.changes.filter((change) => change.by !== 'choice' && !change.takenBy) ?? []) : [];
    if (changes.some((change) => !NUMBERS.has(change.property))) return stands('its @keyframes do not run beside a transition of the same shape: put the transition on a shape around it');
    const attribute = attributeOf(source.node, 'transform');
    if (attribute && has && leavesOf(own).some((steps) => steps === undefined)) return stands('the class takes the place of its `transform` attribute only sometimes: say both by the class');
    const boxes = [...new Set(leavesOf(tree((r) => r.word('transform-box') || 'view-box')))];
    const origin = tree((r) => transformOrigin(r) ?? '0 0');
    const box = this.boxOf(element, plan, boxes, leavesOf(origin), [...leavesOf(own), ...runs.flatMap(({ steps }) => steps.map(({ style }) => style.get('transform')))]);
    const parts = boxes[0] !== 'view-box' && plan.host?.name === 'G' ? this.partsOf(element) : null;
    if (typeof box === 'string') return stands(box, boxes.length > 1 || boxes[0] !== 'view-box' ? 'transform-box' : 'transform');
    if (runs.length) this.moves.still(element, 'transform', own);
    // what plays the steps takes the numbers of the shape along as well
    for (const change of changes) {
      change.takenBy = 'look';
      change.stays = true;
    }
    this.placed.push({ element, transform: has ? own : null, origin, box, parts, runs, changes, moving: runs.length ? null : this.moves.turning(element, own) });
  }

  private read(element: LookElement, property: typeof shapeTransform): StyleTree {
    return vary((world) => property(this.look.read(element, world)), same, World.open.settledBy(this.settle(element)));
  }

  /** The size of the box a transform is worked out in, null for that of the shape; or why there is none. */
  private boxOf(element: LookElement, plan: ElementPlan, boxes: readonly unknown[], origins: readonly unknown[], steps: readonly unknown[]): t.Expression[] | null | string {
    const [box] = boxes;
    const hasShares = JSON.stringify(steps, (_, one: unknown) => (isCode(one) ? one.key : one)).includes('%');
    if (boxes.length > 1) return 'which box it is meant by changes while the app runs, and one of them is worked out: say the same box everywhere';
    if (box !== 'view-box') {
      if (!BOXED.has(plan.host?.name ?? '') && !(plan.host?.name === 'G' && this.partsOf(element))) return `how large <${element.tag ?? ''}> is cannot be asked on a phone: say the place in the drawing with transform-box: view-box, or turn the shapes in it`;
      // the line around a shape makes its box larger on all sides, so its middle stays where it is
      const isMiddle = origins.every((one) => one === '50% 50%') && !hasShares;
      return /^(?:fill-box|content-box)$/.test(String(box)) || isMiddle ? null : 'a phone does not know the box around the line of a shape: use transform-box: fill-box';
    }
    if (!hasShares && origins.every((one) => typeof one === 'string' && !one.includes('%'))) return [t.numericLiteral(0), t.numericLiteral(0)];
    return drawingOf(element) ?? 'the size of the drawing it stands in cannot be read here: write the viewBox on the <svg> around it, in the same component, or use transform-box: fill-box';
  }

  /**
   * What a group is made of, each shape by the attributes that say where it is: `[{ d: 'M3 6h18' }]`. Null unless all of it
   * stands there, always and as it is written: one that comes from a component, comes and goes, or is moved itself makes
   * the group another size.
   */
  private partsOf(element: LookElement): t.Expression | null {
    const parts: t.Expression[] = [];
    const add = (group: t.JSXElement): boolean =>
      group.children.every((child) => {
        if (t.isJSXText(child)) return !child.value.trim();
        if (t.isJSXExpressionContainer(child)) return t.isJSXEmptyExpression(child.expression);
        if (!t.isJSXElement(child)) return false;
        const own = element.file?.elements.find((one) => one.source?.node === child);
        if (!own || attributeOf(child, 'transform') || child.openingElement.attributes.some((one) => t.isJSXSpreadAttribute(one))) return false;
        if (['transform', 'translate', 'rotate', 'scale', 'animation-name', 'display', 'd', 'r'].some((one) => this.look.cascade.mentions(own, one))) return false;
        if (own.tag === 'g') return add(child);
        if (own.tag === 'title' || own.tag === 'desc') return true;
        if (!/^(?:path|circle|ellipse|rect|line|polygon|polyline)$/.test(own.tag ?? '')) return false;
        const places = child.openingElement.attributes.flatMap((one) => (t.isJSXAttribute(one) && t.isJSXIdentifier(one.name) && PLACES.has(one.name.name) ? [{ name: one.name.name, value: valueOfAttribute(one) }] : []));
        if (!places.every(({ value }) => isPlainValue(value))) return false;
        parts.push(t.objectExpression(places.map(({ name, value }) => t.objectProperty(t.identifier(name), t.cloneNode(value)))));
        return true;
      });
    return element.source && add(element.source.node) && parts.length ? t.arrayExpression(parts) : null;
  }

  /** Puts the shapes in their components, once every pass has given them their names. */
  write(): void {
    const attribute = (name: string, value: t.Expression): t.JSXAttribute => t.jsxAttribute(t.jsxIdentifier(name), t.isStringLiteral(value) ? value : t.jsxExpressionContainer(value));
    for (const { element, transform, origin, box, parts, runs, changes, moving } of this.placed) {
      const { source } = element;
      if (!source || !t.isJSXIdentifier(source.node.openingElement.name)) continue;
      const { openingElement } = source.node;
      const as = t.identifier(source.node.openingElement.name.name);
      const site = this.asking.site(element, 'inside');
      openingElement.attributes = openingElement.attributes.filter((one) => !transform || !t.isJSXAttribute(one) || one.name.name !== 'transform');
      openingElement.attributes.unshift(attribute('as', as));
      openingElement.attributes.push(
        ...(transform ? [attribute('transform', this.book.choice(transform, 'turn', site))] : []),
        attribute('origin', this.book.choice(origin, 'origin', site)),
        ...(box ? [attribute('box', t.arrayExpression(box))] : []),
        ...(parts ? [attribute('parts', parts)] : []),
        ...(runs.length ? [attribute('runs', t.arrayExpression(runs.map((run) => this.run(run, !!attributeOf(source.node, 'transform')))))] : []),
        ...(changes.length ? [attribute('changes', t.objectExpression(changes.map((one) => t.objectProperty(t.identifier(one.property), this.change(element, one)))))] : []),
        ...(moving ? [attribute('change', this.change(element, moving))] : []),
      );
      renameElement(source.node, this.ctx.helper('look-shape', runs.length ? 'MovingShape' : moving ? 'TurningShape' : 'PlacedShape'));
    }
  }

  /** `{ duration: 300, ease: 'ease-out' }`, and null where the next transform is there at once. */
  private change(element: LookElement, { still, choices, ...timing }: Moving): t.Expression {
    const made = ({ seconds, delay, ease }: LookTiming): t.Expression =>
      t.objectExpression([
        t.objectProperty(t.identifier('duration'), milliseconds(this.ctx, seconds)),
        ...(delay ? [t.objectProperty(t.identifier('delay'), milliseconds(this.ctx, delay))] : []),
        t.objectProperty(t.identifier('ease'), textOfEase(ease)),
      ]);
    const choice = (one: TimingChoice): t.Expression => ('timing' in one ? (one.timing ? made(one.timing) : t.nullLiteral()) : t.conditionalExpression(one.test(), choice(one.yes), choice(one.no)));
    const change = choices ? choice(choices) : made(timing);
    const isStill = still ? this.asking.site(element, 'inside').ask({ kind: 'still', key: 'still' }) : null;
    return isStill ? t.conditionalExpression(isStill, t.nullLiteral(), change) : change;
  }

  /** `{ name: 'spin', steps: […], duration: 1500, ease: 'linear', times: 'infinite' }`, and null while the animation is not there. */
  private run(run: LookAnimation, hasOwn: boolean): t.Expression {
    // `transform` among its steps takes the place of the attribute, `translate` and its like add to that
    const replaces = hasOwn && !!this.look.cascade.sheets.keyframes.get(run.name)?.some(({ declarations }) => declarations.some(({ name }) => name === 'transform'));
    const entry = (name: string, value: t.Expression): t.ObjectProperty => t.objectProperty(t.identifier(name), value);
    const steps = run.steps.map(({ at, style, ease }) => t.objectExpression([entry('at', t.numericLiteral(at)), ...[...style].map(([name, value]) => entry(name, value)), ...(ease ? [entry('ease', t.stringLiteral(ease))] : [])]));
    const paused = run.paused?.();
    const made = t.objectExpression([
      entry('name', t.stringLiteral(run.name)),
      entry('steps', t.arrayExpression(steps)),
      ...timesOf(this.ctx, run),
      ...(replaces ? [entry('replaces', t.booleanLiteral(true))] : []),
      ...(paused ? [entry('paused', paused)] : []),
    ]);
    return run.while ? t.conditionalExpression(run.while(), made, t.nullLiteral()) : made;
  }
}

/** Whether some code can stand in two places: it says the same in both, and does nothing. */
function isPlainValue(code: t.Node): boolean {
  if (t.isLiteral(code) && !t.isTemplateLiteral(code)) return true;
  if (t.isIdentifier(code)) return true;
  if (t.isMemberExpression(code)) return isPlainValue(code.object) && (!code.computed || isPlainValue(code.property));
  if (t.isTemplateLiteral(code)) return code.expressions.every(isPlainValue);
  if (t.isUnaryExpression(code)) return /^[-+!]$/.test(code.operator) && isPlainValue(code.argument);
  if (t.isBinaryExpression(code)) return isPlainValue(code.left) && isPlainValue(code.right);
  return t.isConditionalExpression(code) && [code.test, code.consequent, code.alternate].every(isPlainValue);
}

/** The size the viewBox of the drawing around a shape says, or its width and height when it has none. */
function drawingOf(element: LookElement): t.Expression[] | null {
  let up = element.parent;
  while (up && !/^(?:svg|symbol|marker|pattern)$/.test(up.tag ?? '')) up = up.parent;
  const node = up?.source?.node;
  if (!node || up?.tag !== 'svg') return null;
  const box = attributeOf(node, 'viewBox');
  if (!box) {
    const sides = ['width', 'height'].map((side) => attributeOf(node, side)).flatMap((one) => (one ? [valueOfAttribute(one)] : []));
    if (sides.length !== 2) return null;
    const made = sides.map((side) => {
      if (t.isNumericLiteral(side)) return t.numericLiteral(side.value);
      if (t.isStringLiteral(side)) return /^\d+(?:\.\d+)?$/.test(side.value) ? t.numericLiteral(Number(side.value)) : null;
      // `width={size}`: a number, or one in a text
      if (!isPlainValue(side) || !element.file) return null;
      const { ctx } = element.file;
      return t.isTSNumberKeyword(ctx.oracle.typeOfExpression(ctx.file, side.loc)) ? t.cloneNode(side) : null;
    });
    return made.every((side) => side !== null) ? made : null;
  }
  const text = textOfAttribute(node, 'viewBox');
  if (text !== null) {
    const [, , width, height] = text.trim().split(/[\s,]+/).map(Number);
    return width !== undefined && height !== undefined && width >= 0 && height >= 0 ? [t.numericLiteral(width), t.numericLiteral(height)] : null;
  }
  // viewBox={`0 0 ${size} ${size}`}
  const written = valueOfAttribute(box);
  if (!t.isTemplateLiteral(written) || written.expressions.length !== 2) return null;
  const [before = '', between = '', after = ''] = written.quasis.map((one) => one.value.cooked ?? one.value.raw);
  const [width, height] = written.expressions;
  return /^\s*-?[\d.]+[\s,]+-?[\d.]+[\s,]+$/.test(before) && /^[\s,]+$/.test(between) && !after.trim() && t.isExpression(width) && t.isExpression(height) ? [width, height].map((side) => t.callExpression(t.identifier('Number'), [t.cloneNode(side)])) : null;
}
