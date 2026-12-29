import * as t from '@babel/types';
import { attributeName, bare, valueOfAttribute, type FileView, type SourceElement } from '../elements/file.js';
import { functionIn, handlerFacts } from '../elements/handlers.js';
import { cssEventOf } from '../elements/lost.js';
import type { ElementPlan, LookAnimation, NativeContext } from '../plan.js';
import { namesIn } from '../tree.js';
import { hasMotion } from './elements.js';

/** What plays here of an element, or of its `::before` or `::after`: whether it has a transition, and the names of its animations. */
export interface Player {
  element: SourceElement;
  /** where the handler is put: on the element, or on the part */
  attrs: Map<string, t.Expression | null>;
  moves: boolean;
  runs: readonly LookAnimation[];
}

/** Names that hang on which animations run when the event comes, by the text that stands for them until that can be asked. */
const open = new WeakMap<NativeContext, { literal: t.StringLiteral; runs: readonly LookAnimation[] }[]>();

const momentOf = (run: LookAnimation): string => (run.while ? JSON.stringify(run.while(), (k, v: unknown) => (/^(?:loc|start|end|extra)$/.test(k) ? undefined : v)) : '');

/** Writes which of its animations an element plays, where only one of them can at a time: `on ? 'shake' : 'ring'`. */
export function nameEnds(ctx: NativeContext): void {
  for (const { literal, runs } of open.get(ctx) ?? []) {
    const [last, ...others] = [...runs].reverse();
    if (!last) continue;
    const code = others.reduce<t.Expression>((rest, run) => (run.while ? t.conditionalExpression(run.while(), t.stringLiteral(run.name), rest) : rest), t.stringLiteral(last.name));
    for (const key of Object.keys(literal)) delete (literal as unknown as Record<string, unknown>)[key];
    Object.assign(literal, code);
  }
}

/**
 * `onTransitionEnd` and `onAnimationEnd`, with their Start, Run, Iteration and Cancel. Reanimated tells the same of the
 * CSS it plays, by names of its own, on the element that has the transition or the animation. On the web they rise to the
 * elements around as well, so a handler is given to each element inside its own that plays something.
 */
export function takeEnds(ctx: NativeContext, view: FileView, players: readonly Player[]): void {
  // what is inside hears it first
  for (const element of [...view.elements].reverse()) {
    const { node, scope } = element;
    for (const attribute of node.openingElement.attributes) {
      if (!t.isJSXAttribute(attribute)) continue;
      const written = attributeName(attribute);
      const native = cssEventOf(written);
      if (!native) continue;
      const isTransition = /^onTransition/.test(written);
      const plays = (one: Player): boolean => (isTransition ? one.moves : one.runs.length > 0);
      const own = players.find((one) => one.element === element && one.attrs === ctx.plan(node).attrs && plays(one));
      // Motion has an `onAnimationStart` of its own, for its own animations
      if (written === 'onAnimationStart' && hasMotion(ctx, node)) continue;
      const handler = valueOfAttribute(attribute);
      const fn = functionIn(view, handler, scope);
      const inside = element.tag && !isForItself(fn) ? players.filter((one) => one !== own && plays(one) && (one.element === element || one.element.path.isDescendant(element.path))) : [];
      const all = [...(own ? [own] : []), ...inside];
      if (!all.length) continue;
      const { plain } = handlerFacts(view, handler, scope);
      const type = t.stringLiteral(written.slice(2).toLowerCase());
      const told = (name: t.Expression | null, code: t.Expression): t.Expression =>
        plain ? code : t.callExpression(t.identifier(ctx.helper('motion-ended', isTransition ? 'transitionTold' : 'animationTold')), [type, ...(isTransition || !name ? [] : [name]), code]);
      const isLone = (one: Player): boolean => !/Cancel$/.test(written) && new Set(one.runs.map(momentOf)).size === one.runs.length;
      const nameOf = (one: Player): t.Expression => {
        const literal = t.stringLiteral(namesOf(one).join(' '));
        if (namesOf(one).length > 1 && isLone(one)) open.set(ctx, [...(open.get(ctx) ?? []), { literal, runs: one.runs }]);
        return literal;
      };
      let give: (one: Player) => t.Expression = (one) => told(nameOf(one), handler);
      let to = all;
      if (all.length > 1) {
        const written = bare(handler);
        const shared = t.isIdentifier(written) ? null : sharedBy(ctx, element, plain || isTransition ? told(null, handler) : t.arrowFunctionExpression([typed('name')], told(t.identifier('name'), handler)));
        if (t.isIdentifier(written)) give = (one) => told(nameOf(one), t.cloneNode(written));
        else if (shared) give = (one) => (plain || isTransition ? t.identifier(shared) : t.callExpression(t.identifier(shared), [nameOf(one)]));
        // in a list there is no one place for a function they share
        else to = all.slice(0, 1);
      }
      for (const { attrs, ...one } of to) {
        const before = attrs.get(native);
        const mine = give({ attrs, ...one });
        attrs.set(native, before ? t.callExpression(t.identifier(ctx.helper('motion-ended', 'bothTold')), [before, mine]) : mine);
      }
      (ctx.plan(node).told ??= new Set()).add(native);
      if (!plain) reportReads(ctx, fn, isTransition ? [] : to.map((one) => (isLone(one) ? [] : namesOf(one))).find((names) => names.length > 1) ?? []);
    }
  }
}

