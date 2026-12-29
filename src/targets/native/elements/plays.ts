import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { ElementPlan, NativeContext } from '../plan.js';
import { behind } from './behind.js';
import { call } from './build.js';
import { attributeOf, bare, type FileView, type SourceElement } from './file.js';
import { elementOf, memberName, objectOf } from './nodes.js';
import { reached } from './reach.js';
import { isSvgPart, SVG_TAGS } from './svg.js';

/**
 * `el.animate(keyframes, options)` and `el.getAnimations()`: the elements that are animated stand in a part that plays
 * them (native-runtime/element-play.tsx). One that is only known when the app runs is played by telling its view.
 */

/** What a phone's view can be on its way between. */
const MOVES = /^(?:opacity|transform|translate|rotate|scale|filter|boxShadow|(?:background|border(?:Top|Right|Bottom|Left)?|text)?[cC]olor|(?:min|max)?(?:[wW]idth|[hH]eight)|top|right|bottom|left|zIndex|letterSpacing|fontSize|borderRadius|border(?:Top|Bottom)(?:Left|Right)Radius|border(?:Top|Right|Bottom|Left)?Width|(?:margin|padding)(?:Top|Right|Bottom|Left)?|offset|easing|composite)$/;

/** Sizes in the direction of the text, which the helper reads as those of a language read from the left. */
const LOGICAL = /^(?:min|max)?(?:[iI]nline|[bB]lock)Size$/;

interface Taken {
  calls: ReadonlySet<t.Node>;
  /** `typeof el.animate === 'function'`, which holds */
  checks: ReadonlySet<t.Node>;
}

const taken = new WeakMap<NativeContext, Taken>();

/** An animation that runs by `el.animate()`: what it is of, and each property its keyframes have, with the texts it can be. */
export interface Play {
  node: t.Node;
  elements: readonly SourceElement[];
  moves: ReadonlyMap<string, readonly (string | null)[]>;
}
const played = new WeakMap<NativeContext, Play[]>();
export const playsOf = (ctx: NativeContext): readonly Play[] => played.get(ctx) ?? [];

/** What stands in keyframes that `areFrames` could read; null for a text that is only known when it runs. */
function movesIn(view: FileView, value: t.Node | null | undefined, path: NodePath, into = new Map<string, (string | null)[]>(), depth = 0): Map<string, (string | null)[]> {
  const node = t.isExpression(value) ? bare(value) : null;
  if (!node || depth > 5) return into;
  const texts = (one: t.Node | null, deep: number): (string | null)[] => {
    const at = t.isExpression(one) ? bare(one) : null;
    if (!at || deep > 4) return [null];
    if (t.isArrayExpression(at)) return at.elements.flatMap((e) => texts(e, deep + 1));
    if (t.isConditionalExpression(at)) return [...texts(at.consequent, deep + 1), ...texts(at.alternate, deep + 1)];
    if (t.isStringLiteral(at)) return [at.value];
    if (t.isTemplateLiteral(at)) return [at.quasis.map((q) => q.value.cooked ?? '').join('0')];
    const held = t.isIdentifier(at) ? view.valueOf(at.name, path.scope) : null;
    return held ? texts(held, deep + 1) : [null];
  };
  if (t.isConditionalExpression(node)) for (const one of [node.consequent, node.alternate]) movesIn(view, one, path, into, depth + 1);
  else if (t.isArrayExpression(node)) for (const one of node.elements) movesIn(view, one, path, into, depth + 1);
  else if (t.isIdentifier(node)) movesIn(view, view.valueOf(node.name, path.scope), path, into, depth + 1);
  else if (t.isObjectExpression(node)) {
    for (const p of node.properties) {
      if (t.isSpreadElement(p)) movesIn(view, p.argument, path, into, depth + 1);
      const name = t.isObjectProperty(p) ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '') : '';
      if (t.isObjectProperty(p) && !/^(?:offset|easing|composite|)$/.test(name)) into.set(name, [...(into.get(name) ?? []), ...texts(p.value, 0)]);
    }
  }
  return into;
}

