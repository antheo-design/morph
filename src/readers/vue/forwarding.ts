import * as t from '@babel/types';
import { unwrap } from '../../form/scope.js';
import { isFunc, keyOf, resultOf } from '../../form/live/tree.js';

/**
 * The props of a component as one object, or some of them, as wrappers around the parts of a library make it to hand it on
 * with `v-bind`:
 *
 *     const delegated = reactiveOmit(props, 'class')
 *     const forwarded = useForwardPropsEmits(delegated, emits)
 */
export interface Handed {
  /** the names left out, or the only ones taken */
  without: ReadonlySet<string>;
  only: ReadonlySet<string> | null;
  /** only what the caller gave, and defaults: a switch nobody gave is not handed on as false */
  given: boolean;
  /** with a listener for each event of the component beside the props */
  events: boolean;
  /** a ref of the object, which a script reads through `.value` */
  ref: boolean;
}

export const ALL_PROPS: Handed = { without: new Set(), only: null, given: false, events: false, ref: false };

const LISTS = /^@vueuse\/(?:core|shared)$/;
const PARTS = new Set(['reka-ui', 'radix-vue']);

/** Whether a function of a package only gathers props, so that nothing calls it once they stand where they go. */
export const gathersProps = (from: string, imported: string): boolean =>
  (LISTS.test(from) && (imported === 'reactiveOmit' || imported === 'reactivePick')) || (PARTS.has(from) && (imported === 'useForwardProps' || imported === 'useForwardPropsEmits'));

export interface Around {
  /** what a name of the setup hands on, when it is such an object */
  named(name: string): Handed | null;
  /** the package a name was imported from */
  imported(name: string): { from: string; imported: string } | null;
  vue(callee: t.Node): string | null;
  isEmit(node: t.Node): boolean;
}

/** What an expression of the setup hands on; null when it is no such object, or one this cannot tell exactly. */
export function handedOn(node: t.Node | null | undefined, around: Around): Handed | null {
  const n = node ? unwrap(node) : null;
  if (t.isIdentifier(n)) return around.named(n.name);
  if (!t.isCallExpression(n)) return null;
  if (around.vue(n.callee) === 'computed') return omittedBy(n, around);
  const found = t.isIdentifier(n.callee) ? around.imported(n.callee.name) : null;
  if (!found) return null;
  const [first, ...more] = n.arguments;
  const of = handedOn(first, around);
  if (!of) return null;
  if (LISTS.test(found.from) && (found.imported === 'reactiveOmit' || found.imported === 'reactivePick')) {
    const names = more.flatMap((a) => (t.isExpression(a) ? textsOf(a) : [null]));
    if (!names.every((x) => x !== null) || of.ref) return null;
    const chosen = new Set(names);
    if (found.imported === 'reactiveOmit') return { ...of, without: new Set([...of.without, ...chosen]) };
    return { ...of, only: new Set([...chosen].filter((x) => !of.without.has(x) && (!of.only || of.only.has(x)))) };
  }
  if (!PARTS.has(found.from)) return null;
  if (found.imported === 'useForwardProps' && !more.length) return { ...of, given: true, ref: true };
  if (found.imported !== 'useForwardPropsEmits' || more.length > 1) return null;
  if (!more.length) return { ...of, given: true, ref: true };
  return around.isEmit(more[0]!) ? { ...of, given: true, events: true, ref: true } : null;
}

/** `'class'`, `['class', 'size']` */
function textsOf(node: t.Expression): (string | null)[] {
  const n = unwrap(node);
  if (t.isStringLiteral(n)) return [n.value];
  return t.isArrayExpression(n) ? n.elements.flatMap((e) => (t.isExpression(e) ? textsOf(e) : [null])) : [null];
}

/** `computed(() => { const { class: _, ...delegated } = props; return delegated })`, from before there was reactiveOmit */
function omittedBy(call: t.CallExpression, around: Around): Handed | null {
  const [fn] = call.arguments;
  const node = fn && unwrap(fn);
  if (call.arguments.length !== 1 || !isFunc(node) || node.params.length || node.async || node.generator) return null;
  if (!t.isBlockStatement(node.body)) {
    const of = handedOn(resultOf(node), around);
    return of && !of.ref ? { ...of, ref: true } : null;
  }
  const [taken, back, more] = node.body.body;
  const [d, another] = t.isVariableDeclaration(taken, { kind: 'const' }) ? taken.declarations : [];
  if (more || another || !d || !t.isObjectPattern(d.id) || !t.isReturnStatement(back)) return null;
  const of = handedOn(d.init, around);
  const names: string[] = [];
  let rest: string | null = null;
  for (const p of d.id.properties) {
    if (t.isRestElement(p)) rest = t.isIdentifier(p.argument) ? p.argument.name : null;
    else {
      const key = keyOf(p);
      if (key === null || !t.isIdentifier(p.value)) return null;
      names.push(key);
    }
  }
  if (!of || of.ref || rest === null || !back.argument || !t.isIdentifier(unwrap(back.argument), { name: rest })) return null;
  return { ...of, without: new Set([...of.without, ...names]), ref: true };
}
