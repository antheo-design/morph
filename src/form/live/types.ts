import * as t from '@babel/types';
import { childrenOf } from '../scope.js';
import type { ProjectFiles } from './files.js';
import { keyOf } from './tree.js';

/** A type together with the file its names belong to, and what the type parameters around it stand for. */
export interface Typed {
  type: t.TSType;
  file: string;
  given?: ReadonlyMap<string, Typed>;
}

export interface Member {
  name: string;
  /** null for a member written without a type */
  type: Typed | null;
  optional: boolean;
  node: t.Node;
}

/** The members of an object type, and what could not be looked into (types of packages, computed names). */
export interface Members {
  members: Map<string, Member>;
  /** the call signatures of a type that is a function (`defineEmits<{ (e: 'change'): void }>`) */
  calls: { params: t.TSFunctionType['parameters']; file: string; node: t.Node }[];
  /** one entry for each part whose members are not known, in words for a message */
  open: { what: string; from: string | null; node: t.Node }[];
}

/** `Ref<T>`: the types between the angle brackets. */
export function typeArgumentsOf(type: t.TSType | null): t.TSType[] {
  if (!t.isTSTypeReference(type)) return [];
  return (type.typeParameters ?? (type as { typeArguments?: t.TSTypeParameterInstantiation }).typeArguments)?.params ?? [];
}

/** `ref<T>()`: T. */
export function typeArgument(call: t.CallExpression): t.TSType | null {
  const given = call.typeParameters ?? (call as { typeArguments?: t.TSTypeParameterInstantiation | null }).typeArguments;
  return t.isTSTypeParameterInstantiation(given) ? (given.params[0] ?? null) : null;
}

/** Types of the language and the page, which have no refs in them but the ones given to them. */
const PLAIN_TYPES =
  /^(?:Array|ReadonlyArray|Record|Map|Set|ReadonlyMap|ReadonlySet|WeakMap|WeakSet|Partial|Required|Readonly|Pick|Omit|Exclude|Extract|NonNullable|Promise|PromiseLike|Awaited|Date|RegExp|Error|Function|Iterable|Iterator|File|FileList|Blob|FormData|URL|AbortController|AbortSignal|Window|Document|Node|Element|EventTarget|CSSStyleDeclaration|(?:HTML|SVG|MathML|DOM)\w*|\w*(?:Event|Observer|EventListener))$/;

/** Whether a type nobody declares is one of the language or the page. */
export const isPlainType = (name: string): boolean => PLAIN_TYPES.test(name);

/** Whether every name in a type is known here, so that a ref in it would be seen. `own`: its type parameters. */
export function isTold({ type, file }: Typed, files: ProjectFiles, own: ReadonlySet<string> = new Set(), depth = 0): boolean {
  let told = depth < 8;
  const named = (name: string): boolean => {
    if (own.has(name)) return true;
    const found = typeNamed(name, file, files);
    if (!found) return PLAIN_TYPES.test(name);
    if ('from' in found) return found.from === 'vue' || found.from === 'svelte';
    const { node } = found;
    const params = new Set((node.typeParameters?.params ?? []).map(paramName));
    const parts = t.isTSTypeAliasDeclaration(node) ? [node.typeAnnotation] : [t.tsTypeLiteral(node.body.body), ...(node.extends ?? []).map((x) => (t.isIdentifier(x.expression) ? t.tsTypeReference(x.expression) : t.tsUnknownKeyword()))];
    return parts.every((part) => isTold({ type: part, file: found.file }, files, params, depth + 1));
  };
  const visit = (n: t.Node): void => {
    if (!told) return;
    if (t.isTSAnyKeyword(n) || t.isTSUnknownKeyword(n) || t.isTSTypeQuery(n) || t.isTSImportType(n)) told = false;
    // what a function takes and gives is asked when it is called
    else if (t.isTSFunctionType(n) || t.isTSMethodSignature(n)) return;
    else if (t.isTSTypeReference(n) && !(t.isIdentifier(n.typeName) && named(n.typeName.name))) told = false;
    else childrenOf(n).forEach(visit);
  };
  visit(type);
  return told;
}

