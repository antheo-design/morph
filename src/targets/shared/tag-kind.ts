import * as t from '@babel/types';
import type { ComponentIR } from '../../ir/model.js';
import type { WebContext } from './module.js';

/** What a variable used as a tag holds: the name of an element (`'div'`), a component, or either (`ElementType`), from its type or its value. */
export function tagKindOf(comp: ComponentIR, ctx: WebContext, name: string): 'tag' | 'component' | 'either' {
  const kind = ctx.oracle?.tagKind(ctx.sourceFile, comp.name, name) ?? null;
  if (kind) return kind;
  const ofType = (type: t.TSType): 'tag' | 'component' | 'either' => {
    if (t.isTSStringKeyword(type) || (t.isTSLiteralType(type) && t.isStringLiteral(type.literal)) || t.isTSTypeOperator(type)) return 'tag';
    if (t.isTSUnionType(type)) {
      const kinds = new Set(type.types.filter((x) => !t.isTSUndefinedKeyword(x) && !t.isTSNullKeyword(x)).map(ofType));
      return kinds.size === 1 ? [...kinds][0]! : 'either';
    }
    if (!t.isTSTypeReference(type)) return 'component';
    return (t.isIdentifier(type.typeName) ? type.typeName : type.typeName.right).name === 'ElementType' ? 'either' : 'component';
  };
  const type = ctx.oracle?.typeOf(ctx.sourceFile, comp.name, name) ?? null;
  if (type) return ofType(type);
  const prop = comp.props.find((p) => p.local === name);
  if (prop?.type) return ofType(prop.type);
  if (prop?.defaultValue) return t.isStringLiteral(prop.defaultValue) ? 'tag' : 'component';
  // a value built from components (`icons[kind]`, `open ? ChevronUp : ChevronDown`) is a component
  let isComponent = false;
  for (const item of comp.items) if (item.kind === 'derived' && item.names.includes(name)) t.traverseFast(item.init, (x) => void (t.isIdentifier(x) && /^[A-Z]/.test(x.name) && (isComponent = true)));
  return isComponent ? 'component' : 'tag';
}

/** Whether a tag is a value of the component. */
export const isValueTag = (comp: ComponentIR, tag: string): boolean => !!comp.bindings.get(tag) && comp.bindings.get(tag)?.kind !== 'function';
