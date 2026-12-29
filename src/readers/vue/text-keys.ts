import * as t from '@babel/types';
import { pathTo } from '../../form/live/files.js';
import { unwrap } from '../../form/scope.js';
import type { FormUnit } from '../../form/types.js';
import type { Composables } from './composables.js';
import { textContext, textOfKey } from './contexts.js';
import { funcOf, isFunc, keyOf } from '../../form/live/tree.js';

interface Keys {
  provided: Set<string>;
  asked: Set<string>;
}

/**
 * A context found by a plain text (`provide('theme', …)`) is declared nowhere in Vue. The form declares each context once,
 * so it stands in the first file that provides it, or in the first that asks when none of the files does; the others
 * import it from there.
 */
export function declareTextContexts(unit: FormUnit, composables: Composables): void {
  const { files } = composables;
  const steps = [...unit.components, ...unit.hooks].flatMap((c) => c.steps);
  const declared = new Set([...unit.contexts.map((c) => c.name), ...unit.imports.map((i) => i.local)]);
  for (const step of steps) {
    if ((step.kind !== 'provide' && step.kind !== 'context') || declared.has(step.context)) continue;
    const of = (keys: Set<string>): boolean => [...keys].some((k) => textContext(k)?.name === step.context);
    const all = files.paths.map((path) => ({ path, keys: keysOf(path, composables) }));
    const owner = all.find((f) => of(f.keys.provided)) ?? all.find((f) => of(f.keys.asked));
    if (!owner) continue;
    declared.add(step.context);
    if (owner.path === unit.file) unit.contexts.push({ name: step.context, exported: true, type: null, fallback: null, at: step.at });
    else unit.imports.push({ from: pathTo(unit.file, owner.path), imported: step.context, local: step.context, typeOnly: false });
  }
}

const known = new WeakMap<Composables, Map<string, Keys>>();

/** The texts a file provides and asks for, by calls and by the options of a component. */
function keysOf(path: string, composables: Composables): Keys {
  const all = known.get(composables) ?? new Map<string, Keys>();
  known.set(composables, all);
  const before = all.get(path);
  if (before) return before;
  const keys: Keys = { provided: new Set(), asked: new Set() };
  all.set(path, keys);
  const names = composables.vueNames(path);
  const site = { file: path, files: composables.files };
  for (const s of composables.files.statements(path)) {
    t.traverseFast(s, (n) => {
      if (t.isCallExpression(n)) {
        const vue = names.of(n.callee);
        const [key] = n.arguments;
        const text = (vue === 'provide' || vue === 'inject') && t.isExpression(key) ? textOfKey(key, site) : null;
        if (text !== null) (vue === 'provide' ? keys.provided : keys.asked).add(text);
      } else if ((t.isObjectProperty(n) || t.isObjectMethod(n)) && !n.computed) {
        const name = keyOf(n);
        if (name === 'provide') namesOfObject(n).forEach((k) => keys.provided.add(k));
        else if (name === 'inject' && t.isObjectProperty(n)) asksFor(n.value as t.Expression).forEach((k) => keys.asked.add(k));
      }
    });
  }
  return keys;
}

/** `provide: { a, b }` and `provide() { return { a, b } }` */
function namesOfObject(option: t.ObjectProperty | t.ObjectMethod): string[] {
  const value = t.isObjectProperty(option) ? unwrap(option.value as t.Expression) : funcOf(option);
  const last = isFunc(value) ? (t.isBlockStatement(value.body) ? value.body.body.at(-1) : value.body) : value;
  const object = t.isReturnStatement(last) && last.argument ? unwrap(last.argument) : t.isExpression(last) ? unwrap(last) : null;
  return t.isObjectExpression(object) ? object.properties.flatMap((p) => (t.isSpreadElement(p) || p.computed ? [] : [keyOf(p)!])) : [];
}

/** `inject: ['a']`, `inject: { a: 'b' }` and `inject: { a: { from: 'b' } }` */
function asksFor(option: t.Expression): string[] {
  const value = unwrap(option);
  if (t.isArrayExpression(value)) return value.elements.flatMap((e) => (t.isStringLiteral(e) ? [e.value] : []));
  if (!t.isObjectExpression(value)) return [];
  return value.properties.flatMap((p) => {
    if (!t.isObjectProperty(p) || keyOf(p) === null) return [];
    const how = unwrap(p.value as t.Expression);
    const from = t.isObjectExpression(how) ? how.properties.find((q): q is t.ObjectProperty => t.isObjectProperty(q) && keyOf(q) === 'from')?.value : how;
    return [t.isStringLiteral(from) ? from.value : keyOf(p)!];
  });
}
