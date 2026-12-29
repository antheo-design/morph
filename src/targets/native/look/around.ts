import * as t from '@babel/types';
import type { Look } from './engine.js';
import { variablesIn, type Part } from './css/value.js';
import { holdsUnseen } from './inherit.js';
import type { LookElement } from './read/tree.js';
import { componentAround } from './write/asking.js';
import { usesContainer } from './css/quantity.js';
import { VARS, VAR_OF } from './native/values.js';
import { askContainers, containersOf } from './write/containers.js';

/**
 * Where the code of an element has its variables from: `top`, what is around the component; `around:12`, what the element
 * that starts at 12 stands in together with what its own `style` sets; `in:12`, what the component there sets around its
 * children.
 */
export type VarPlace = 'top' | `around:${number}` | `in:${number}`;

/** Where the element starts that a place names. */
export const startOf = (place: Exclude<VarPlace, 'top'>): number => Number(place.slice(place.indexOf(':') + 1));

export const placeIn = (marker: string): VarPlace => marker.slice(VARS.length) as VarPlace;

/**
 * Which variables of CSS an element may only get when the app runs. A variable is worked out while converting for as long
 * as everything that can set it is in sight. Out of sight are a `style` that is only known at run time, what a component of
 * the project sets around the children it is given, and what stands around a component where that is used. Only a name
 * that something but the page sets there is asked for at run time, so in all other apps nothing changes.
 */
export class Around {
  /** every name some element asks for when the app runs; whoever sets one of them hands it down */
  readonly asked = new Set<string>();

  constructor(private readonly look: Look) {}

  /** A variable as it is read when the app runs. */
  read(name: string, place: VarPlace, otherwise: readonly Part[] | null): readonly Part[] {
    this.asked.add(name);
    // what is read at one place has in it what is read further out, so only what comes after that is left to say
    const [only, ...more] = otherwise ?? [];
    const last = only?.type === 'code' && only.around?.name === name && !more.length ? only.around.otherwise : otherwise;
    const vars = t.identifier(`${VARS}${place}`);
    const isShare = this.isShare(name);
    // what is a share of a container is one of the container where it is used
    if (isShare) askContainers(this.look, containersOf(this.look));
    const code = isShare ? t.callExpression(t.identifier(VAR_OF), [vars, t.stringLiteral(name)]) : t.memberExpression(vars, t.stringLiteral(name), true);
    return [{ type: 'code', code, text: true, around: { name, otherwise: last, sample: this.sample(name) } }];
  }

  /** Whether the `style` of an element, as far as it is only known at run time, may set a variable. */
  opens(element: LookElement, name: string): boolean {
    return element.inline.some((item) => item.kind === 'open') && this.look.varReaches.names(element).has(name);
  }

  /** Where a variable that an element does not find on itself may come from, before what it stands in is asked; null for nowhere. */
  place(element: LookElement, name: string): VarPlace | null {
    const { parent, source } = element;
    if (!source || !parent || !this.setters(name).length) return null;
    if (parent.source) return parent.tag === null && this.setsInside(parent, name) ? `in:${parent.start}` : null;
    if (!this.isBeyond(element, name, new Set())) return null;
    return element.elsewhere || !componentAround(source.path) ? `around:${element.start}` : 'top';
  }

  private readonly known = new Map<string, readonly LookElement[]>();

  /** The elements of the conversion that set a variable, without the page itself. */
  setters(name: string): readonly LookElement[] {
    let list = this.known.get(name);
    if (!list) this.known.set(name, (list = this.elements.filter((element) => this.sets(element, name))));
    return list;
  }

  private all: readonly LookElement[] | null = null;

  private get elements(): readonly LookElement[] {
    return (this.all ??= [...this.look.conversion.files.values()].flatMap((ctx) => this.look.file(ctx).elements).filter(({ source, tag }) => source && tag !== 'html' && tag !== 'body'));
  }

  private sets(element: LookElement, name: string): boolean {
    return this.look.cascade.declares(element, name) || this.opens(element, name);
  }

