import * as t from '@babel/types';
import { traverse } from '../../analyzer/parse.js';
import type { ScriptItem } from '../../ir/model.js';

type Reducer = Extract<ScriptItem, { kind: 'reducer' }>;

/** What a reducer holds and what it is sent, as far as its author wrote it. */
export function reducerTypes({ reducer, declared }: Reducer): { action: t.TSType | null; state: t.TSType | null; sent: 'always' | 'maybe' | 'never' } {
  const fn = declared ?? (t.isArrowFunctionExpression(reducer) || t.isFunctionExpression(reducer) ? reducer : null);
  // `history<string>`: what the generic function's own type names stand for here
  const given = t.isTSInstantiationExpression(reducer) ? reducer.typeParameters?.params : undefined;
  const generics = t.isTSTypeParameterDeclaration(fn?.typeParameters) ? fn.typeParameters.params : [];
  const known = new Map(generics.flatMap((p, i) => (given?.[i] ? [[p.name, given[i]] as const] : [])));
  const written = (i: number): t.TSType | null => {
    const param = known.size === generics.length ? fn?.params[i] : null;
    const of = t.isAssignmentPattern(param) ? param.left : param;
    const type = t.isIdentifier(of) || t.isObjectPattern(of) || t.isArrayPattern(of) ? of.typeAnnotation : null;
    return t.isTSTypeAnnotation(type) ? withTypes(t.cloneNode(type.typeAnnotation, true), known) : null;
  };
  // of a reducer known by its name alone: what its parameters are
  const inferred = (i: number): t.TSType | null => {
    if (!t.isIdentifier(reducer) || fn?.typeParameters) return null;
    const parameters = t.tsTypeReference(t.identifier('Parameters'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(reducer.name))]));
    return t.tsIndexedAccessType(parameters, t.tsLiteralType(t.numericLiteral(i)));
  };
  const second = fn?.params[1];
  const sent = !fn || t.isRestElement(fn.params[0]) ? 'always' : !second ? 'never' : t.isAssignmentPattern(second) || t.isRestElement(second) || (t.isIdentifier(second) && second.optional) ? 'maybe' : 'always';
  return { action: sent === 'never' ? null : (written(1) ?? inferred(1)), state: written(0) ?? inferred(0), sent };
}

/** A type with the names of type parameters replaced by the types they stand for. */
function withTypes(type: t.TSType, known: ReadonlyMap<string, t.TSType>): t.TSType {
  if (!known.size) return type;
  const holder = t.tsTypeAliasDeclaration(t.identifier('_'), null, type);
  traverse(t.file(t.program([holder])), {
    TSTypeReference(path) {
      const is = t.isIdentifier(path.node.typeName) ? known.get(path.node.typeName.name) : undefined;
      if (!is) return;
      path.replaceWith(t.cloneNode(is, true));
      path.skip();
    },
  });
  return holder.typeAnnotation;
}

/** `action`, the parameter of the function that sends to the reducer: none for a reducer that takes the state alone. */
export function dispatchParams({ action, sent }: ReturnType<typeof reducerTypes>): t.Identifier[] {
  if (sent === 'never') return [];
  const param = t.identifier('action');
  if (sent === 'maybe') param.optional = true;
  if (action) param.typeAnnotation = t.tsTypeAnnotation(action);
  return [param];
}

/** What the reducer is called with. */
export function reducerArguments(held: t.Expression, { sent }: ReturnType<typeof reducerTypes>): t.Expression[] {
  return sent === 'never' ? [held] : [held, t.identifier('action')];
}
