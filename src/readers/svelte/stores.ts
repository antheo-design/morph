import * as t from '@babel/types';
import { capitalize } from '../../form/live/attributes.js';
import { id } from '../../form/live/tree.js';
import { typeArgument } from '../../form/live/types.js';
import { widened } from '../../form/live/values.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormImport } from '../../form/types.js';
import type { Reading } from './setup.js';
import { SCRIPT, type Site } from './site.js';
import { changesValue, type Use } from './uses.js';

const STORES = 'svelte/store';

/** What a name imports from `svelte/store`, or null. */
export function storeMaker(name: string, s: Pick<Site, 'files' | 'file'>): string | null {
  const found = s.files.find(s.file, name);
  return found?.in === 'package' && found.from === STORES ? found.imported : null;
}

/** `writable(0)`, `derived(count, …)`: an object of its own, whose set() is a function it has and no change of a Set or Map. */
export function isStore(node: t.Expression, s: Pick<Site, 'files' | 'file'>): boolean {
  const call = unwrap(node);
  return t.isCallExpression(call) && t.isIdentifier(call.callee) && /^(?:writable|readable|derived|readonly|toStore)$/.test(storeMaker(call.callee.name, s) ?? '');
}

/**
 * `const count = writable(0)` in a component that only uses `$count`, `count.set(…)` and `count.update(…)`: state of the
 * component like any other. Null for a store that is handed on, which stays an object that is listened to.
 */
export function storeOf(call: t.CallExpression, d: t.VariableDeclarator, name: string | null, s: Site, tookCall: () => void): Reading | null {
  if (!name || !t.isIdentifier(call.callee) || storeMaker(call.callee.name, s) !== 'writable' || call.arguments.length !== 1 || !t.isExpression(call.arguments[0])) return null;
  const uses = s.uses.of(name);
  const own = (u: Use): boolean => {
    const [member, around] = u.above;
    return t.isMemberExpression(member) && member.object === u.node && !member.computed && t.isIdentifier(member.property) && /^(?:set|update)$/.test(member.property.name) && t.isCallExpression(around) && around.callee === member;
  };
  if (!uses.every(own)) return null;
  const [arg] = call.arguments as [t.Expression];
  const form = s.table.claim(name, 'cell');
  const type = typeArgument(call);
  s.table.mean(name, { is: 'lost' });
  s.table.mean(`$${name}`, { is: 'place', cell: { name: form, kind: 'cell', write: { by: 'cell' }, deep: true }, path: [] });
  s.code.quiet.add(form);
  s.code.stores.set(name, { value: `$${name}` });
  let init: t.Expression | null = null;
  return {
    shape: () => {
      init = s.code.rewrite(copy(arg), SCRIPT);
      s.table.shapes.set(form, type ? s.shapes.ofType({ type, file: s.file }) : widened(s.shapes.of(init)));
    },
    read: () => {
      tookCall();
      s.steps.push({ kind: 'cell', name: form, init, lazy: !t.isLiteral(unwrap(init!)), type, at: s.report.at(d) });
    },
  };
}

/**
 * `$cart`, for a store that lives outside the component or is handed on: the value it has now, kept in a cell that the
 * store writes. Svelte does the same: it subscribes when the component is made and stops when it goes.
 */
export function subscribed(store: string, at: t.Node, s: Site, imports: FormImport[], follows = false): Reading {
  const form = s.table.claim(`${store}Now`, 'cell');
  const written = s.uses.isReplaced(`$${store}`) || s.uses.of(`$${store}`).some(changesValue);
  const set = written ? s.table.claim(`set${capitalize(store)}`, 'function') : null;
  s.table.mean(`$${store}`, { is: 'place', cell: { name: form, kind: 'cell', write: set ? { by: 'call', name: set } : { by: 'nobody', why: 'the store it belongs to is not told' }, deep: written }, path: [] });
  return {
    read: () => {
      const where = s.report.at(at);
      const from = (): t.Expression => s.code.rewrite(id(store, at), SCRIPT);
      const get = importOf('get', imports, s);
      const value = s.fresh('value');
      s.steps.push({ kind: 'cell', name: form, init: t.callExpression(id(get), [from()]), lazy: true, type: null, at: where });
      const told = t.arrowFunctionExpression([id(value)], t.callExpression(id('$write'), [id(form), id(value)]));
      const listen = t.returnStatement(t.callExpression(t.memberExpression(from(), id('subscribe')), [told]));
      // a store that is a prop can be another one later
      s.steps.push({ kind: 'effect', when: 'before-paint', deps: follows ? [from()] : 'mount', body: t.blockStatement([listen]), at: where });
      s.report.trust('svelte-store', `${store} is a store of svelte/store that others hold too, so it stays one; that package works without the rest of Svelte.`, at);
      if (set) s.steps.push({ kind: 'function', name: set, node: t.arrowFunctionExpression([id(value)], t.callExpression(t.memberExpression(from(), id('set')), [id(value)])), at: where });
    },
  };
}

/** The local name of something from `svelte/store`, which is imported for the reader's own use when the file has not. */
function importOf(name: string, imports: FormImport[], s: Site): string {
  const known = imports.find((i) => i.from === STORES && i.imported === name);
  if (known) return known.local;
  const local = s.fresh(name);
  imports.push({ from: STORES, imported: name, local, typeOnly: false });
  s.table.taken.add(local);
  return local;
}
