import * as t from '@babel/types';
import type { ModuleIR } from './model.js';

/** A prop named like a callback: `onPick`. */
export const isCallbackKey = (key: string): boolean => /^on[A-Z]/.test(key);

/**
 *     type Pick = (id: string) => void;
 *     function Row({ onPick }: { onPick: Pick }) { … }
 *
 * A callback prop whose type is a name of the same file gets the function that name stands for, so what it takes and gives
 * back is read off the prop, by the component and by every component that renders it. A name of another file, of an
 * interface or with type parameters stays: what is behind it is not said here.
 */
export function nameCallbackTypes(modules: Iterable<ModuleIR>): void {
  for (const mod of modules) {
    const functions = namedFunctions(mod);
    if (!functions.size) continue;
    const written = (type: t.TSType, seen: ReadonlySet<string> = new Set()): t.TSType => {
      if (t.isTSParenthesizedType(type)) return written(type.typeAnnotation, seen);
      if (t.isTSUnionType(type)) {
        const types = type.types.map((x) => written(x, seen));
        return types.some((x, i) => x !== type.types[i]) ? t.tsUnionType(types.flatMap((x) => (t.isTSUnionType(x) ? x.types : [x]))) : type;
      }
      if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName) || type.typeParameters || seen.has(type.typeName.name)) return type;
      const named = functions.get(type.typeName.name);
      return named ? t.cloneNode(written(named, new Set([...seen, type.typeName.name])), true) : type;
    };
    for (const comp of mod.components) {
      if (comp.file !== mod.file) continue;
      for (const [key, d] of comp.declared) if (d.type && isCallbackKey(key)) d.type = written(d.type);
      for (const p of comp.props) if (p.type && isCallbackKey(p.key)) p.type = written(p.type);
    }
  }
}

/** The names a file gives to a type that is a function, or a choice that holds one. */
function namedFunctions(mod: ModuleIR): Map<string, t.TSType> {
  const found = new Map<string, t.TSType>();
  for (const statement of mod.moduleBody) {
    const d = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (t.isTSTypeAliasDeclaration(d) && !d.typeParameters) found.set(d.id.name, d.typeAnnotation);
  }
  const isFunction = (type: t.TSType, seen: ReadonlySet<string>): boolean => {
    if (t.isTSFunctionType(type)) return true;
    if (t.isTSParenthesizedType(type)) return isFunction(type.typeAnnotation, seen);
    if (t.isTSUnionType(type)) return type.types.some((x) => isFunction(x, seen));
    if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName) || seen.has(type.typeName.name)) return false;
    const next = found.get(type.typeName.name);
    return !!next && isFunction(next, new Set([...seen, type.typeName.name]));
  };
  for (const [name, type] of [...found]) if (!isFunction(type, new Set([name]))) found.delete(name);
  return found;
}