export function takePlays(view: FileView): void {
  const { ctx } = view;
  const open = new Map(ctx.writes.filter((w) => w.what === 'animation' && w.takenBy === null).map((w) => [w.node, w]));
  const calls = new Set<t.Node>();
  const checks = new Set<t.Node>();
  taken.set(ctx, { calls, checks });
  if (!open.size) return;
  const elements = new Set<SourceElement>();
  const asked = new Set<SourceElement>();
  view.program.traverse({
    BinaryExpression({ node }) {
      const { left, right, operator } = node;
      const asked = t.isUnaryExpression(left, { operator: 'typeof' }) ? left.argument : null;
      const write = asked ? open.get(asked) : undefined;
      if (!write || !t.isStringLiteral(right, { value: 'function' }) || !/^[=!]==?$/.test(operator)) return;
      write.takenBy = 'plays';
      checks.add(node);
    },
    'CallExpression|OptionalCallExpression'(path: NodePath) {
      const { node } = path;
      const write = open.get(node);
      if (!write || (!t.isCallExpression(node) && !t.isOptionalCallExpression(node))) return;
      const of = objectOf(node.callee);
      const to = of ? [...(elementsOf(view, of, path) ?? [])] : null;
      // rows of a table, and what is found by its class, stand where the markup says
      const found = of && !to?.length ? reached(view, of, path.scope) : null;
      if (found?.complete && [...found.elements].every((one) => canPlay(one.view, one))) to?.push(...found.elements);
      if (!to?.every((one) => canPlay(view, one)) || (memberName(node.callee) === 'animate' && !isUnderstood(view, node, path))) return;
      if (!to.length && memberName(node.callee) === 'animate') {
        ctx.report('native-animation', 'info', 'Which element this animates shows only when it runs, so its frames are drawn by JavaScript and not on the UI thread.', node);
      }
      write.takenBy = 'plays';
      calls.add(node);
      for (const element of to) {
        elements.add(element);
        if (memberName(node.callee) === 'getAnimations') asked.add(element);
      }
      if (memberName(node.callee) === 'animate') played.set(ctx, [...playsOf(ctx), { node, elements: to, moves: movesIn(view, node.arguments[0], path) }]);
    },
  });
  for (const element of elements) playAround(element.view.ctx.plan(element.node), asked.has(element));
}

/** Puts the part that plays an element around it. `runs`: also what its style animates, which code finds there then. */
export function playAround({ wraps }: Pick<ElementPlan, 'wraps'>, runs: boolean): void {
  let wrap = wraps.find(({ name }) => name === 'Playing');
  if (!wrap) wraps.push((wrap = { by: 'elements', name: 'Playing', from: 'helper:element-play', props: new Map() }));
  if (runs) wrap.props.set('runs', t.booleanLiteral(true));
}

function elementsOf(view: FileView, of: t.Expression, path: NodePath): readonly SourceElement[] | null {
  const holds = behind(view, of, path);
  if (holds.complete && !holds.asked) return [...holds.elements];
  const own = elementOf(view, of, path);
  return own ? view.elements.filter((e) => e.node.openingElement.start === own.start) : null;
}

/** Motion moves its elements itself, and a shape has no style. */
export const canPlay = (view: FileView, element: SourceElement): boolean => element.tag !== null && !element.name.includes('.') && !SVG_TAGS.has(element.tag) && !isSvgPart(view, element) && !/^(?:input|textarea|select|canvas|video|audio|iframe)$/.test(element.tag) && !attributeOf(element.node, 'animate');

/** Whether every keyframe can be read here and moves something a phone can move. */
function isUnderstood(view: FileView, { arguments: [keyframes, options] }: t.CallExpression | t.OptionalCallExpression, path: NodePath): boolean {
  let isPart = false;
  if (options) t.traverseFast(options, (n) => void (isPart ||= t.isObjectProperty(n) && t.isIdentifier(n.key, { name: 'pseudoElement' })));
  return !isPart && areFrames(view, keyframes, path) && isOneWay(view, keyframes, path);
}

/**
 * Whether the transforms on the way are the same functions in the same order, or fewer of them (`none`). A browser turns
 * others into a matrix, which a phone has no steps for.
 */
function isOneWay(view: FileView, keyframes: t.Node | undefined, path: NodePath): boolean {
  const lists: string[][] = [];
  const read = (node: t.Node | null | undefined, isValue: boolean, depth: number): void => {
    if (!node || depth > 8) return;
    // `[shut, full]`, each a constant of its own
    if (t.isIdentifier(node)) return read(view.valueOf(node.name, path.scope), isValue, depth + 1);
    const written = !isValue ? null : t.isStringLiteral(node) ? node.value : t.isTemplateLiteral(node) ? node.quasis.map((q) => q.value.cooked ?? '').join('0') : null;
    if (written !== null) return void lists.push([...written.matchAll(/([a-zA-Z0-9]+)\(/g)].map(([, name = '']) => name));
    if (t.isObjectExpression(node)) {
      for (const p of node.properties) {
        if (t.isSpreadElement(p)) read(p.argument, false, depth + 1);
        else if (t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'transform' })) read(p.value, true, depth + 1);
      }
    } else if (t.isArrayExpression(node)) for (const one of node.elements) read(one, isValue, depth + 1);
    else if (t.isConditionalExpression(node)) for (const one of [node.consequent, node.alternate]) read(one, isValue, depth + 1);
    else if (t.isExpression(node) && bare(node) !== node) read(bare(node), isValue, depth + 1);
  };
  read(keyframes, false, 0);
  const longest = lists.reduce((a, b) => (b.length > a.length ? b : a), []);
  return lists.every((list) => list.every((name, i) => name === longest[i]));
}

