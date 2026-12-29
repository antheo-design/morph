import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { bare, type FileView } from './file.js';
import { memberName } from './nodes.js';

/** The selectors that code asks with, read far enough to know which elements they can mean. */

/** Stands for a part of a text that is only known when it runs. */
export const HOLE = '\u0000';

export interface SelectorParts {
  tags: ReadonlySet<string>;
  /** class names, perhaps with a hole in them */
  classes: ReadonlySet<string>;
  /** attribute names, `id` for `#name` */
  attributes: ReadonlySet<string>;
  /** nothing on a phone can be what it asks for: `:hover`, `:focus-visible` */
  never: boolean;
  /** it asks for the parent of an element: `ul > li` */
  parents: boolean;
}

/** Never so on a phone: there is no mouse, and no focus ring. */
const NEVER = /^(?:hover|focus-visible)$/;
const STATES = /^(?:not|is|where|disabled|enabled)$/;

/** What a selector asks for; null when the output cannot answer it (native-runtime/element-selector.ts). */
export function partsOf(selector: string): SelectorParts | null {
  const tags = new Set<string>();
  const classes = new Set<string>();
  const attributes = new Set<string>();
  let rest = selector.trim();
  const readsSides: boolean[] = [];
  let side = { never: false, names: false };
  const next = (): void => {
    readsSides.push(side.never);
    if (!side.names && !side.never) unnamed = true;
    side = { never: false, names: false };
  };
  let unnamed = false;
  let parents = false;
  let depth = 0;
  while (rest) {
    const take = (pattern: RegExp): RegExpExecArray | null => {
      const found = pattern.exec(rest);
      if (found) rest = rest.slice(found[0].length);
      return found;
    };
    let found: RegExpExecArray | null;
    if ((found = take(/^\[\s*([\w-]+)\s*(?:[~|^$*]?=\s*(?:"[^"]*"|'[^']*'|[^\]\s]+)\s*(?:[is]\s*)?)?\]/))) {
      attributes.add((found[1] ?? '').toLowerCase());
      if (!depth) side.names = true;
    } else if ((found = take(/^\.((?:[\w-]|\\.|\u0000)+)/))) {
      classes.add((found[1] ?? '').replace(/\\(.)/g, '$1'));
      if (!depth) side.names = true;
    } else if (take(/^#(?:[\w-]|\\.|\u0000)+/)) {
      attributes.add('id');
      if (!depth) side.names = true;
    } else if ((found = take(/^:([\w-]+)(\()?/))) {
      const [, state = '', opens] = found;
      if (opens && !/^(?:not|is|where)$/.test(state)) return null;
      if (opens) depth++;
      if (NEVER.test(state)) {
        // `:not(:hover)` is true of everything
        if (depth) return null;
        side.never = true;
      } else if (!STATES.test(state)) return null;
      else if (/abled$/.test(state)) attributes.add('disabled');
    } else if ((found = take(/^([a-zA-Z][\w-]*)/))) {
      tags.add((found[1] ?? '').toLowerCase());
      if (!depth) side.names = true;
    } else if (take(/^\)/)) depth--;
    else if (take(/^\s*,\s*/)) {
      if (!depth) next();
    } else if (take(/^\s*>\s*(?=[^\s>])/)) parents = true;
    else if (!take(/^\s+(?![>+~\s])/)) return null;
  }
  next();
  // `*`, or a state alone, can mean any element
  if (unnamed || depth) return null;
  return { tags, classes, attributes, never: readsSides.every(Boolean), parents };
}

/** The texts an expression can be, with a hole for what is worked out; null when it can be anything. */
export function textsOf(view: FileView, value: t.Node | null | undefined, path: NodePath, seen: Set<t.Node> = new Set()): string[] | null {
  if (!value || !t.isExpression(value) || seen.has(value)) return null;
  seen.add(value);
  const node = bare(value);
  if (t.isStringLiteral(node)) return [node.value];
  if (t.isTemplateLiteral(node)) return [node.quasis.map((q) => q.value.cooked ?? '').join(HOLE)];
  if (t.isBinaryExpression(node, { operator: '+' })) {
    const [left, right] = [textsOf(view, node.left, path, seen) ?? [HOLE], textsOf(view, node.right, path, seen) ?? [HOLE]];
    return left.flatMap((a) => right.map((b) => a + b));
  }
  const both = (sides: readonly t.Expression[]): string[] | null => {
    const all = sides.map((side) => textsOf(view, side, path, seen));
    return all.every((texts) => texts !== null) ? all.flat() : null;
  };
  if (t.isConditionalExpression(node)) return both([node.consequent, node.alternate]);
  if (t.isLogicalExpression(node) && node.operator !== '&&') return both([node.left, node.right]);
  if (!t.isIdentifier(node)) return null;
  const binding = path.scope.getBinding(node.name);
  if (!binding?.constant) return null;
  if (binding.kind !== 'param') return textsOf(view, view.valueOf(node.name, path.scope), binding.path, seen);
  // a function of the file that is given the selector: what each call gives it
  const fn = binding.path.getFunctionParent() ?? binding.path;
  if (!fn.isFunction() || !t.isIdentifier(binding.path.node)) return null;
  const at = fn.node.params.indexOf(binding.path.node);
  const holder = fn.parentPath;
  const name = fn.isFunctionDeclaration() ? fn.node.id?.name : holder?.isVariableDeclarator() && t.isIdentifier(holder.node.id) ? holder.node.id.name : undefined;
  const named = name ? (fn.isFunctionDeclaration() ? fn.parentPath : holder)?.scope.getBinding(name) : undefined;
  if (at < 0 || !named?.referencePaths.length) return null;
  const all = named.referencePaths.map((use) => (use.key === 'callee' && use.parentPath?.isCallExpression() ? textsOf(view, use.parentPath.node.arguments[at], use, seen) : use.parentPath?.isArrayExpression() ? [] : null));
  return all.every((texts) => texts !== null) ? all.flat() : null;
}

/** `[...group.children]` and the like are no selectors: whether a call asks with one. */
export const isAsking = (name: string | null): boolean => name !== null && /^(?:closest|matches|webkitMatchesSelector|querySelector|querySelectorAll)$/.test(name);

/** The selector a call asks with. */
export function selectorsOf(view: FileView, call: NodePath): string[] | null {
  const { node } = call;
  if ((!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) || !isAsking(memberName(node.callee))) return null;
  return textsOf(view, node.arguments[0], call);
}