/** `extends /* @vue-ignore *\/ ButtonHTMLAttributes`: the types of a component's props that Vue leaves out, so those stay attributes. */
const isIgnored = (n: t.Node): boolean => n.leadingComments?.some((c) => c.value.includes('@vue-ignore')) === true;

/**
 * Finds the members of an object type through names, `extends`, `&` and the usual helpers (`Omit`, `Partial`).
 * `asProps`: as Vue finds a component's props in it.
 */
export function membersOfType(typed: Typed, files: ProjectFiles, depth = 0, asProps = false): Members {
  const none = (what: string, from: string | null = null): Members => ({ members: new Map(), calls: [], open: [{ what, from, node: typed.type }] });
  if (depth > 20) return none('a type that refers to itself');
  const { type, file, given } = typed;
  if (asProps && isIgnored(type)) return { members: new Map(), calls: [], open: [] };
  const go = (inner: t.TSType): Members => membersOfType({ type: inner, file, given }, files, depth + 1, asProps);
  switch (type.type) {
    case 'TSParenthesizedType':
      return go(type.typeAnnotation);
    case 'TSTypeLiteral':
      return fromBody(type.members, file, given);
    case 'TSFunctionType':
      return { members: new Map(), calls: [{ params: type.parameters, file, node: type }], open: [] };
    case 'TSIntersectionType':
      return merge(type.types.map(go));
    case 'TSUnionType': {
      // a member every choice has is there; one that only some have may be missing
      const parts = type.types.map(go);
      const out = merge(parts);
      for (const m of out.members.values()) if (!parts.every((p) => p.members.has(m.name))) out.members.set(m.name, { ...m, optional: true });
      return out;
    }
    case 'TSMappedType': {
      const over = type.typeParameter.constraint;
      const keys = over ? literalsOf({ type: over, file, given }, files) : null;
      if (!keys) return none('a mapped type');
      const members = new Map(keys.map((name): [string, Member] => [name, { name, type: type.typeAnnotation ? { type: type.typeAnnotation, file, given } : null, optional: Boolean(type.optional), node: type }]));
      return { members, calls: [], open: [] };
    }
    case 'TSTypeReference':
      return ofReference(type, typed, files, depth, asProps);
    default:
      return none('a type that is not an object written out');
  }
}

function ofReference(type: t.TSTypeReference, typed: Typed, files: ProjectFiles, depth: number, asProps: boolean): Members {
  const { file, given } = typed;
  const args = (type.typeParameters ?? (type as { typeArguments?: t.TSTypeParameterInstantiation }).typeArguments)?.params ?? [];
  const none = (what: string, from: string | null = null): Members => ({ members: new Map(), calls: [], open: [{ what, from, node: type }] });
  if (!t.isIdentifier(type.typeName)) return none('a type of a namespace');
  const name = type.typeName.name;
  const bound = given?.get(name);
  if (bound) return membersOfType(bound, files, depth + 1, asProps);
  const found = typeNamed(name, file, files);
  if (found && 'node' in found) {
    const params = found.node.typeParameters?.params ?? [];
    const inner = new Map(params.map((p, i): [string, Typed] => [paramName(p), args[i] ? { type: args[i], file, given } : { type: p.default ?? t.tsUnknownKeyword(), file: found.file }]));
    if (t.isTSTypeAliasDeclaration(found.node)) return membersOfType({ type: found.node.typeAnnotation, file: found.file, given: inner }, files, depth + 1, asProps);
    const above = (found.node.extends ?? []).filter((h) => !(asProps && isIgnored(h))).map((h) => {
      const base = t.tsTypeReference(t.isIdentifier(h.expression) ? h.expression : t.identifier('unknown'), h.typeParameters);
      base.loc = h.loc;
      return membersOfType({ type: base, file: found.file, given: inner }, files, depth + 1, asProps);
    });
    return merge([...above, fromBody(found.node.body.body, found.file, inner)]);
  }
  const of = (i: number): Members => (args[i] ? membersOfType({ type: args[i], file, given }, files, depth + 1, asProps) : none(name));
  const keys = (i: number): string[] | null => (args[i] ? literalsOf({ type: args[i], file, given }, files) : null);
  if (!found) {
    switch (name) {
      case 'Readonly':
        return of(0);
      case 'Partial':
      case 'Required': {
        const inner = of(0);
        for (const m of inner.members.values()) inner.members.set(m.name, { ...m, optional: name === 'Partial' });
        return inner;
      }
      case 'Pick':
      case 'Omit': {
        const inner = of(0);
        const picked = keys(1);
        if (!picked) return none(`${name}<> with names that are not written out`);
        const chosen = new Set(picked);
        for (const key of [...inner.members.keys()]) if (chosen.has(key) !== (name === 'Pick')) inner.members.delete(key);
        // what is picked from a type of a package is known by name, and not known further
        if (name === 'Pick' && inner.open.length) {
          for (const key of picked) if (!inner.members.has(key)) inner.members.set(key, { name: key, type: null, optional: true, node: type });
        }
        return inner;
      }
      case 'Record': {
        const names = keys(0);
        if (!names) return none('Record<> with names that are not written out');
        return { members: new Map(names.map((n): [string, Member] => [n, { name: n, type: args[1] ? { type: args[1], file, given } : null, optional: false, node: type }])), calls: [], open: [] };
      }
    }
    return none(name);
  }
  const told = files.packageType(found.from, found.imported);
  return told ? fromBody(told.members, file, given) : none(`${name} from ${found.from}`, found.from);
}