function areFrames(view: FileView, value: t.Node | null | undefined, path: NodePath, depth = 0): boolean {
  if (!t.isExpression(value) || depth > 4) return false;
  const node = bare(value);
  if (t.isConditionalExpression(node)) return areFrames(view, node.consequent, path, depth + 1) && areFrames(view, node.alternate, path, depth + 1);
  if (t.isArrayExpression(node)) return node.elements.every((one) => areFrames(view, one, path, depth + 1));
  if (t.isObjectExpression(node)) return node.properties.every((p) => {
    // `{ ...full, offset: 1 }`
    if (t.isSpreadElement(p)) return areFrames(view, p.argument, path, depth + 1);
    const name = t.isObjectProperty(p) && !p.computed ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '') : '';
    return (MOVES.test(name) || LOGICAL.test(name)) && t.isObjectProperty(p) && (/^(?:offset|easing|composite)$/.test(name) || isValue(view, name, p.value, path));
  });
  return t.isIdentifier(node) && areFrames(view, view.valueOf(node.name, path.scope), path, depth + 1);
}

const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:px|%|deg|g?rad|turn)?(?![\w%.])`;
const FUNCTIONS = String.raw`(?:(?:translate|scale|rotate|skew)(?:3d|[XYZ])?|perspective|(?:rgb|hsl)a?|blur|brightness|contrast|grayscale|hue-rotate|invert|opacity|saturate|sepia|drop-shadow)\(`;
/** What the helper can read: numbers with the units a phone has, and functions it has steps for. */
const PLAIN = new RegExp(String.raw`^(?:[\s,/)]|${NUMBER}|${FUNCTIONS}|#[\da-f]{3,8}\b|none\b)*$`, 'i');
/** The names of colours, but for those that only a page can look up. */
const COLOURS = /(?<![\w#(-])(?!(?:currentcolor|inherit|initial|unset|revert|auto|inset)\b)[a-z]+(?![\w(-])/gi;

/** Whether a value of a keyframe is one that can be read here; one that is only known when it runs is taken to be. */
function isValue(view: FileView, name: string, value: t.Node, path: NodePath, depth = 0): boolean {
  if (!t.isExpression(value) || depth > 4) return false;
  const node = bare(value);
  if (t.isArrayExpression(node)) return node.elements.every((one) => one !== null && isValue(view, name, one, path, depth + 1));
  if (t.isConditionalExpression(node)) return isValue(view, name, node.consequent, path, depth + 1) && isValue(view, name, node.alternate, path, depth + 1);
  if (t.isIdentifier(node)) {
    const held = view.valueOf(node.name, path.scope);
    return !held || isValue(view, name, held, path, depth + 1);
  }
  // a hole stands for a number, before its unit
  const text = t.isStringLiteral(node) ? node.value : t.isTemplateLiteral(node) ? node.quasis.map((q) => q.value.cooked ?? '').join('0') : null;
  if (text === null) return true;
  return PLAIN.test(/color$|^(?:boxShadow|filter)$/i.test(name) ? text.replace(COLOURS, '') : text);
}

/** `box.current.animate(…)` as `animate(box.current, …)`. */
export function applyPlays(view: FileView): void {
  const { ctx } = view;
  const { calls, checks } = taken.get(ctx) ?? {};
  if (!calls || !checks || !(calls.size + checks.size)) return;
  view.program.traverse({
    BinaryExpression(path) {
      if (checks.has(path.node)) path.replaceWith(t.booleanLiteral(path.node.operator.startsWith('=')));
    },
    'CallExpression|OptionalCallExpression'(path: NodePath) {
      const { node } = path;
      if (!calls.has(node) || (!t.isCallExpression(node) && !t.isOptionalCallExpression(node))) return;
      const of = t.isMemberExpression(node.callee) || t.isOptionalMemberExpression(node.callee) ? node.callee.object : null;
      if (!of || !t.isExpression(of)) return;
      const given = node.arguments.filter((a): a is t.Expression => t.isExpression(a));
      if (memberName(node.callee) === 'getAnimations') return void path.replaceWith(call(ctx.helper('element-play', 'animationsOf'), of));
      // `box.current?.animate(…)` begins nothing where there is no element
      const isThere = t.isOptionalCallExpression(node) && !t.isIdentifier(of) && /\.tsx?$/.test(ctx.file) ? t.tsNonNullExpression(of) : of;
      const made = call(ctx.helper('element-play', 'animate'), isThere, ...given);
      path.replaceWith(t.isOptionalCallExpression(node) ? t.conditionalExpression(t.cloneNode(of), made, t.identifier('undefined')) : made);
      path.skip();
    },
  });
}
