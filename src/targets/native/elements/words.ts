import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeContext, NodeWrite } from '../plan.js';
import { behind } from './behind.js';
import { call } from './build.js';
import { attributeOf, bare, hasSpread, type FileView, type SourceElement } from './file.js';
import { memberName } from './nodes.js';
import { FILLED, isOnlyText, shownIn } from './shows.js';

/**
 * `ref.current.textContent = text`: a clock, a counter. React Native has no element whose words can be written to, so the
 * element gets a small component around it that holds its words and can be told new ones (native-runtime/element-words.tsx).
 */

const TEXT = /^(?:textContent|innerText)$/;

interface WordWrites {
  writes: ReadonlyMap<t.Node, NodeWrite>;
  elements: ReadonlySet<t.Node>;
}

const found = new WeakMap<NativeContext, WordWrites>();

/** Takes over the writes whose element is known and holds only words. Runs before the hosts are decided: an empty one is a Text too. */
export function takeWords(view: FileView): void {
  const { ctx } = view;
  const open = new Map(ctx.writes.filter((w) => w.what === 'content' && w.takenBy === null && TEXT.test(w.name ?? '')).map((w) => [w.node, w]));
  const writes = new Map<t.Node, NodeWrite>();
  const elements = new Set<t.Node>();
  found.set(ctx, { writes, elements });
  if (!open.size) return;
  view.program.traverse({
    AssignmentExpression(path) {
      const write = open.get(path.node);
      const { left, operator } = path.node;
      if (!write || operator !== '=' || !t.isMemberExpression(left) || !t.isExpression(left.object) || !isStatement(path)) return;
      const holds = behind(view, left.object, path);
      if (!holds.complete || ![...holds.elements].every((e) => holdsWords(view, e))) return;
      write.takenBy = 'words';
      writes.set(path.node, write);
      for (const { node } of holds.elements) elements.add(node);
    },
  });
  for (const element of view.elements) {
    if (!elements.has(element.node)) continue;
    if (isEmpty(element.node)) FILLED.add(element.node);
    const { pre } = shownIn(view).factsOf(element);
    ctx.plan(element.node).wraps.push({ by: 'elements', name: 'WrittenWords', from: 'helper:element-words', props: new Map(pre || element.tag === 'pre' ? [['pre', t.booleanLiteral(true)]] : []) });
  }
}

/** Whether an element holds words, or nothing yet; what a spread or a component puts in it is not known. */
function holdsWords(view: FileView, element: SourceElement): boolean {
  if (element.tag === null || hasSpread(element.node) || /^(?:input|textarea|select|option|img|svg|canvas)$/.test(element.tag)) return false;
  if (isEmpty(element.node)) return true;
  const shows = shownIn(view).children(element.node, element.scope);
  return isOnlyText(shows) && !shows.inline;
}

const isEmpty = (node: t.JSXElement): boolean => !attributeOf(node, 'children') && node.children.every((c) => t.isJSXText(c) && !c.value.trim());

/** A write stands by itself: nothing reads what the assignment gives. */
export function isStatement(path: NodePath): boolean {
  const { parentPath: parent } = path;
  return !!parent && (parent.isExpressionStatement() || (parent.isArrowFunctionExpression() && path.key === 'body') || (parent.isLogicalExpression() && path.key === 'right' && isStatement(parent)) || (parent.isConditionalExpression() && path.key !== 'test' && isStatement(parent)));
}

/** Writes the calls: `writeWords(ref.current, text)`, and `readWords(ref.current)` where the file reads such an element. */
export function applyWords(view: FileView): void {
  const { ctx } = view;
  const known = found.get(ctx);
  if (!known?.elements.size) return;
  view.program.traverse({
    AssignmentExpression(path) {
      const { left, right } = path.node;
      if (!known.writes.has(path.node) || !t.isMemberExpression(left) || !t.isExpression(left.object)) return;
      path.replaceWith(call(ctx.helper('element-words', 'writeWords'), bare(left.object), right, memberName(left) === 'innerText' ? t.booleanLiteral(true) : null));
    },
    'MemberExpression|OptionalMemberExpression'(path: NodePath) {
      const { node } = path;
      if ((!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !t.isExpression(node.object) || memberName(node) !== 'textContent') return;
      if (path.key === 'left' || ![...behind(view, node.object, path).elements].some((e) => known.elements.has(e.node))) return;
      path.replaceWith(call(ctx.helper('element-words', 'readWords'), node.object));
    },
  });
}
