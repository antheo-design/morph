import * as t from '@babel/types';
import { withFormTypes, type TypeWords } from '../../form/live/form-types.js';
import { copy } from '../../form/rename.js';
import type { FormUnit } from '../../form/types.js';
import type { Files } from './files.js';
import type { Gives } from './gives.js';
import { id, propertyName } from '../../form/live/tree.js';
import { reactTypeOf } from './react-types.js';
import { heldType } from './type-meaning.js';
import { isElementType, membersOfType, typeArgumentsOf, type Typed } from '../../form/live/types.js';

/**
 * Where Vue hands on a ref the form hands on what it holds, so `Ref<boolean>` is `boolean`; a ref that holds an element is a
 * box in the form too, `{ current: HTMLElement | null }`.
 */
const WORDS: TypeWords = { react: reactTypeOf, value: valueType, isOwn: (from) => from === 'vue' };

export function withVueTypes(unit: FormUnit, files: Files): void {
  withFormTypes(unit, files, WORDS);
}

/** What a type of Vue that stands for a ref, or for a value around one, is as a type of the value. */
function valueType(name: string, type: t.TSTypeReference): t.TSType | null {
  const [held = t.tsAnyKeyword()] = typeArgumentsOf(type);
  switch (name) {
    case 'Ref':
    case 'ShallowRef':
      return isElementType(held) ? box(held) : held;
    case 'TemplateRef':
      return box(t.tsUnionType([held, t.tsNullKeyword()]));
    case 'ComputedRef':
    case 'WritableComputedRef':
    case 'ModelRef':
    case 'MaybeRef':
    case 'MaybeRefOrGetter':
    case 'ToRef':
    case 'ToRefs':
    case 'UnwrapRef':
    case 'UnwrapNestedRefs':
    case 'ShallowUnwrapRef':
    case 'Reactive':
    case 'ShallowReactive':
    case 'Raw':
    case 'PropType':
      return held;
    case 'DeepReadonly':
      return t.tsTypeReference(id('Readonly'), t.tsTypeParameterInstantiation([held]));
    case 'WatchStopHandle':
    case 'WatchHandle':
      return t.tsFunctionType(null, [], t.tsTypeAnnotation(t.tsVoidKeyword()));
    default:
      return null;
  }
}

/**
 * A type with what the owner really does with an element: `Ref<HTMLElement | null>` is a box in the form, and the element
 * itself where the owner keeps it as state because someone follows it. A ref whose type does not say that it holds an
 * element can be in a box too.
 */
export function asKept(typed: Typed, gives: Gives | null, files: Files): t.TSType {
  if (gives?.is === 'ref') return keptAs(typed.type, gives) ?? typed.type;
  if (gives?.is !== 'object') return typed.type;
  const { members } = membersOfType(typed, files);
  const other = [...gives.members].flatMap(([key, given]) => {
    const member = members.get(key);
    const kept = given.is === 'ref' && member?.type ? keptAs(member.type.type, given) : null;
    if (!kept) return [];
    const signature = t.tsPropertySignature(propertyName(key), t.tsTypeAnnotation(kept));
    signature.optional = member!.optional;
    return [{ key, signature }];
  });
  if (!other.length) return typed.type;
  const names = other.map(({ key }) => t.tsLiteralType(t.stringLiteral(key)));
  const others = t.tsTypeReference(id('Omit'), t.tsTypeParameterInstantiation([copy(typed.type), names.length > 1 ? t.tsUnionType(names) : names[0]!]));
  return t.tsIntersectionType([others, t.tsTypeLiteral(other.map(({ signature }) => signature))]);
}

/** The type of a ref in the form where its own type says something else; null where it says the same. */
function keptAs(type: t.TSType, gives: Extract<Gives, { is: 'ref' }>): t.TSType | null {
  const held = heldType(type);
  if (!held || isElementType(held) === gives.element) return null;
  return gives.element ? box(copy(held)) : copy(held);
}

function box(held: t.TSType): t.TSType {
  return t.tsTypeLiteral([t.tsPropertySignature(id('current'), t.tsTypeAnnotation(held))]);
}
