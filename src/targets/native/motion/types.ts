import * as t from '@babel/types';
import { viewOf } from '../elements/file.js';
import { attributesOf } from '../elements/types.js';
import type { NativeContext } from '../plan.js';
import { motionName } from './values.js';

/** `HTMLMotionProps<'button'>`: the attributes of a button here, with Motion's props. */
export function applyTypes(ctx: NativeContext): void {
  const { program } = viewOf(ctx);
  const written = (name: t.TSEntityName | t.Expression, args: readonly t.TSType[] | undefined): t.TSTypeReference | null => {
    if (!t.isIdentifier(name) || !/^(?:HTML|SVG)MotionProps$/.test(motionName(name.name, program.scope) ?? '')) return null;
    const [tag] = args ?? [];
    const attributes = attributesOf(t.isTSLiteralType(tag) && t.isStringLiteral(tag.literal) ? tag.literal.value : 'div');
    const own = ctx.helper(attributes.from.replace(/^helper:/, ''), attributes.name, { type: true });
    return t.tsTypeReference(t.identifier(ctx.helper('motion-types', 'WithMotion', { type: true })), t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(own))]));
  };
  program.traverse({
    TSTypeReference(path) {
      const next = written(path.node.typeName, path.node.typeParameters?.params);
      if (next) path.replaceWith(next);
    },
    TSInterfaceDeclaration(path) {
      for (const base of path.node.extends ?? []) {
        const next = written(base.expression, base.typeParameters?.params);
        if (!next) continue;
        base.expression = next.typeName;
        base.typeParameters = next.typeParameters ?? null;
      }
    },
  });
}
