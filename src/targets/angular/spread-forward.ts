import * as t from '@babel/types';
import type { AttrNode, ComponentIR, ElementNode } from '../../ir/model.js';

/**
 * The default a component gives a prop it reads off its props object (`const { unit = '' } = props`), or null: React
 * applies it when the prop is undefined, as a parent that passes its own props on may pass it.
 */
export function propsObjectDefault(comp: ComponentIR, key: string): t.Expression | null {
  for (const item of comp.items) {
    if (item.kind !== 'derived' || !t.isObjectPattern(item.id) || !t.isIdentifier(item.init)) continue;
    const name = comp.refs.get(item.init);
    if (!name || comp.bindings.get(name)?.kind !== 'propsObject') continue;
    for (const p of item.id.properties) {
      if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key, { name: key })) continue;
      if (t.isAssignmentPattern(p.value)) return p.value.right;
    }
  }
  return null;
}

/**
 * The keys of a props spread that an attribute written before it also sets (`onSubmit={…} {...props}`). React's spread
 * wins there where the parent gave the prop; the binding keeps the attribute (an input cannot tell a prop not given
 * from one given as undefined), so where the parent does give it, React and Angular differ: said as a warning.
 */
export function setBeforeSpread(n: ElementNode, attr: AttrNode, keys: string[]): string[] {
  const before = new Set(n.attrs.slice(0, Math.max(0, n.attrs.indexOf(attr))).flatMap(attrNames));
  return keys.filter((k) => before.has(k));
}

/** The prop names an attribute of an element sets itself (not a spread). */
function attrNames(a: AttrNode): string[] {
  if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') return [a.name === 'class' ? 'className' : a.name];
  if (a.kind === 'event') return [a.react];
  if (a.kind === 'style') return ['style'];
  if (a.kind === 'slotProp') return [a.name];
  return [];
}

/**
 * Why a component's own props object (or rest props), spread onto a child component (`<View {...DEFAULTS} {...props} />`),
 * cannot be passed on input by input exactly, or null when it can. Each key the spread passes is bound from the
 * component's input of that name; an attribute written after the spread wins over it, as in React. Refused, with the
 * reason (the spread stays an `angular-spread` error, never dropped):
 * - no key of the props object is known (its type could not be read), so nothing would reach the child;
 * - another spread on the element passes keys that are not known, or the same key (which one wins depends, again, on
 *   whether the parent gave it);
 * - the child takes some of the keys only through its own rest props, which its list of inputs does not carry.
 */
export function forwardRefusal(n: ElementNode, attr: AttrNode, keys: string[], childKeys: ReadonlySet<string> | null, child: ComponentIR | null, known: (e: t.Expression) => string[] | null): string | null {
  if (!keys.length) return "the props object's keys are not known (its props type could not be read), so nothing would reach the child";
  for (const other of n.attrs) {
    if (other === attr || other.kind !== 'spread') continue;
    const theirs = known(other.expr);
    if (!theirs) return 'another spread on the element passes keys that are not known, and the later one wins where both pass a key';
    const shared = theirs.filter((k) => keys.includes(k));
    if (shared.length) return `another spread on the element also passes ${shared.slice(0, 4).join(', ')}, and which one wins depends on whether the parent gave ${shared.length > 1 ? 'them' : 'it'}`;
  }
  if (child?.rest && childKeys) {
    const extra = keys.filter((k) => !childKeys.has(k));
    if (extra.length) return `<${n.tag}> takes ${extra.slice(0, 4).join(', ')}${extra.length > 4 ? ` and ${extra.length - 4} more` : ''} only through its rest props, which its inputs do not carry`;
  }
  return null;
}