const namesOf = ({ runs }: Player): string[] => [...new Set(runs.map((run) => run.name))];

function typed(name: string): t.Identifier {
  const id = t.identifier(name);
  id.typeAnnotation = t.tsTypeAnnotation(t.tsStringKeyword());
  return id;
}

/** A name for a function at the top of the component an element stands right in; null where it stands in a function inside that. */
function sharedBy(ctx: NativeContext, { path, node }: SourceElement, code: t.Expression): string | null {
  const fn = path.getFunctionParent()?.node;
  const name = fn && componentName(path.getFunctionParent()?.parent, fn);
  if (!fn || typeof fn.start !== 'number' || !name) return null;
  const list = ctx.prelude.component.get(fn.start) ?? [];
  const taken = namesIn(ctx.ast);
  for (const statement of list) t.traverseFast(statement, (n) => void (t.isIdentifier(n) && taken.add(n.name)));
  const tag = t.isJSXIdentifier(node.openingElement.name) ? node.openingElement.name.name : 'box';
  let id = `${tag}Ended`;
  for (let i = 2; taken.has(id); i++) id = `${tag}Ended${i}`;
  list.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(id), code)]));
  ctx.prelude.component.set(fn.start, list);
  return id;
}

/** The name of a function that is a component: that of its own, or of the constant it is. */
function componentName(around: t.Node | undefined, fn: t.Function): string | null {
  const id = t.isFunctionDeclaration(fn) ? fn.id : t.isVariableDeclarator(around) ? around.id : null;
  return t.isIdentifier(id) && /^[A-Z]/.test(id.name) ? id.name : null;
}

/** Puts them on an icon of a library, whose attributes nobody else writes. */
export function putEnds(node: t.JSXElement, { attrs }: ElementPlan): void {
  for (const attribute of node.openingElement.attributes) {
    if (!t.isJSXAttribute(attribute)) continue;
    const native = cssEventOf(attributeName(attribute));
    const handler = native ? attrs.get(native) : undefined;
    if (!native || !handler) continue;
    attribute.name = t.jsxIdentifier(native);
    attribute.value = t.jsxExpressionContainer(handler);
  }
}

const TARGET = /^(?:target|currentTarget)$/;

const readsOf = (event: t.Identifier) => (n: t.Node | null | undefined, names: RegExp): boolean => t.isMemberExpression(n) && t.isIdentifier(n.object, { name: event.name }) && t.isIdentifier(n.property) && names.test(n.property.name);

/** Whether a handler asks if the event is of its own element, and so hears nothing of those inside. */
function isForItself(fn: t.Function | null): boolean {
  const [event] = fn?.params ?? [];
  if (!fn || !t.isIdentifier(event)) return false;
  const reads = readsOf(event);
  let compares = false;
  t.traverseFast(fn.body, (n) => void (compares ||= t.isBinaryExpression(n) && [n.left, n.right].every((side) => reads(side, TARGET))));
  return compares;
}

/** What such a handler asks of its event that Reanimated does not say. */
function reportReads(ctx: NativeContext, fn: t.Function | null, names: readonly string[]): void {
  const [event] = fn?.params ?? [];
  if (!fn || !t.isIdentifier(event)) return;
  const reads = readsOf(event);
  let target: t.Node | null = null;
  let name: t.Node | null = null;
  const compared = new Set<t.Node>();
  t.traverseFast(fn.body, (n) => {
    // one target compared with the other says what it says on the web
    if (t.isBinaryExpression(n) && [n.left, n.right].every((side) => reads(side, TARGET))) compared.add(n.left).add(n.right);
    if (reads(n, TARGET) && !compared.has(n)) target ??= n;
    if (reads(n, /^animationName$/)) name ??= n;
  });
  if (target) ctx.report('native-event', 'error', 'The event of a CSS transition or animation has no element here: Reanimated does not say which view it was. Hold the element in a ref and read that.', target);
  if (name && names.length > 1) ctx.report('native-event', 'warning', `animationName says ${JSON.stringify(names.join(' '))} here, whichever of them the event is of: Reanimated gives keyframes names of its own.`, name);
}
