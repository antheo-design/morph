import * as t from '@babel/types';
import type { FormHook } from '../form/types.js';
import { bare, codeOf, isUse, walk, writtenBy } from './forms.js';
import { rewritten } from './rewrite.js';

/**
 * `useBox({ width, height })` on one side and `useBox(box)` with `box.width` on the other take the same argument. In Vue and
 * Svelte it often has to stay whole, since taking it apart would copy its values once, while React takes it apart anew on
 * every render. So that the two can meet, the side that keeps it whole is written the other way here, with a name for each
 * member it reads. A plain read of a hook's argument means the value of the moment in a live framework, of the member as
 * of the whole, so nothing else changes.
 */
export function withSameArguments(react: FormHook, output: FormHook): { react: FormHook; output: FormHook } {
  let [a, b] = [react, output];
  for (let i = 0; i < Math.min(react.params.length, output.params.length); i++) {
    const [p, q] = [a.params[i]!, b.params[i]!];
    if (isPlainPattern(p) && t.isIdentifier(q)) b = takenApart(b, i, q) ?? b;
    else if (isPlainPattern(q) && t.isIdentifier(p)) a = takenApart(a, i, p) ?? a;
  }
  return { react: a, output: b };
}

const isPlainPattern = (p: t.Node): p is t.ObjectPattern => t.isObjectPattern(p) && p.properties.every((x) => t.isObjectProperty(x) && !x.computed && t.isIdentifier(x.key));

/** The hook with a name for each member of an argument it reads, or null when it does anything else with the argument. */
function takenApart(hook: FormHook, place: number, whole: t.Identifier): FormHook | null {
  const keys = new Map<string, string>();
  let only = true;
  const names = new Set(hook.names.keys());
  const code = [...hook.steps.flatMap(codeOf), ...(hook.returns ? [hook.returns] : [])];
  for (const c of code) walk(c, (n) => void (t.isIdentifier(n) && names.add(n.name)));
  const look = (n: t.Node, parent: t.Node | null): boolean => {
    for (const target of writtenBy(n)) if (memberOf(target, whole.name)) only = false;
    const key = memberOf(n, whole.name);
    if (key) {
      let own = `${whole.name}_${key}`;
      while (names.has(own) && !keys.has(key)) own += '_';
      if (!keys.has(key)) keys.set(key, own);
      names.add(own);
      return false;
    }
    // handed on, or read in a way that does not say which member
    if (t.isIdentifier(n, { name: whole.name }) && isUse(n, parent)) only = false;
    return only;
  };
  for (const c of code) walk(c, look);
  if (!only || !keys.size) return null;
  const type = t.isTSTypeAnnotation(whole.typeAnnotation) ? whole.typeAnnotation : null;
  const pattern = t.objectPattern([...keys].map(([key, own]) => ({ ...t.objectProperty(t.identifier(key), { ...t.identifier(own), loc: whole.loc }), loc: whole.loc })));
  const params = hook.params.map((p, i) => (i === place ? { ...pattern, typeAnnotation: type, loc: whole.loc } : p)) as FormHook['params'];
  const own = new Map(hook.names);
  own.delete(whole.name);
  for (const n of keys.values()) own.set(n, 'prop');
  const read = (n: t.Node): t.Node | null => {
    const key = memberOf(n, whole.name);
    return key ? { ...t.identifier(keys.get(key)!), loc: n.loc } : null;
  };
  const { steps, returns } = rewritten({ steps: hook.steps, returns: hook.returns }, read);
  return { ...hook, params, names: own, steps, returns };
}

/** `width` for `box.width`; a `?.` says that the argument may be missing, which taking it apart does not allow. */
function memberOf(node: t.Node, whole: string): string | null {
  return t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.property) && t.isIdentifier(bare(node.object), { name: whole }) ? node.property.name : null;
}
