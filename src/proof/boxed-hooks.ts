import * as t from '@babel/types';
import { copy } from '../form/rename.js';
import { inScope } from '../form/scope.js';
import type { FormComponent, FormHook, FormStep, FormUnit } from '../form/types.js';
import { walkCode, walkNode, walkStep, type CodeVisitor } from '../form/walk.js';
import { bare } from './forms.js';

type Owner = FormComponent | FormHook;
type HookStep = Extract<FormStep, { kind: 'hook' }>;

/** What a hook gives back when that is an object with `value` and nothing else in it, or null. */
function boxed(of: FormHook): t.Expression | null {
  const given = of.returns && bare(of.returns);
  if (!given || !t.isObjectExpression(given) || given.properties.length !== 1) return null;
  const [only] = given.properties;
  return t.isObjectProperty(only) && !only.computed && t.isIdentifier(only.key, { name: 'value' }) && t.isExpression(only.value) ? only.value : null;
}

/**
 * React runs a hook again at every render, so `return context` gives the newest one each time. Svelte runs it once, and
 * what it gives back stays: a hook that gives one thing has to hand out `{ get value() { … } }`, and whoever calls it
 * reads `.value`. Every read then gives what React's name holds. So that the two can meet, such a box is taken away, from
 * the hook and from all that read it. It stays, and is a difference, when somebody does more with it than read `.value`.
 */
export function withoutBoxes(react: readonly FormUnit[], output: readonly FormUnit[]): readonly FormUnit[] {
  if (output[0]?.source !== 'svelte') return output;
  const originals = new Map(react.flatMap((u) => u.hooks.map((h) => [h.name, h] as const)));
  const boxes = new Set(output.flatMap((u) => u.hooks.filter((h) => boxed(h) && originals.has(h.name) && !boxed(originals.get(h.name)!)).map((h) => h.name)));
  if (!boxes.size) return output;

  const opened = <O extends Owner>(unit: FormUnit, owner: O): O => {
    let of = owner;
    for (const s of owner.steps) {
      const local = s.kind === 'hook' && boxes.has(calledIn(unit, s) ?? '') ? wholeName(s) : null;
      if (local !== null) of = openedOnce(of, local) ?? of;
    }
    return of;
  };
  return output.map((u) => ({
    ...u,
    components: u.components.map((c) => opened(u, c)),
    hooks: u.hooks.map((h) => {
      const own = opened(u, h);
      const inside = boxes.has(h.name) ? boxed(own) : null;
      return inside ? { ...own, returns: inside } : own;
    }),
  }));
}

/** The hook a call leads to, by the name it has where it is declared. */
function calledIn(unit: FormUnit, s: HookStep): string | null {
  const callee = bare(s.call.callee);
  if (!t.isIdentifier(callee)) return null;
  const found = unit.imports.find((i) => i.local === callee.name && !i.typeOnly);
  return found && found.imported !== 'default' ? found.imported : callee.name;
}

function wholeName(s: HookStep): string | null {
  if (s.pattern) return t.isIdentifier(bare(s.pattern)) ? (bare(s.pattern) as t.Identifier).name : null;
  return s.names.length === 1 ? s.names[0]! : null;
}

const isValueOf = (node: t.Node, name: string): boolean => t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object, { name }) && t.isIdentifier(node.property, { name: 'value' });

function through(of: Owner, visitor: CodeVisitor): void {
  of.steps.forEach((s) => walkStep(s, visitor));
  if ('view' in of) walkNode(of.view, visitor);
  else if (of.returns) of.returns = walkCode(of.returns, visitor);
}

/** The component or hook with `name` for every `name.value`; null when the name is used in another way too. */
function openedOnce<O extends Owner>(owner: O, name: string): O | null {
  const of: O = 'view' in owner ? { ...owner, steps: copy(owner.steps), view: copy(owner.view) } : { ...owner, steps: copy(owner.steps), returns: copy((owner as FormHook).returns) };
  let [reads, whole] = [0, 0];
  through(of, {
    enter(node, place) {
      if (!isValueOf(node, name) || inScope(place.scope, name)) return;
      reads++;
      place.replace({ ...t.identifier(name), loc: node.loc ?? null });
      return false;
    },
    name: (n, place) => void (n.name === name && place.role !== 'declare' && !inScope(place.scope, name) && whole++),
  });
  return reads && !whole ? of : null;
}
