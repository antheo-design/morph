import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeContext, NativeConversion } from '../plan.js';
import type { FileView } from './file.js';
import { elementKinds, memberName, names } from './nodes.js';

/**
 * What code reads of the elements around one: `list.current.children`, `row.nextElementSibling`. A Grid and a List of the
 * output put boxes of their own around what is in them, which code would find there instead: where one of them is drawn,
 * these are read past those boxes (native-runtime/look-cell).
 */
const KIN = names('children childNodes childElementCount firstElementChild lastElementChild firstChild lastChild nextElementSibling previousElementSibling nextSibling previousSibling parentElement parentNode');

type Member = t.MemberExpression | t.OptionalMemberExpression;
const reads = new WeakMap<NativeContext, Member[]>();

/** Finds them while the types of the source still belong to what is written. */
export function findKin(view: FileView): void {
  const found: Member[] = [];
  reads.set(view.ctx, found);
  if (![...KIN].some((name) => view.ctx.code.includes(name))) return;
  view.program.traverse({
    'MemberExpression|OptionalMemberExpression'(path: NodePath) {
      const { node } = path;
      const name = memberName(node);
      if (!name || !KIN.has(name) || (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !t.isExpression(node.object)) return;
      if (elementKinds(view, node.object, path, name)) found.push(node);
    },
  });
}

/** Has them read past the boxes, where there are any. */
export function applyKin(conversion: NativeConversion): void {
  if (!conversion.hasHelper('look-grid') && !conversion.hasHelper('element-list')) return;
  for (const ctx of conversion.files.values()) {
    const found = new Set<t.Node>(reads.get(ctx));
    if (!found.size) continue;
    t.traverse(ctx.ast, {
      exit(node, ancestors) {
        if (!found.has(node) || (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node))) return;
        const at = ancestors.at(-1);
        if (!at) return;
        const { node: parent, key, index } = at;
        // `row?.children.length`: what follows is asked of an answer that may not be there
        if (t.isOptionalMemberExpression(node) && (t.isOptionalMemberExpression(parent) || t.isOptionalCallExpression(parent)) && (key === 'object' || key === 'callee')) parent.optional = true;
        const call = t.callExpression(t.identifier(ctx.helper('look-cell', 'kin')), [node.object as t.Expression, t.stringLiteral(memberName(node) ?? '')]);
        const held: unknown = Reflect.get(parent, key);
        if (Array.isArray(held) && index !== undefined) held[index] = call;
        else Reflect.set(parent, key, call);
      },
    });
  }
}
