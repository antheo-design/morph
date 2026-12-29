import * as t from '@babel/types';
import { childrenOf } from '../../form/scope.js';
import type { Files } from './files.js';
import type { Cell, Key, Meaning } from '../../form/live/meaning.js';
import { isElementType, membersOfType, typeArgumentsOf, typeNamed, type Typed } from '../../form/live/types.js';

/** The meaning of a value by its type: `Ref<T>` is a ref, an object type with refs in it is known by its members. */
export function meaningOfType(cell: Cell, type: Typed, files: Files, path: Key[], depth = 0): Meaning | null {
  if (depth > 3) return null;
  const { type: written } = type;
  if (t.isTSParenthesizedType(written)) return meaningOfType(cell, { ...type, type: written.typeAnnotation }, files, path, depth);
  if (t.isTSUnionType(written)) {
    const some = written.types.filter((x) => !t.isTSUndefinedKeyword(x) && !t.isTSNullKeyword(x));
    return some.length === 1 ? meaningOfType(cell, { ...type, type: some[0]! }, files, path, depth) : null;
  }
  if (t.isTSTypeReference(written) && t.isIdentifier(written.typeName)) {
    const { name } = written.typeName;
    const found = typeNamed(name, type.file, files);
    const vue = found && 'from' in found && found.from === 'vue' ? found.imported : null;
    const [inner] = typeArgumentsOf(written);
    if (vue && /^(?:Ref|ShallowRef|WritableComputedRef|ModelRef|ComputedRef|TemplateRef|MaybeRef|MaybeRefOrGetter|MaybeComputedElementRef)$/.test(vue)) {
      const holds = vue === 'TemplateRef' || (inner !== undefined && isElementType(inner));
      // a computed that finds an element is worked out like any other
      const element = holds && vue !== 'ComputedRef';
      const still = vue === 'ComputedRef' || vue.startsWith('Maybe');
      return {
        is: 'ref',
        cell: {
          ...cell,
          ...(element ? { kind: 'element', ...(path.length ? { within: path.filter((k) => typeof k === 'string') } : {}) } : holds ? { element: path.length } : {}),
          ...(vue.startsWith('Maybe') ? { either: true } : {}),
          ...(inner ? { holding: { ...type, type: inner } } : {}),
          write: still ? { by: 'nobody', why: 'its type says that it can only be read' } : cell.write,
        },
        path: element ? [] : path,
      };
    }
    if (found && 'from' in found) return null;
    // TypeScript's own `Readonly`, when no file has a type of that name
    if (!found && name === 'Readonly' && inner) {
      const held = meaningOfType(cell, { ...type, type: inner }, files, path, depth);
      return held?.is === 'ref' ? { ...held, cell: { ...held.cell, write: { by: 'nobody', why: 'its type says that it can only be read' } } } : held;
    }
  }
  const { members, open } = membersOfType(type, files);
  if (!members.size || open.length) return null;
  const out = new Map<string, Meaning>();
  let refs = false;
  for (const [key, m] of members) {
    const inner = m.type ? meaningOfType(cell, m.type, files, [...path, key], depth + 1) : null;
    if (inner) refs = true;
    out.set(key, inner ?? { is: 'place', cell, path: [...path, key] });
  }
  return refs ? { is: 'object', what: cell.name, members: out, ...(path.length ? {} : { whole: cell.name }) } : null;
}

/** `MaybeRefOrGetter<T>`, possibly missing */
export function takesGetters({ type, file }: Typed, files: Files): boolean {
  if (t.isTSUnionType(type)) return type.types.some((x) => takesGetters({ type: x, file }, files));
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName)) return false;
  const found = typeNamed(type.typeName.name, file, files);
  return found !== null && 'from' in found && found.from === 'vue' && found.imported === 'MaybeRefOrGetter';
}

/** `MaybeRef<T>`, `MaybeRefOrGetter<T>`: T. */
export function maybeRef({ type, file }: Typed, files: Files): Typed | null {
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName)) return null;
  const found = typeNamed(type.typeName.name, file, files);
  const [inner] = typeArgumentsOf(type);
  return found !== null && 'from' in found && found.from === 'vue' && /^MaybeRef(?:OrGetter)?$/.test(found.imported) && inner ? { type: inner, file } : null;
}

/** What a ref of this type holds: `boolean` for `Ref<boolean>`. Null when the type is no ref written out. */
export function heldType(type: t.TSType | null): t.TSType | null {
  if (t.isTSParenthesizedType(type)) return heldType(type.typeAnnotation);
  if (t.isTSUnionType(type)) {
    const some = type.types.filter((x) => !t.isTSUndefinedKeyword(x) && !t.isTSNullKeyword(x));
    return some.length === 1 ? heldType(some[0]!) : null;
  }
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName) || !/Ref$/.test(type.typeName.name)) return null;
  const [held = null] = typeArgumentsOf(type);
  return held && type.typeName.name === 'TemplateRef' ? t.tsUnionType([held, t.tsNullKeyword()]) : held;
}

/** Whether a type leaves open how a ref in it is kept: an element is in a box with one owner and state with another. */
export function leavesOpen(typed: Typed | null, files: Files): boolean {
  if (!typed) return true;
  const seen = new Set<t.Node>();
  const visit = (n: t.Node, file: string): boolean => {
    // what a function takes and gives is asked when it is called
    if (seen.has(n) || t.isTSFunctionType(n) || t.isTSMethodSignature(n)) return false;
    seen.add(n);
    if (t.isTSTypeReference(n) && t.isIdentifier(n.typeName)) {
      const found = typeNamed(n.typeName.name, file, files);
      const vue = found && 'from' in found && found.from === 'vue' ? found.imported : '';
      const [held] = typeArgumentsOf(n);
      if (/^(?:TemplateRef|MaybeRef|MaybeRefOrGetter|MaybeComputedElementRef)$/.test(vue) || (/^(?:Shallow)?Ref$/.test(vue) && (!held || mayBeElement(held)))) return true;
      if (found && 'node' in found && visit(found.node, found.file)) return true;
    }
    return childrenOf(n).some((child) => visit(child, file));
  };
  return visit(typed.type, typed.file);
}

/** Whether a type can be that of an element: one it says, or one with a name that is not looked up here. */
function mayBeElement(type: t.TSType): boolean {
  if (t.isTSUnionType(type)) return type.types.some(mayBeElement);
  return t.isTSAnyKeyword(type) || t.isTSUnknownKeyword(type) || (t.isTSTypeReference(type) && !(t.isIdentifier(type.typeName) && /^(?:(?:Readonly)?(?:Array|Set|Map)|Record|Date)$/.test(type.typeName.name)));
}
