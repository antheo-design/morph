import * as t from '@babel/types';
import { freeNames } from '../../form/rename.js';
import { codeKey } from '../../form/same.js';
import { declaringScope, inScope, unwrap, type Scope } from '../../form/scope.js';
import type { FormUnit } from '../../form/types.js';
import { walkCode, walkUnit } from '../../form/walk.js';
import type { Composables } from './composables.js';
import type { Declared } from './files.js';
import { capitalize } from './names.js';
import type { Report } from './report.js';
import type { Site } from './site.js';
import { called, isFunc, isMember, isUndefined, memberKey, standsAt } from '../../form/live/tree.js';
import type { Typed } from '../../form/live/types.js';

export interface ContextKey {
  /** the context's name in the form */
  name: string;
  /** a name for its value when the code gives none */
  value: string;
  type: Typed | null;
}

/** The context a plain text finds: `'tab-list'` is `TabListContext`. */
export function textContext(text: string): ContextKey | null {
  const words = text.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const base = words.map((w, i) => (i ? capitalize(w) : w)).join('');
  return base ? { name: `${capitalize(base)}Context`, value: base, type: null } : null;
}

/** The text a key is, written there or held by a constant of the files; null for a symbol and anything else. */
export function textOfKey(key: t.Expression, s: Pick<Site, 'files' | 'file'>): string | null {
  const node = unwrap(key);
  if (t.isStringLiteral(node)) return node.value;
  if (!t.isIdentifier(node)) return null;
  const found = s.files.find(s.file, node.name);
  const init = found?.in === 'files' && 'declared' in found && t.isVariableDeclarator(found.declared.node) ? found.declared.node.init : null;
  const value = init && unwrap(init);
  return t.isStringLiteral(value) ? value.value : null;
}

/**
 * The context an injection key is: `TabsKey`, declared as a symbol, or a plain text (`'tabs'`). A symbol made in a
 * `<script setup>` is another one in each component, so nobody else can ask by it and it is no context.
 */
export function contextOf(key: t.Expression, s: Pick<Site, 'files' | 'file'>): ContextKey | null {
  const node = unwrap(key);
  const text = textOfKey(node, s);
  if (text !== null) return textContext(text);
  if (!t.isIdentifier(node)) return null;
  const found = s.files.find(s.file, node.name);
  if (!found || found.in !== 'files' || !('declared' in found) || !t.isVariableDeclarator(found.declared.node)) return null;
  const { node: declarator } = found.declared;
  if (s.files.setup(found.declared.file).some((x) => t.isVariableDeclaration(x) && x.declarations.includes(declarator))) return null;
  const { id: declared, init } = declarator;
  const type = t.isIdentifier(declared) && t.isTSTypeAnnotation(declared.typeAnnotation) ? declared.typeAnnotation.typeAnnotation : t.isTSAsExpression(init) ? init.typeAnnotation : null;
  const [inner] = t.isTSTypeReference(type) ? ((type.typeParameters ?? (type as { typeArguments?: t.TSTypeParameterInstantiation }).typeArguments)?.params ?? []) : [];
  const base = node.name.replace(/(?:Injection)?Key$/, '').replace(/Context$/, '') || node.name;
  return { name: node.name, value: base.charAt(0).toLowerCase() + base.slice(1), type: inner ? { type: inner, file: found.declared.file } : null };
}

/**
 * The value `inject(key, value)` falls back to where nobody provides one. The form has that once, with the context, so
 * it is given only when every `inject` of the key in the files agrees on it, and it means the same in the key's own file.
 */
export function sharedFallback(key: string, file: string, composables: Composables): t.Expression | null {
  const { files } = composables;
  const declared = declarationOf(key, file, composables);
  if (!declared) return null;
  const known = new Map<string, t.Expression | null>();
  for (const path of files.paths) {
    const names = composables.vueNames(path);
    for (const s of files.statements(path)) {
      walkCode(s, {
        enter(n, { scope }) {
          if (!t.isCallExpression(n) || names.of(n.callee) !== 'inject') return;
          const given = n.arguments[0];
          if (!t.isIdentifier(given) || declarationOf(given.name, path, composables)?.node !== declared.node) return;
          const value = fallbackOf(n);
          const same = value && [...freeNames(value)].every((name) => {
            const [here, there] = [declarationOf(name, path, composables), declarationOf(name, declared.file, composables)];
            return !inScope(scope, name) && here?.node === there?.node && (here !== null || !names.declared.has(name));
          });
          known.set(value ? `${same ? '' : `${path} `}${codeKey(value)}` : '', value && same ? value : null);
        },
      });
    }
  }
  const [only] = known.values();
  // a copy from another reading of the files has places that mean nothing in this one
  return known.size === 1 && only ? t.cloneNode(only, true, true) : null;
}

