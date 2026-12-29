import * as t from '@babel/types';
import type { FormUnit } from '../types.js';
import { pathTo, type ProjectFiles } from './files.js';
import { argumentsOf, isShown, memberName, type ReactType } from './react-types.js';
import { id } from './tree.js';
import { isPlainType, paramName, typeNamed } from './types.js';

/** What a framework's own types stand for in the form. */
export interface TypeWords {
  /** what React calls the type by this name, or null */
  react(imported: string): ReactType | null;
  /** the type of the value the form has in its place (`Ref<T>` is T), or null */
  value(imported: string, type: t.TSTypeReference): t.TSType | null;
  /** whether a package holds the framework's types */
  isOwn(from: string): boolean;
}

/**
 * Types written for a framework, said of the form's values. Lists of attributes and what can be shown are React's
 * (react-types.ts); other types of the framework keep their names. The form has them as imports of types, and so it has the
 * names in a type that was found in another file.
 */
export function withFormTypes(unit: FormUnit, files: ProjectFiles, words: TypeWords): void {
  const named = new Map<string, Named | null>();
  const nameOf = (name: string): Named | null => {
    if (!named.has(name)) named.set(name, lookUp(name, unit.file, files));
    return named.get(name)!;
  };
  const used = new Set<string>();
  const own = new Set(unit.imports.map((i) => i.local));
  const react = new Set<string>();
  /** What React calls a type of the framework; null for one that only the framework has, and where this file uses the name for something else. */
  const inReact = (name: string): ReactType | null => {
    const found = nameOf(name);
    const same = found && words.isOwn(found.from) ? words.react(found.imported) : null;
    if (!same) return null;
    const here = typeNamed(same.name, unit.file, files);
    return (!here || ('from' in here && words.isOwn(here.from))) && !unit.imports.some((i) => i.local === same.name) ? same : null;
  };
  const imported = ({ name }: ReactType): t.Identifier => {
    react.add(name);
    return id(name);
  };

  /** The same type with its refs replaced; the one given stays as it is, it can be another file's. */
  const typeOf = <N extends t.Node>(node: N): N | t.TSType => {
    if (t.isTSTypeReference(node) && t.isIdentifier(node.typeName)) {
      const found = nameOf(node.typeName.name);
      const value = found && words.isOwn(found.from) ? words.value(found.imported, node) : null;
      if (value) return typeOf(value);
      const same = inReact(node.typeName.name);
      if (same) return t.tsTypeReference(imported(same), argumentsOf(same));
    }
    if (t.isTSExpressionWithTypeArguments(node) && t.isIdentifier(node.expression)) {
      const same = inReact(node.expression.name);
      if (same) return t.tsExpressionWithTypeArguments(imported(same), argumentsOf(same)) as t.Node as N;
    }
    if (t.isTSIndexedAccessType(node) && t.isTSTypeReference(node.objectType) && t.isIdentifier(node.objectType.typeName) && inReact(node.objectType.typeName.name)?.of) {
      return t.tsIndexedAccessType(typeOf(node.objectType) as t.TSType, memberName(node.indexType));
    }
    if (t.isTSUnionType(node) && isShown(node, (name) => /^(?:ReactNode|ElementType)$/.test(inReact(name)?.name ?? ''))) return t.tsTypeReference(imported({ name: 'ReactNode', of: null }));
    if (t.isTSTypeParameter(node)) own.add(paramName(node));
    if ((t.isTSInterfaceDeclaration(node) || t.isTSTypeAliasDeclaration(node)) && node.id) own.add(node.id.name);
    const name = t.isTSTypeReference(node) ? node.typeName : t.isTSExpressionWithTypeArguments(node) ? node.expression : null;
    if (t.isIdentifier(name)) used.add(name.name);
    let made: Record<string, unknown> | null = null;
    for (const key of Object.keys(node)) {
      const inner = (node as unknown as Record<string, unknown>)[key];
      const next = Array.isArray(inner) ? inner.map((x) => (isNode(x) ? typeOf(x) : x)) : isNode(inner) ? typeOf(inner) : inner;
      const same = Array.isArray(inner) ? inner.every((x, i) => x === (next as unknown[])[i]) : inner === next;
      if (!same) (made ??= { ...node } as unknown as Record<string, unknown>)[key] = next;
    }
    return (made as unknown as N | null) ?? node;
  };

  const seen = new Set<object>();
  const visit = (holder: object): void => {
    if (seen.has(holder) || holder instanceof Map) return;
    seen.add(holder);
    for (const [key, value] of Object.entries(holder)) {
      if (!value || typeof value !== 'object' || key === 'loc' || key.endsWith('Comments')) continue;
      if (isNode(value) && isTypeSyntax(value)) (holder as Record<string, unknown>)[key] = typeOf(value);
      else visit(value as object);
    }
  };
  visit([unit.types, unit.contexts, unit.module, unit.hooks, unit.components]);

  for (const s of [...unit.module, ...unit.types]) {
    const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if ((t.isClassDeclaration(inner) || t.isTSEnumDeclaration(inner)) && inner.id) own.add(inner.id.name);
  }
  for (const name of react) unit.imports.push({ from: 'react', imported: name, local: name, typeOnly: true });
  for (const name of used) {
    const found = own.has(name) ? null : nameOf(name);
    if (found) unit.imports.push({ from: found.from, imported: found.imported, local: name, typeOnly: true });
  }
}

/** Where a type comes from that this file does not declare. */
interface Named {
  from: string;
  imported: string;
}

function lookUp(name: string, file: string, files: ProjectFiles): Named | null {
  const here = typeNamed(name, file, files);
  if (here) return 'from' in here ? here : here.file === file ? null : { from: pathTo(file, here.file), imported: here.node.id.name };
  if (isPlainType(name)) return null;
  // in a type that was found in another file (a prop of an interface there)
  const there = files.paths.flatMap((path) => {
    const found = path === file ? null : typeNamed(name, path, files);
    return found ? [found] : [];
  });
  const [first] = there;
  if (!first) return null;
  if ('from' in first) return there.every((x) => 'from' in x && x.from === first.from && x.imported === first.imported) ? first : null;
  const exported = files.exported(first.file, name);
  const alone = there.every((x) => 'node' in x && x.node === first.node) && exported?.in === 'files' && 'declared' in exported && exported.declared.node === first.node;
  return alone ? { from: pathTo(file, first.file), imported: name } : null;
}

function isNode(x: unknown): x is t.Node {
  return x !== null && typeof x === 'object' && 'type' in x && typeof x.type === 'string' && x.type in t.VISITOR_KEYS;
}

/** A type, or a piece of code that has only types in it. */
function isTypeSyntax(n: t.Node): boolean {
  return t.isTSType(n) || t.isTSTypeAnnotation(n) || t.isTSTypeParameterInstantiation(n) || t.isTSTypeParameterDeclaration(n) || t.isTSInterfaceDeclaration(n) || t.isTSTypeAliasDeclaration(n);
}
