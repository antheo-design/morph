import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import { asNeutral } from '../calls.js';
import { unwrap } from '../scope.js';
import type { FormAttr, FormComponent, FormNode } from '../types.js';

/** The last things a component of the form is given, once its script and its markup have been read. */

/** The element a component's gathered attributes are spread on. */
export function spreadOn(nodes: FormNode[], rest: string): string | null {
  const isRest = (a: FormAttr): boolean => {
    if (a.name !== '...' || a.value === true) return false;
    const value = asNeutral(a.value, 'merge')?.[0] ?? a.value;
    return t.isIdentifier(unwrap(value), { name: rest });
  };
  for (const n of nodes) {
    if (n.kind === 'element' && n.attrs.some(isRest)) return n.tag;
    const inner = n.kind === 'when' ? n.branches.flatMap((b) => b.children) : n.kind === 'component' ? n.slots.flatMap((s) => s.children) : 'children' in n ? n.children : [];
    const found = spreadOn(inner, rest);
    if (found) return found;
  }
  return null;
}

/** `T extends string`, as an attribute of the script says it */
export function typeParams(code: string): t.TSTypeParameterDeclaration | null {
  try {
    const fn = parseExpression(`<${code}>() => {}`, { plugins: ['typescript'] });
    return t.isArrowFunctionExpression(fn) && t.isTSTypeParameterDeclaration(fn.typeParameters) ? fn.typeParameters : null;
  } catch {
    return null;
  }
}

/** Public names first, then what the setup declares, in order. */
export function ordered(kinds: FormComponent['names']): FormComponent['names'] {
  const all = [...kinds];
  return new Map([...all.filter(([, k]) => k === 'prop' || k === 'rest'), ...all.filter(([, k]) => k !== 'prop' && k !== 'rest')]);
}
