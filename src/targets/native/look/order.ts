import * as t from '@babel/types';
import { ownerOf } from './write/asking.js';
import type { Look } from './engine.js';
import { isAnyTag, type LookElement } from './read/tree.js';
import { leavesOf, vary } from './world.js';

/**
 * What an element is to those beside it when it comes to who is painted over whom. `out`: out of the flow, without a layer
 * of its own; `placed`: in the flow and painted with those; `flat`: painted under them, with all that is in it; `layer`: it
 * says its own `z-index`; `mixed`: some of it is one and some the other, or nobody can tell.
 */
type Kind = 'out' | 'placed' | 'flat' | 'layer' | 'mixed';

/**
 * A browser paints what is placed (`position: absolute`) over what is not, whatever comes first: the icon of a search field
 * is seen although the field is written after it. A phone paints in the order of the markup. So what is out of the flow
 * goes a layer up where something plain follows it, and so does everything placed that comes after it.
 */
export class PaintOrder {
  private readonly groups = new Map<LookElement, ReadonlySet<LookElement>>();
  private readonly kinds = new Map<LookElement, Kind>();
  private readonly used = new Map<LookElement, boolean>();

  constructor(private readonly look: Look) {}

  isRaised(element: LookElement): boolean {
    if (element.elsewhere) return false;
    if (element.parent?.source) return this.raisedIn(element.parent).has(element);
    let is = this.used.get(element);
    if (is === undefined) {
      // the root of a component stands where that is used
      this.used.set(element, false);
      const fn = element.source ? ownerOf(element.source.path) : null;
      this.used.set(element, (is = !!fn && this.look.usesOf(fn).some((use) => this.isRaised(use))));
    }
    return is;
  }

  /** Whether the layers in an element stay in it. Where something in it says a layer itself, that may be meant for more than the element. */
  isApart(element: LookElement): boolean {
    return this.raisedIn(element).size > 0 && !this.holdsLayer(element, new Set());
  }

  private holdsLayer(element: LookElement, seen: Set<LookElement>): boolean {
    if (seen.has(element)) return false;
    seen.add(element);
    const { file, source, tag } = element;
    const tops = tag === null && file && source && !isAnyTag(element) ? (this.look.topsOf(file.view, source)?.tops ?? []) : [];
    return [...tops, ...(file?.childrenOf(element) ?? []).flatMap((slot) => slot.element ?? [])].some((one) => this.layersOf(one).some((layer) => (layer ?? 0) > 0) || this.holdsLayer(one, seen));
  }

  private raisedIn(parent: LookElement): ReadonlySet<LookElement> {
    const known = this.groups.get(parent);
    if (known) return known;
    const raised = new Set<LookElement>();
    this.groups.set(parent, raised);
    const { file, source } = parent;
    if (!file || !source) return raised;
    const words = source.node.children.flatMap((one) => (t.isJSXText(one) && one.value.trim() ? [one.start ?? 0] : []));
    const all = file.childrenOf(parent).map((slot) => ({ element: slot.element, start: slot.element?.start ?? slot.path?.node.start ?? 0, kind: slot.element ? this.kindOf(slot.element) : slot.path && file.isWords(slot.path.node) ? ('flat' as const) : this.handed(parent, slot.path?.node) }));
    all.forEach(({ element, kind, start }, i) => {
      if (kind !== 'out' || !element) return;
      const after = all.slice(i + 1);
      const isCovered = after.some((one) => one.kind === 'flat') || words.some((at) => at > start);
      if (!isCovered || after.some((one) => one.kind === 'mixed') || all.slice(0, i).some((one) => one.element && one.kind === 'layer' && this.layersOf(one.element).includes(1))) return;
      for (const one of [{ element, kind }, ...after]) if (one.element && (one.kind === 'out' || one.kind === 'placed')) raised.add(one.element);
    });
    return raised;
  }

  /** The `z-index` an element says, in every world; null for none. */
  private layersOf(element: LookElement): (number | null)[] {
    return leavesOf(vary((world) => {
      const r = this.look.read(element, world, '', []);
      const layer = r.word('z-index') === 'auto' ? null : r.number('z-index');
      return layer === null || typeof layer === 'number' ? layer : 0;
    }, (a, b) => a === b));
  }

  private kindOf(element: LookElement): Kind {
    const known = this.kinds.get(element);
    if (known) return known;
    // a component that stands in itself says nothing new
    this.kinds.set(element, 'flat');
    const kind = this.kindFound(element);
    this.kinds.set(element, kind);
    return kind;
  }

  private kindFound(element: LookElement): Kind {
    const { file, source, tag } = element;
    const inner = tag === null && file && source && !isAnyTag(element) ? this.look.topsOf(file.view, source) : null;
    if (inner?.tops.length) {
      const kinds = new Set(inner.tops.map((top) => this.kindOf(top)));
      const [only = 'mixed'] = kinds;
      return kinds.size > 1 ? 'mixed' : only !== 'flat' || this.holdsFlat(element) ? only : 'mixed';
    }
    const layers = this.layersOf(element);
    const places = this.look.words(element, 'position');
    if (layers.some((one) => one !== null)) return layers.some((one) => !one) ? 'mixed' : 'layer';
    if (places.every((one) => one === 'static')) return this.holdsFlat(element) ? 'flat' : 'mixed';
    if (places.includes('static')) return 'mixed';
    return places.every((one) => one === 'absolute') ? 'out' : places.includes('fixed') ? 'layer' : 'placed';
  }

  /** Whether nothing in an element is placed; what a component is given is asked for where it is given. */
  private holdsFlat(element: LookElement): boolean {
    return (element.file?.childrenOf(element) ?? []).every((slot) => !slot.element || this.kindOf(slot.element) === 'flat');
  }

  /** What stands for `{children}` in an element: all that the uses of the component put there. */
  private handed(parent: LookElement, node: t.Node | null | undefined): Kind {
    const fn = parent.source ? ownerOf(parent.source.path) : null;
    if (!fn || !node || !/(?:^|\.)children$/.test(nameOf(node))) return 'mixed';
    const uses = this.look.usesOf(fn);
    const inside = uses.flatMap((use) => use.file?.childrenOf(use) ?? []);
    return uses.length && inside.every((slot) => !!slot.element && this.kindOf(slot.element) === 'flat') ? 'flat' : 'mixed';
  }
}

const nameOf = (node: t.Node): string => (t.isIdentifier(node) ? node.name : t.isMemberExpression(node) && t.isIdentifier(node.property) ? `.${node.property.name}` : '');
