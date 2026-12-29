import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeContext, NodeWrite } from '../plan.js';
import { call, object } from './build.js';
import { bare, type FileView } from './file.js';
import { elementKinds, memberName } from './nodes.js';
import { isStatement } from './words.js';

/**
 * Drawings that code moves: `path.setAttribute('d', …)`, `circle.style.opacity = …` on shapes of an SVG, often in every
 * frame. Their native views can be told (native-runtime/element-shape.ts), so the code stays and writes to those.
 */

const ATTRIBUTE = /^(?:d|points|opacity|fill|stroke|transform|x|y|[xy][12]|cx|cy|r|rx|ry|width|height|(?:fill|stroke)-?[oO]pacity|stroke-?(?:[wW]idth|[dD]asharray|[dD]ashoffset))$/;
/** The same as properties of a style. A `transform` there turns around a point that a style sheet may move. */
const PROPERTY = /^(?:opacity|fill|stroke|fillOpacity|strokeOpacity|strokeWidth|strokeDasharray|strokeDashoffset)$/;

const taken = new WeakMap<NativeContext, Set<t.Node>>();

/** Whether a value is a shape inside an `<svg>`: by its type, or as one of an SVG's children. */
function isShape(view: FileView, value: t.Expression, path: NodePath): boolean {
  const kinds = elementKinds(view, value, path, 'setAttribute');
  if (kinds?.length && kinds.every((kind) => /^SVG\w+Element$/.test(kind) && kind !== 'SVGSVGElement' && kind !== 'SVGElement')) return true;
  return isChildOfSvg(view, value, path);
}

function isChildOfSvg(view: FileView, value: t.Expression, path: NodePath): boolean {
  const node = heldBy(view, value, path);
  if (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) return false;
  const list = node.computed && t.isExpression(node.object) ? heldBy(view, node.object, path) : null;
  return !!list && isChildrenOfSvg(view, list, path);
}

