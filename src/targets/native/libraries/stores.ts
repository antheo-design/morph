import * as t from '@babel/types';
import { viewOf } from '../elements/file.js';
import type { NativeContext } from '../plan.js';

/**
 * `createJSONStorage(() => localStorage)` of zustand: the store of the phone answers later, which `persist` waits for, so
 * it is asked itself and not through what stands in for `localStorage`.
 */
const stores = new WeakMap<NativeContext, Set<t.Node>>();

export function findStores(ctx: NativeContext): void {
  if (!ctx.code.includes('createJSONStorage')) return;
  const found = new Set<t.Node>();
  const view = viewOf(ctx);
  t.traverseFast(ctx.ast.program, (node) => {
    if (!t.isCallExpression(node) || !t.isIdentifier(node.callee)) return;
    const origin = view.originOf(node.callee.name, view.program.scope);
    const [ask] = node.arguments;
    if (origin?.name === 'createJSONStorage' && t.isArrowFunctionExpression(ask) && isLocalStorage(ask.body)) found.add(ask.body);
  });
  stores.set(ctx, found);
}

/** Whether the browser pass is to leave this use of `localStorage` alone. */
export const isStoreOfPersist = (ctx: NativeContext, node: t.Node): boolean => stores.get(ctx)?.has(node) ?? false;

const isLocalStorage = (node: t.Node): boolean => t.isIdentifier(node, { name: 'localStorage' }) || (t.isMemberExpression(node) && t.isIdentifier(node.object, { name: 'window' }) && t.isIdentifier(node.property, { name: 'localStorage' }));

export function writeStores(ctx: NativeContext): void {
  const found = stores.get(ctx);
  if (!found?.size) return;
  const store = ctx.use('@react-native-async-storage/async-storage', 'default', { as: 'AsyncStorage' });
  t.traverseFast(ctx.ast.program, (node) => {
    if (t.isArrowFunctionExpression(node) && found.has(node.body)) node.body = t.identifier(store);
  });
}
