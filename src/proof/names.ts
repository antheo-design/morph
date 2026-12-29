import * as t from '@babel/types';
import type { At, FormHook, FormNode } from '../form/types.js';
import { isLeaf } from './events.js';
import { bare, codeOf, eachViewCode, isUse, placeOf, type ViewUse, walk } from './forms.js';
import type { Owner } from './project.js';

const cache = new WeakMap<Owner, Set<string>>();

/** Every name some code of a component or hook reads, writes or shows, its own declarations left out. */
export function usedNames(of: Owner): Set<string> {
  const known = cache.get(of);
  if (known) return known;
  const out = new Set<string>();
  eachCode(of, (code) =>
    walk(code, (n, parent) => {
      if (t.isIdentifier(n) && isUse(n, parent)) out.add(n.name);
    }),
  );
  if ('view' in of) {
    slotsOf([of.view], out);
    if (of.forwards) out.add(of.forwards);
  }
  cache.set(of, out);
  return out;
}

/** Every piece of code of a component or hook; `use` says what it is for when it stands in the view. */
function eachCode(of: Owner, visit: (code: t.Node, use?: ViewUse) => void): void {
  for (const s of of.steps) {
    codeOf(s).forEach((c) => visit(c));
    if ('given' in s && s.given) visit(s.given);
    if ('deps' in s && Array.isArray(s.deps)) s.deps.forEach((d) => visit(d));
  }
  if ('view' in of) eachViewCode([of.view], visit);
  if ('returns' in of && of.returns) visit(of.returns);
}

/** Whether a function of a component is only ever the listener of elements that hold no other element an event could hit. */
export function hearsLeavesOnly(name: string, of: Owner): boolean {
  let only = true;
  eachCode(of, (code, use) => {
    if (use?.kind === 'event' && use.node.kind === 'element' && isLeaf(use.node) && t.isIdentifier(bare(code), { name })) return;
    walk(code, (n, parent) => {
      if (t.isIdentifier(n, { name }) && isUse(n, parent)) only = false;
      return only;
    });
  });
  return only;
}

/** The markup props a view shows. */
function slotsOf(nodes: readonly FormNode[], out: Set<string>): void {
  for (const n of nodes) {
    if (n.kind === 'slot') {
      out.add(n.name);
      slotsOf(n.fallback, out);
    } else if (n.kind === 'when') n.branches.forEach((b) => slotsOf(b.children, out));
    else if (n.kind === 'component') n.slots.forEach((s) => slotsOf(s.children, out));
    else if ('children' in n) slotsOf(n.children, out);
  }
}

export interface Param {
  name: string;
  fallback: t.Expression | null;
  /** the type written for the argument, and the member of it this name is */
  type: t.TSType | null;
  path: readonly string[];
  at: At;
  /** a default for an argument that is taken apart: `({ delay } = {})` */
  whole?: true;
}

/** The names a hook takes its arguments apart into, by where each stands: `0`, `1.delay`. */
export function hookParams(hook: FormHook): Map<string, Param> {
  const out = new Map<string, Param>();
  const visit = (p: t.Node, place: string, fallback: t.Expression | null, of: Pick<Param, 'type' | 'path'> = { type: null, path: [] }): void => {
    if (t.isTSParameterProperty(p)) return visit(p.parameter, place, fallback);
    if (!of.type && 'typeAnnotation' in p && t.isTSTypeAnnotation(p.typeAnnotation)) of = { type: p.typeAnnotation.typeAnnotation, path: [] };
    if (t.isIdentifier(p)) return void out.set(place, { name: p.name, fallback, ...of, at: placeOf(p, hook.at)! });
    if (t.isAssignmentPattern(p)) {
      if (!t.isIdentifier(p.left)) out.set(`${place} as a whole`, { name: `argument ${place}`, fallback: p.right, ...of, at: placeOf(p, hook.at)!, whole: true });
      return visit(p.left, place, p.right, of);
    }
    if (t.isRestElement(p)) return visit(p.argument, `${place}...`, null);
    if (t.isArrayPattern(p)) return p.elements.forEach((e, i) => e && visit(e, `${place}.${i}`, null));
    if (t.isObjectPattern(p)) {
      for (const x of p.properties) {
        if (t.isRestElement(x)) visit(x.argument, `${place}....`, null);
        else {
          const key = !x.computed && t.isIdentifier(x.key) ? x.key.name : t.isStringLiteral(x.key) ? x.key.value : '?';
          visit(x.value, `${place}.${key}`, null, { type: of.type, path: [...of.path, key] });
        }
      }
    }
  };
  hook.params.forEach((p, i) => visit(p, `${i}`, null));
  return out;
}