/** Whether some file provides or injects by this constant: a symbol without a type is a key only by its use. */
export function isInjectionKey(key: string, file: string, composables: Composables): boolean {
  const { files } = composables;
  const declared = declarationOf(key, file, composables);
  let found = false;
  for (const path of declared ? files.paths : []) {
    const names = composables.vueNames(path);
    for (const s of files.statements(path)) {
      t.traverseFast(s, (n) => {
        if (found || !t.isCallExpression(n) || !/^(?:provide|inject)$/.test(names.of(n.callee) ?? '')) return;
        const [given] = n.arguments;
        found = t.isIdentifier(given) && declarationOf(given.name, path, composables)?.node === declared!.node;
      });
    }
  }
  return found;
}

/** The value a call of `inject` falls back to: written there, or what the factory gives; null for none, which is undefined. A ref stands for what it holds. */
export function fallbackOf(call: t.CallExpression): t.Expression | null {
  const [, second, factory] = call.arguments;
  if (!t.isExpression(second)) return null;
  const node = unwrap(second);
  const value = t.isBooleanLiteral(factory, { value: true }) && isFunc(node) ? unwrap(called(node)) : node;
  if (isUndefined(value)) return null;
  if (!t.isCallExpression(value) || !t.isIdentifier(value.callee) || !/^(?:shallowRef|ref|readonly|computed)$/.test(value.callee.name)) return value;
  const [held] = value.arguments;
  if (!t.isExpression(held)) return null;
  return isFunc(held) && value.callee.name === 'computed' ? called(held) : held;
}

/**
 * An injection key is the context itself in the form, and no symbol. What code asks of the symbol besides is its text, as
 * in `throw new Error(\`${key.toString()} not found\`)`; that text is put there. Anything else is reported.
 */
export function withoutKeys(unit: FormUnit, composables: Composables, report: Report): void {
  const textOf = new Map<string, string | null | undefined>();
  /** the text of the symbol a name holds; null for one worked out, undefined for a name that is no key */
  const symbol = (name: string): string | null | undefined => {
    if (!textOf.has(name)) {
      const node = declarationOf(name, unit.file, composables)?.node;
      const init = t.isVariableDeclarator(node) && node.init ? unwrap(node.init) : null;
      const isSymbol = t.isCallExpression(init) && t.isIdentifier(init.callee, { name: 'Symbol' });
      const [given] = isSymbol ? init.arguments : [];
      const isKey = isSymbol && (contextTyped(node as t.VariableDeclarator) || isInjectionKey(name, unit.file, composables));
      textOf.set(name, isKey ? (given ? (t.isStringLiteral(given) ? given.value : null) : '') : undefined);
    }
    return textOf.get(name);
  };
  const keyAt = (node: t.Node | undefined, scope: Scope): string | null => {
    const text = t.isIdentifier(node) && !isInner(scope, node.name) ? symbol(node.name) : undefined;
    return text ?? null;
  };
  walkUnit(unit, {
    enter(n, place) {
      const callee = t.isCallExpression(n) ? n.callee : null;
      const asked = isMember(callee) && memberKey(callee) === 'toString' ? callee.object : t.isIdentifier(callee, { name: 'String' }) && t.isCallExpression(n) ? n.arguments[0] : undefined;
      const text = keyAt(asked, place.scope);
      if (text !== null) place.replace(standsAt(t.stringLiteral(`Symbol(${text})`), n));
      else if (isMember(n) && memberKey(n) === 'description' && keyAt(n.object, place.scope) !== null) place.replace(standsAt(t.stringLiteral(keyAt(n.object, place.scope)!), n));
      else return undefined;
      report.leftOut(n);
      return undefined;
    },
    name(n, place) {
      if (place.role === 'declare' || isInner(place.scope, n.name) || symbol(n.name) === undefined) return;
      report.loseAll('vue-key-as-value', `${n.name} is a key for provide and inject, and it is used here as a value; the form has contexts, which have no such value.`, n);
    },
  });
}

/** Whether a name is declared further in than the top of the file. */
const isInner = (scope: Scope, name: string): boolean => (declaringScope(scope, name)?.parent ?? null) !== null;

/** `InjectionKey<T>`, written beside the name or behind the value */
export function contextTyped(d: t.VariableDeclarator): boolean {
  const type = t.isIdentifier(d.id) && t.isTSTypeAnnotation(d.id.typeAnnotation) ? d.id.typeAnnotation.typeAnnotation : t.isTSAsExpression(d.init) ? d.init.typeAnnotation : null;
  return t.isTSTypeReference(type) && t.isIdentifier(type.typeName, { name: 'InjectionKey' });
}

function declarationOf(name: string, file: string, { files }: Composables): Declared | null {
  const found = files.find(file, name);
  return found?.in === 'files' && 'declared' in found ? found.declared : null;
}
