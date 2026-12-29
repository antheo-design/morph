import * as t from '@babel/types';
import { unwrap } from '../../form/scope.js';
import { pathOf, type Imports } from './imports.js';

/** The hook a call calls: React's own by its export name, any other by the name it is written with. Null when it is no hook. */
export function hookOf(node: t.Node | null | undefined, imports: Imports): { react: string | null; name: string } | null {
  if (!node || !t.isCallExpression(node) || t.isV8IntrinsicIdentifier(node.callee)) return null;
  const callee = unwrap(node.callee as t.Expression);
  const react = imports.react(callee);
  if (react) return react === 'use' || isHookName(react) ? { react, name: react } : null;
  const path = pathOf(callee) ?? [];
  const [root = ''] = path;
  const name = path[path.length - 1] ?? '';
  // a method is a hook on something imported or a namespace (`trpc.user.useQuery`), not on a value (`gl.useProgram`)
  if (!isHookName(name) || (path.length > 1 && !/^[A-Z]/.test(root) && !imports.get(root))) return null;
  return { react, name };
}

/** `use` and then a capital or a digit: the name React's own rule goes by. */
export function isHookName(name: string): boolean {
  return /^use[A-Z0-9]/.test(name);
}