/** `svg.children`, and those of a group in it */
function isChildrenOfSvg(view: FileView, node: t.Node, path: NodePath): boolean {
  if ((!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || memberName(node) !== 'children' || !t.isExpression(node.object)) return false;
  return elementKinds(view, node.object, path, 'children')?.every((kind) => kind === 'SVGSVGElement' || kind === 'SVGGElement') ?? false;
}

function heldBy(view: FileView, value: t.Expression, path: NodePath): t.Expression {
  const node = bare(value);
  const held = t.isIdentifier(node) ? view.valueOf(node.name, path.scope) : null;
  return t.isExpression(held) && !t.isIdentifier(held) ? bare(held) : node;
}

interface Written {
  shape: t.Expression;
  name: t.Expression;
  value: t.Expression;
}

/** `shape.setAttribute(name, value)` or `shape.style.name = value`. */
function writtenBy(node: t.Node): Written | null {
  if (t.isCallExpression(node) || t.isOptionalCallExpression(node)) {
    const [name, value] = node.arguments;
    const { callee } = node;
    if (memberName(callee) !== 'setAttribute' || (!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) || !t.isExpression(callee.object) || !t.isExpression(name) || !t.isExpression(value)) return null;
    return { shape: callee.object, name, value };
  }
  if (!t.isAssignmentExpression(node, { operator: '=' }) || !t.isMemberExpression(node.left)) return null;
  const property = memberName(node.left);
  const style = bare(node.left.object as t.Expression);
  if (property === null || (!t.isMemberExpression(style) && !t.isOptionalMemberExpression(style)) || memberName(style) !== 'style' || !t.isExpression(style.object)) return null;
  return { shape: style.object, name: t.stringLiteral(property), value: node.right };
}

/** Questions about where a shape is, by what answers them here (native-runtime/element-geometry.ts). */
const ASKED: Readonly<Record<string, string>> = { getScreenCTM: 'screenMatrix', getCTM: 'drawingMatrix', isPointInFill: 'isInFill', isPointInStroke: 'isInStroke' };

/** `shape.isPointInFill(point)` as `isInFill(shape, point)`, and `svg.createSVGPoint()` as a point. */
export function applyGeometry(view: FileView): void {
  const { ctx } = view;
  if (!/\b(?:get(?:Screen)?CTM|isPointIn(?:Fill|Stroke)|createSVGPoint)\b/.test(ctx.code)) return;
  const made = new Set(ctx.writes.filter((w) => w.takenBy === 'geometry').map((w) => w.node));
  view.program.traverse({
    'CallExpression|OptionalCallExpression'(path: NodePath) {
      const { node } = path;
      if (!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) return;
      if (made.has(node)) return void path.replaceWith(t.newExpression(t.identifier(ctx.helper('element-geometry', 'DOMPoint')), []));
      const { callee } = node;
      const name = memberName(callee) ?? '';
      const does = Object.hasOwn(ASKED, name) ? ASKED[name] : undefined;
      if (!does || (!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) || !t.isExpression(callee.object)) return;
      if (!elementKinds(view, callee.object, path, name)?.every((kind) => /^SVG\w*Element$/.test(kind))) return;
      path.replaceWith(call(ctx.helper('element-geometry', does), callee.object, ...node.arguments.filter((one): one is t.Expression => t.isExpression(one))));
    },
  });
}

/** Takes over the writes to shapes that their native views understand. */
export function takeShapes(view: FileView): void {
  const { ctx } = view;
  for (const write of ctx.writes) if (write.name === 'createSVGPoint' && write.takenBy === null) write.takenBy = 'geometry';
  const open = new Map(ctx.writes.filter((w) => (w.what === 'style' || w.what === 'attribute' || w.name === 'getAttribute') && w.takenBy === null).map((w) => [w.node, w]));
  const nodes = new Set<t.Node>();
  taken.set(ctx, nodes);
  if (!open.size) return;
  const take = (write: NodeWrite): void => {
    write.takenBy = 'shapes';
    nodes.add(write.node);
  };
  view.program.traverse({
    'AssignmentExpression|CallExpression|OptionalCallExpression'(path: NodePath) {
      const write = open.get(path.node);
      const made = write && writtenBy(path.node);
      if (!write || !made || !isStatement(path) || !isShape(view, made.shape, path)) return;
      const name = bare(made.name);
      if (t.isStringLiteral(name)) {
        const isKnown = (t.isAssignmentExpression(path.node) ? PROPERTY : ATTRIBUTE).test(name.value);
        // `''` takes a style back, to what a class or an attribute says
        if (!isKnown || t.isStringLiteral(bare(made.value), { value: '' })) return;
      } else ctx.report('native-node', 'info', 'Which attributes are written here is only known when it runs: a phone takes those that place and paint a shape (d, r, cx, opacity, fill, transform and the like).', path.node);
      take(write);
    },
  });
  view.program.traverse({
    // `if (shape.getAttribute(name) !== value) shape.setAttribute(name, value)`: nothing is written twice
    BinaryExpression(path) {
      const write = open.get(bare(path.node.left as t.Expression));
      if (!write || write.name !== 'getAttribute' || !/^[!=]==?$/.test(path.node.operator) || !isAskedBeforeWriting(path, nodes)) return;
      take(write);
      nodes.add(path.node);
    },
  });
}

function isAskedBeforeWriting(path: NodePath<t.BinaryExpression>, nodes: ReadonlySet<t.Node>): boolean {
  const asked = bare(path.node.left as t.Expression);
  if (!t.isCallExpression(asked) && !t.isOptionalCallExpression(asked)) return false;
  const { callee } = asked;
  const [name] = asked.arguments;
  const { parentPath: parent } = path;
  const then = parent?.isIfStatement() && path.key === 'test' ? parent.node.consequent : parent?.isLogicalExpression({ operator: '&&' }) && path.key === 'left' ? parent.node.right : null;
  if (!then || !t.isMemberExpression(callee)) return false;
  let found = false;
  t.traverseFast(then, (n) => {
    const made = nodes.has(n) ? writtenBy(n) : null;
    if (made && t.isNodesEquivalent(made.shape, callee.object) && t.isNodesEquivalent(made.name, name as t.Node) && t.isNodesEquivalent(made.value, path.node.right)) found = true;
  });
  return found;
}

/** Writes the calls: `writeShape(path, { d })`. */
export function applyShapes(view: FileView): void {
  const { ctx } = view;
  const nodes = taken.get(ctx) ?? new Set<t.Node>();
  if (!nodes.size && !/SVG(?:SVG|G)?Element/.test(ctx.code)) return;
  view.program.traverse({
    BinaryExpression(path) {
      const asked = nodes.has(path.node) ? bare(path.node.left as t.Expression) : null;
      if ((!t.isCallExpression(asked) && !t.isOptionalCallExpression(asked)) || !t.isMemberExpression(asked.callee)) return;
      const is = call(ctx.helper('element-shape', 'hasWritten'), asked.callee.object as t.Expression, asked.arguments[0] as t.Expression, path.node.right);
      path.replaceWith(path.node.operator.startsWith('!') ? t.unaryExpression('!', is) : is);
    },
    'AssignmentExpression|CallExpression|OptionalCallExpression'(path: NodePath) {
      const made = nodes.has(path.node) ? writtenBy(path.node) : null;
      if (!made) return;
      const name = bare(made.name);
      const attributes = t.isStringLiteral(name) ? object([[camel(name.value), made.value]]) : t.objectExpression([t.objectProperty(made.name, made.value, true)]);
      path.replaceWith(call(ctx.helper('element-shape', 'writeShape'), bare(made.shape), attributes));
    },
    'MemberExpression|OptionalMemberExpression'(path: NodePath) {
      const { node } = path;
      if ((!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !isChildrenOfSvg(view, node, path)) return;
      path.replaceWith(call(ctx.helper('element-shape', 'shapesOf'), node.object as t.Expression));
    },
  });
}

const camel = (attribute: string): string => attribute.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