/** The declaration of a type by name: an interface or alias in one of the files, or the package it comes from. */
export function typeNamed(name: string, file: string, files: ProjectFiles): { node: t.TSInterfaceDeclaration | t.TSTypeAliasDeclaration; file: string } | { from: string; imported: string } | null {
  const found = files.find(file, name);
  if (!found) return null;
  if (found.in === 'package') return { from: found.from, imported: found.imported };
  if (!('declared' in found)) return null;
  const { node, file: where } = found.declared;
  return t.isTSInterfaceDeclaration(node) || t.isTSTypeAliasDeclaration(node) ? { node, file: where } : null;
}

export function paramName(p: t.TSTypeParameter): string {
  return typeof p.name === 'string' ? p.name : (p.name as t.Identifier).name;
}

function fromBody(body: t.TSTypeElement[], file: string, given: Typed['given']): Members {
  const out: Members = { members: new Map(), calls: [], open: [] };
  for (const m of body) {
    if (t.isTSPropertySignature(m) || t.isTSMethodSignature(m)) {
      const name = keyOf(m);
      if (name === null) {
        out.open.push({ what: 'a member whose name is computed', from: null, node: m });
        continue;
      }
      const type = t.isTSPropertySignature(m) ? (m.typeAnnotation?.typeAnnotation ?? null) : methodType(m);
      out.members.set(name, { name, type: type ? { type, file, given } : null, optional: Boolean(m.optional), node: m });
    } else if (t.isTSCallSignatureDeclaration(m)) out.calls.push({ params: m.parameters, file, node: m });
    else if (t.isTSIndexSignature(m)) out.open.push({ what: 'an index signature', from: null, node: m });
  }
  return out;
}

function methodType(m: t.TSMethodSignature): t.TSFunctionType {
  const type = t.tsFunctionType(m.typeParameters ?? null, m.parameters, m.typeAnnotation ?? t.tsTypeAnnotation(t.tsVoidKeyword()));
  type.loc = m.loc;
  return type;
}

function merge(parts: Members[]): Members {
  const out: Members = { members: new Map(), calls: [], open: [] };
  for (const p of parts) {
    for (const [name, m] of p.members) out.members.set(name, m);
    out.calls.push(...p.calls);
    out.open.push(...p.open);
  }
  return out;
}

