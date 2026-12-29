import * as t from '@babel/types';
import { isCall, isMember, keyOf, memberKey } from '../../form/live/tree.js';
import { typeArgument } from '../../form/live/types.js';
import { unwrap } from '../../form/scope.js';
import type { AngularNames } from './names.js';
import { innerType } from './setup.js';

/**
 * A value that components hand down to all that are inside them. Angular has a token for it, a signal behind the token, and
 * a value for where nobody provides one:
 *
 *     const TabsContext = new InjectionToken<Signal<Tabs>>('TabsContext', { providedIn: 'root', factory: () => signal(none).asReadonly() });
 *
 * The form has contexts with the same three. A token without a factory fails where nobody provides it, and one that holds
 * something else than a signal never tells of a new value; both are left to the report.
 */
export interface Token {
  type: t.TSType | null;
  fallback: t.Expression;
}

export function tokenOf(node: t.Node | null | undefined, names: AngularNames): Token | null {
  const made = node ? unwrap(node) : null;
  if (!t.isNewExpression(made) || names.api(made.callee) !== 'InjectionToken') return null;
  const [name, options] = made.arguments;
  if (!t.isStringLiteral(name) || made.arguments.length !== 2 || !t.isObjectExpression(options) || options.properties.length !== 2) return null;
  const given = new Map(options.properties.map((p) => (t.isObjectProperty(p) && t.isExpression(p.value) ? [keyOf(p), unwrap(p.value)] : [null, null])));
  const factory = given.get('factory');
  if (!t.isStringLiteral(given.get('providedIn'), { value: 'root' }) || !t.isArrowFunctionExpression(factory) || factory.params.length || !t.isExpression(factory.body)) return null;
  let first = unwrap(factory.body);
  if (isCall(first) && !first.arguments.length && isMember(first.callee) && memberKey(first.callee) === 'asReadonly') first = unwrap(first.callee.object);
  if (!t.isCallExpression(first) || names.api(first.callee) !== 'signal' || first.arguments.length !== 1) return null;
  const [fallback] = first.arguments;
  if (!t.isExpression(fallback)) return null;
  return { type: typeArgument(first) ?? innerType(t.isTSTypeParameterInstantiation(made.typeParameters) ? (made.typeParameters.params[0] ?? null) : null), fallback };
}

/** `providers: [{ provide: TabsContext, useFactory: () => inject(Tabs).tabsContextValue }]`: the member of the class itself whose signal is provided. */
export function providedBy(entry: t.Node | null, self: string, names: AngularNames): { token: t.Identifier; member: string } | null {
  if (!t.isObjectExpression(entry) || entry.properties.length !== 2) return null;
  const given = new Map(entry.properties.map((p) => (t.isObjectProperty(p) && t.isExpression(p.value) ? [keyOf(p), unwrap(p.value)] : [null, null])));
  const [token, factory] = [given.get('provide'), given.get('useFactory')];
  if (!t.isIdentifier(token) || !t.isArrowFunctionExpression(factory) || factory.params.length) return null;
  const from = t.isExpression(factory.body) ? unwrap(factory.body) : null;
  if (!isMember(from)) return null;
  const asked = unwrap(from.object);
  const member = memberKey(from);
  const isSelf = t.isCallExpression(asked) && names.api(asked.callee) === 'inject' && asked.arguments.length === 1 && t.isIdentifier(asked.arguments[0], { name: self });
  return isSelf && member ? { token, member } : null;
}
