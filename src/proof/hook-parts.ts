import * as t from '@babel/types';
import type { FormStep } from '../form/types.js';
import { bare } from './forms.js';
import type { Owner, Project } from './project.js';
import type { UnitScope } from './scope.js';
import { shapeOf } from './shape.js';

type HookStep = Extract<FormStep, { kind: 'hook' }>;

/**
 * `const { open, toggle } = useOpen()` on one side and `const o = useOpen()` with `o.open` on the other say the same.
 * Svelte even has to keep the object whole, since taking it apart would copy its values once. So that the two can meet,
 * the side that takes the result apart is written the other way here: the whole result under the name the other side has
 * for it, and each name as the member it is. That is what taking apart means in JavaScript, so nothing is assumed.
 *
 * `called` says which hook a call leads to. Calls of one hook stand for each other in the order they are written in.
 */
export function withWholeHooks(react: Owner, output: Owner, called: (s: HookStep, isReact: boolean) => string): { react: Owner; output: Owner } {
  const [as, bs] = [react, output].map((o) => o.steps.filter((s): s is HookStep => s.kind === 'hook')) as [HookStep[], HookStep[]];
  const [wholeA, wholeB] = [new Map<HookStep, string>(), new Map<HookStep, string>()];
  const left = [...bs];
  for (const a of as) {
    const b = left.find((x) => called(x, false) === called(a, true));
    if (!b) continue;
    left.splice(left.indexOf(b), 1);
    const [x, y] = [wholeName(a), wholeName(b)];
    if (!x && y && members(a)) wholeA.set(a, y);
    if (x && !y && members(b)) wholeB.set(b, x);
  }
  return { react: rewritten(react, wholeA), output: rewritten(output, wholeB) };
}

/** The name both sides know a hook by that is called in a file. */
export function hookOf(callee: t.Node, file: UnitScope, project: Project): string {
  const code = bare(callee);
  return t.isIdentifier(code) ? project.hookCalled(code.name, file).name : shapeOf(code, (n) => file.common(n));
}

/** The one name a side gives to all a hook gives back. */
function wholeName(s: HookStep): string | null {
  if (s.pattern) return t.isIdentifier(bare(s.pattern)) ? (bare(s.pattern) as t.Identifier).name : null;
  return s.names.length === 1 ? s.names[0]! : null;
}

/**
 * The members a pattern takes out, by the name each gets; null when it does more than name members. A list is taken apart
 * by its places, `[open, setOpen]` as `o[0]` and `o[1]`. A hook that gives a list gives an array, since React's own code
 * takes it apart, and for an array the two are the same.
 */
function members(s: HookStep): { name: string; key: t.Identifier | t.NumericLiteral }[] | null {
  if (t.isArrayPattern(s.pattern)) {
    const taken = s.pattern.elements.map((e, i) => (e === null ? null : { name: t.isIdentifier(e) ? e.name : '', key: t.numericLiteral(i) }));
    const named = taken.filter((x) => x !== null);
    return named.every((x) => x.name) ? named : null;
  }
  if (!s.pattern || !t.isObjectPattern(s.pattern)) return null;
  const out: { name: string; key: t.Identifier }[] = [];
  for (const p of s.pattern.properties) {
    if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key) || !t.isIdentifier(p.value)) return null;
    out.push({ name: p.value.name, key: p.key });
  }
  return out;
}

function rewritten(of: Owner, whole: ReadonlyMap<HookStep, string>): Owner {
  if (!whole.size) return of;
  const names = new Map(of.names);
  const taken = (n: string): boolean => names.has(n) || ('props' in of && of.props.some((p) => p.name === n));
  const steps = of.steps.flatMap((s): FormStep[] => {
    const wanted = s.kind === 'hook' ? whole.get(s) : undefined;
    if (s.kind !== 'hook' || wanted === undefined) return [s];
    let name = wanted;
    while (taken(name)) name += '_';
    names.set(name, 'hook');
    const parts = members(s)!.map(({ name: n, key }): FormStep => {
      names.set(n, 'derived');
      return { kind: 'derived', name: n, type: null, value: t.memberExpression(t.identifier(name), t.cloneNode(key), t.isNumericLiteral(key)), memo: false, at: s.at };
    });
    return [{ ...s, names: [name], pattern: null }, ...parts];
  });
  return { ...of, names, steps };
}