/** The names in a union of literals (`'a' | 'b'`), through aliases and `keyof`; null when it is anything else. */
export function literalsOf(typed: Typed, files: ProjectFiles, depth = 0): string[] | null {
  if (depth > 12) return null;
  const { type, file, given } = typed;
  const go = (inner: t.TSType): string[] | null => literalsOf({ type: inner, file, given }, files, depth + 1);
  switch (type.type) {
    case 'TSParenthesizedType':
      return go(type.typeAnnotation);
    case 'TSLiteralType':
      return t.isStringLiteral(type.literal) || t.isNumericLiteral(type.literal) ? [String(type.literal.value)] : null;
    case 'TSUnionType': {
      const parts = type.types.map(go);
      return parts.every((p) => p !== null) ? parts.flat() : null;
    }
    case 'TSTypeOperator': {
      if (type.operator !== 'keyof') return null;
      const { members, open } = membersOfType({ type: type.typeAnnotation, file, given }, files, depth + 1);
      return open.length ? null : [...members.keys()];
    }
    case 'TSTypeReference': {
      if (!t.isIdentifier(type.typeName)) return null;
      const bound = given?.get(type.typeName.name);
      if (bound) return literalsOf(bound, files, depth + 1);
      const found = typeNamed(type.typeName.name, file, files);
      return found && 'node' in found && t.isTSTypeAliasDeclaration(found.node) ? literalsOf({ type: found.node.typeAnnotation, file: found.file }, files, depth + 1) : null;
    }
    default:
      return null;
  }
}

export function isElementType(type: t.TSType): boolean {
  if (t.isTSUnionType(type)) {
    const some = type.types.filter((x) => !t.isTSUndefinedKeyword(x) && !t.isTSNullKeyword(x));
    return some.length > 0 && some.every(isElementType);
  }
  return t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && /^(?:(?:HTML|SVG|MathML)\w*Element|Element)$/.test(type.typeName.name);
}

/** `() => boolean`: a function type that takes nothing and gives something. */
export function isValueGetter(type: t.TSType): boolean {
  const given = resultType(type);
  return given !== null && !t.isTSVoidKeyword(given) && !t.isTSUnknownKeyword(given) && !t.isTSNeverKeyword(given);
}

/** `() => void`: whoever takes this looks at nothing it gives. */
export function isVoidFunction(type: t.TSType | null): boolean {
  if (t.isTSUnionType(type)) return type.types.some(isVoidFunction) && type.types.every((x) => isVoidFunction(x) || t.isTSUndefinedKeyword(x) || t.isTSNullKeyword(x));
  const fn = t.isTSParenthesizedType(type) ? type.typeAnnotation : type;
  return t.isTSFunctionType(fn) && t.isTSTypeAnnotation(fn.typeAnnotation) && t.isTSVoidKeyword(fn.typeAnnotation.typeAnnotation);
}

export function resultType(type: t.TSType): t.TSType | null {
  const fn = t.isTSParenthesizedType(type) ? type.typeAnnotation : type;
  if (!t.isTSFunctionType(fn) || fn.parameters.length || !t.isTSTypeAnnotation(fn.typeAnnotation)) return null;
  return fn.typeAnnotation.typeAnnotation;
}

/**
 * What the type of a prop that takes markup allows in its place: `Snippet | string | boolean`. One that allows all that
 * React can show is called `ReactNode` in a form (form-types.ts).
 */
export function besideMarkup(type: t.TSType): { any: boolean; boolean: boolean } {
  const all = t.isTSUnionType(type) ? type.types : [type];
  if (all.some((x) => t.isTSTypeReference(x) && t.isIdentifier(x.typeName, { name: 'ReactNode' }))) return { any: true, boolean: true };
  const literal = (x: t.TSType): t.TSLiteralType['literal'] | null => (t.isTSLiteralType(x) ? x.literal : null);
  const boolean = all.some((x) => t.isTSBooleanKeyword(x) || t.isBooleanLiteral(literal(x)));
  return { boolean, any: boolean || all.some((x) => t.isTSStringKeyword(x) || t.isTSNumberKeyword(x) || literal(x) !== null) };
}