  private readonly inner = new Map<t.Function, Map<string, boolean>>();

  /** Whether something in a component of the project sets a variable, which may be around what the component is given. */
  private setsInside({ source, file }: LookElement, name: string): boolean {
    const fn = source && file && this.look.componentOf(file.view, source);
    if (!fn) return false;
    let names = this.inner.get(fn);
    if (!names) this.inner.set(fn, (names = new Map()));
    let does = names.get(name);
    if (does === undefined) {
      // a component that stands in itself adds nothing
      names.set(name, false);
      does = this.setters(name).some((one) => isIn(one, fn)) || this.elements.some((one) => one.tag === null && isIn(one, fn) && this.setsInside(one, name));
      names.set(name, does);
    }
    return does;
  }

  /** Whether something that sets a variable may be around an element at the top of its component. */
  private isBeyond(element: LookElement, name: string, seen: Set<t.Node | LookElement>): boolean {
    const { source, elsewhere } = element;
    if (!source) return false;
    if (elsewhere) return elsewhere.unseen || elsewhere.at.some((place) => this.isAround(place, name, seen));
    const fn = source.path.findParent((p) => p.isFunction() && this.look.usesOf(p.node).length > 0)?.node;
    if (fn) {
      if (seen.has(fn)) return false;
      seen.add(fn);
      return this.look.usesOf(fn).some((use) => (use.parent?.source ? this.isAround(use.parent, name, seen) : this.isBeyond(use, name, seen)));
    }
    // nobody is seen to use it: it can stand in whatever another component of the conversion is given to show
    const own = componentAround(source.path)?.node;
    return this.setters(name).some((one) => (!own || !isIn(one, own)) && this.showsUnseen(one));
  }

  /** Whether something nobody can see from here stands in an element: `{children}`, a component held by a name. */
  private showsUnseen(element: LookElement): boolean {
    const { file } = element;
    if (!file) return false;
    if (holdsUnseen(element)) return true;
    return file.childrenOf(element).some(({ element: child }) => !!child?.source && ((child.tag === null && !this.look.componentOf(file.view, child.source)) || this.showsUnseen(child)));
  }

  /** The same for an element that something stands in. */
  private isAround(place: LookElement, name: string, seen: Set<t.Node | LookElement>): boolean {
    let top = place;
    for (let at: LookElement | null = place; at?.source; at = at.parent) {
      if (seen.has(at)) return false;
      seen.add(at);
      if (this.sets(at, name) || (at.tag === null && this.setsInside(at, name))) return true;
      top = at;
    }
    return this.isBeyond(top, name, seen);
  }

  /** Whether a variable is set to a share of a container somewhere: `--side: 5cqi`. */
  private isShare(name: string): boolean {
    return this.setters(name).some((one) => this.look.cascade.applied(one, name).some(({ value }) => usesContainer(value)));
  }

  /** A value that is written for a variable somewhere: what kind of thing it is can be told by that. */
  private sample(name: string): readonly Part[] {
    for (const element of this.setters(name)) {
      const written = this.look.cascade.declared(element, name);
      if (written) return written;
    }
    return [];
  }

  private asks: ReadonlySet<string> | null = null;

  /** Whether some style of the conversion has a variable in it, as far as anybody can see. */
  isRead(name: string): boolean {
    if (!this.asks) {
      const names = new Set<string>();
      const { sheets } = this.look.cascade;
      for (const rule of sheets.rules) for (const { value } of rule.declarations) variablesIn(value, names);
      for (const frames of sheets.keyframes.values()) for (const { declarations } of frames) for (const { value } of declarations) variablesIn(value, names);
      for (const { code } of this.look.conversion.files.values()) for (const [, one] of code.matchAll(/var\(\s*(--[\w-]+)/g)) if (one) names.add(one);
      this.asks = names;
    }
    return this.asks.has(name);
  }
}

const isIn = ({ source }: LookElement, fn: t.Node): boolean => !!source?.path.findParent((p) => p.node === fn);
