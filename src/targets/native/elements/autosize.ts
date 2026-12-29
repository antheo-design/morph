import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { ElementPlan, NodeWrite } from '../plan.js';
import { bare, type FileView } from './file.js';
import { memberName } from './nodes.js';

/** A write to a node with where it stands and the browser's names of what is written to. */
export interface FoundWrite {
  write: NodeWrite;
  path: NodePath;
  kinds: readonly string[];
}

/** The textareas whose height code keeps as tall as their text, with the most it may be (`true`: no limit). */
const growing = new WeakMap<ElementPlan, t.Expression | true>();

export const growsTo = (plan: ElementPlan): t.Expression | true | null => growing.get(plan) ?? null;

/**
 * `el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'` makes a `<textarea>` as tall as what is typed.
 * React Native's TextInput does that by itself when it is given no height, so the code that did it goes and the field is
 * told to grow.
 */
export function findAutosize(view: FileView, writes: readonly FoundWrite[]): void {
  const areas = view.elements.filter((e) => e.tag === 'textarea').map((e) => view.ctx.plan(e.node));
  // a ref that was handed on names no element of the file; with one textarea in it there is only one it can be
  const only = areas.length === 1 ? areas[0] : null;
  for (const area of areas) {
    const own = writes.filter(({ write, kinds }) => write.what === 'style' && /^(?:height|overflow|overflowY)$/.test(write.name ?? '') && (write.element ? write.element === area : area === only && kinds.includes('HTMLTextAreaElement')));
    const heights = own.flatMap(({ write: { name, node }, path }) => (name === 'height' && t.isAssignmentExpression(node) ? [heightIn(view, node.right, path)] : []));
    const measured = heights.find((h) => h !== 'reset' && h !== 'other');
    if (!measured || heights.includes('other')) continue;
    growing.set(area, measured === true ? true : (mostOf(measured) ?? true));
    for (const { write } of own) write.takenBy = 'elements';
  }
}

/** What a height is set to: back to its own, the height of the text (as an expression), or something else. */
function heightIn(view: FileView, value: t.Expression, path: NodePath): t.Expression | true | 'reset' | 'other' {
  if (t.isStringLiteral(value)) return /^(?:auto|inherit|0(?:px)?|)$/.test(value.value) ? 'reset' : 'other';
  if (asksHeight(value)) return value;
  // `const next = Math.min(el.scrollHeight, 200); el.style.height = `${next}px``
  let held: t.Expression | null = null;
  t.traverseFast(value, (n) => {
    const own = t.isIdentifier(n) ? view.valueOf(n.name, path.scope) : null;
    if (t.isExpression(own) && asksHeight(own)) held = own;
  });
  return held ?? 'other';
}

function asksHeight(value: t.Expression): boolean {
  let asks = false;
  t.traverseFast(value, (n) => {
    if (memberName(n) === 'scrollHeight') asks = true;
  });
  return asks;
}

/** `Math.min(el.scrollHeight, 200)`: 200. */
function mostOf(value: t.Expression): t.Expression | null {
  let most: t.Expression | null = null;
  t.traverseFast(value, (n) => {
    if (!t.isCallExpression(n) || memberName(n.callee) !== 'min' || n.arguments.length !== 2) return;
    const other = n.arguments.find((a) => t.isExpression(a) && !asksHeight(a));
    if (t.isExpression(other)) most = bare(other);
  });
  return most;
}
