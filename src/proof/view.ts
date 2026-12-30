import * as t from '@babel/types';
import { unwrap } from '../form/scope.js';
import type { FormNode } from '../form/types.js';
import { type Bench, sameValue, says, spreadOf } from './bench.js';
import { type Around, BubbleCheck } from './bubbles.js';
import { withoutEdgeSpace } from './edges.js';
import { attributeOf } from './attrs.js';
import { ElementCheck, motionCheck, propValue, sameRef, spreadsAfter, type ElementItem } from './element.js';
import type { Facts } from './facts.js';
import { asTyped, componentReceiver, type Receiver, sameHanded } from './handed.js';
import type { Item, NodeOf, Where } from './items.js';
import { Unfollowed, whyOpen } from './kit.js';
import { KIND, kindsOf, NIL } from './kinds.js';
import { neededByRow } from './needed.js';
import { hasPart, radixPart } from './radix-words.js';
import type { RuleName } from './rules.js';
import type { UnitScope } from './scope.js';
import { quote } from './say.js';
import { differs, type Found, OK, open, type Place, type Sheet } from './sheet.js';
import { spreadMeansTheSame } from './spreads.js';
import type { Term } from './term.js';

type NodeItem = Item & { kind: 'node' };
type Of<K extends FormNode['kind']> = NodeItem & { node: NodeOf<K> };

/** How much one view may take. */
const MOST = { lists: 4_000, inPlace: 200 };

/** A node of React and the one of the output that showed the same. */
export interface Met {
  react: FormNode;
  output: FormNode;
}

/** What came of comparing something that may be taken back. */
interface Tried {
  sheet: Sheet;
  met: Met[];
  rules: readonly RuleName[];
}

/**
 * Compares what two components show. Both views are read under the same state (items.ts), and their parts are met in
 * order: a condition is asked on both sides at once, a list is looked at through one unknown row, and a component of the
 * file that stands on one side only is read in place. What has no counterpart is reported, on either side.
 */
export class ViewCheck {
  met: Met[] = [];
  private readonly paths = new WeakMap<FormNode, string>();
  private readonly elements: ElementCheck;
  private readonly bubbles: BubbleCheck;
  /** the elements and components the parts being compared stand in, from the outside in */
  private around: Around[] = [];
  private lists = 0;
  private unfolded = 0;

  constructor(private readonly b: Bench) {
    this.elements = new ElementCheck(b);
    this.bubbles = new BubbleCheck(b);
  }

  check(react: FormNode, a: Where, output: FormNode, b: Where, facts: Facts): void {
    this.name(react, '0');
    this.name(output, 'output 0');
    this.children([react], a, [output], b, facts, 'view', 'the component', react.at, output.at);
  }

  /** Gives every node of a view the path it is reported under. */
  name(node: FormNode, path: string): void {
    this.paths.set(node, path);
    const all = (nodes: readonly FormNode[], at: string): void => nodes.forEach((n, i) => this.name(n, `${at}.${i}`));
    if (node.kind === 'when') node.branches.forEach((br, i) => all(br.children, `${path}.${i}`));
    else if (node.kind === 'component') for (const s of node.slots) all(s.children, s.name === 'children' ? path : `${path}.${s.name}`);
    else if (node.kind === 'slot') all(node.fallback, path);
    else if ('children' in node) all(node.children, path);
  }

  /** The path a node is reported under. */
  path(node: FormNode): string {
    return `view/${this.paths.get(node) ?? 'in place'}`;
  }

  private attempt(look: () => void): Tried {
    const [sheet, met] = [this.b.sheet, this.met];
    this.b.sheet = sheet.aside();
    this.met = [];
    try {
      const { rules } = this.b.kit.quietly(look);
      return { sheet: this.b.sheet, met: this.met, rules };
    } finally {
      this.b.sheet = sheet;
      this.met = met;
    }
  }

  private take(tried: Tried): void {
    this.b.sheet.take(tried.sheet);
    this.met.push(...tried.met);
    for (const r of tried.rules) this.b.kit.by(r);
  }

  // ---- lists of parts ----

  /** Compares what stands inside of something, and writes down that every part has its counterpart, in order. */
  private children(as: readonly FormNode[], wa: Where, bs: readonly FormNode[], wb: Where, facts: Facts, id: string, inside: string, react: Place, output: Place, of: [ElementItem, ElementItem] | null = null): void {
    const { kit, items, sheet } = this.b;
    if (!as.length && !bs.length) return;
    const read = kit.watch(() => {
      const [x, y] = [items.list(as, items.given(wa, facts)), items.list(bs, items.given(wb, facts))];
      return of ? withoutEdgeSpace(this.b, ...of, x, y) : ([x, y] as const);
    });
    const wrong: Found[] = [];
    const { rules } = kit.watch(() => {
      try {
        this.parts(read.value[0], read.value[1], facts, wrong);
      } catch (e) {
        if (!(e instanceof Unfollowed)) throw e;
        wrong.push(open(`${whyOpen(e)}.`));
      }
    });
    sheet.check({ id: `${id}/parts`, about: 'view', what: `${inside} holds the same parts in the same order`, react, output }, () => {
      for (const r of [...read.rules, ...rules]) kit.by(r);
      return wrong.find((w) => !w.ok && w.sure) ?? wrong[0] ?? OK;
    });
  }

  /** Meets two lists part by part. What is missing or extra goes to `wrong`. */
  private parts(as: Item[], bs: Item[], facts: Facts, wrong: Found[]): void {
    if (++this.lists > MOST.lists) throw new Unfollowed('the view has more cases than the checker compares');
    [as, bs] = [[...as], [...bs]];
    const { react, output } = says(this.b);
    let i = 0;
    let j = 0;
    const [first, alone] = [wrong.length, { a: [] as Item[], b: [] as Item[] }];
    const missing = (x: Item): void => void wrong.push(differs(`${react} shows ${this.words(x)} here; ${output} does not.`, x.node.at, bs[j]?.node.at ?? bs[j - 1]?.node.at));
    const extra = (y: Item): void => void wrong.push(differs(`${output} shows ${this.words(y)} here; ${react} does not.`, as[i]?.node.at ?? as[i - 1]?.node.at, y.node.at));
    while (i < as.length || j < bs.length) {
      const [x, y] = [as[i], bs[j]];
      if (x?.kind === 'when' || y?.kind === 'when') {
        const done = this.conditions(as.slice(i), bs.slice(j), facts, wrong);
        i += done.a;
        j += done.b;
        continue;
      }
      if (x && y && this.fits(x, y, facts)) {
        this.pair(x, y, facts);
        i++;
        j++;
        continue;
      }
      if (x?.kind === 'unclear' || y?.kind === 'unclear') {
        wrong.push(open(`the checker cannot follow this code: ${[x, y].map((v) => (v?.kind === 'unclear' ? v.reason : '')).filter(Boolean)[0]}.`, x?.node.at, y?.node.at));
        i++;
        j++;
        continue;
      }
      if (this.inPlace(as, i) || this.inPlace(bs, j) || this.unroll(as, i, y) || this.unroll(bs, j, x)) continue;
      const ahead = (one: Item | undefined, list: Item[], from: number): number => (one ? list.findIndex((v, k) => k > from && this.fits(one, v, facts)) : -1);
      const [inB, inA] = [ahead(x, bs, j), ahead(y, as, i)];
      if (x && (!y || (inA >= 0 && (inB < 0 || inA - i <= inB - j)))) missing(x), alone.a.push(x), i++;
      else if (y && (!x || inB >= 0)) extra(y), alone.b.push(y), j++;
      else {
        alone.a.push(x!);
        alone.b.push(y!);
        const [one, other] = this.apart(x!, y!);
        wrong.push(differs(`${react} shows ${one} where ${output} shows ${other}.`, x!.node.at, y!.node.at));
        i++;
        j++;
      }
    }
    // where a framework's library has no such part of Radix, the file has to write out what the part does
    const apart = this.withoutPart(alone.a, this.b.project.output) ?? this.withoutPart(alone.b, this.b.project.react);
    for (let k = first; apart && k < wrong.length; k++) {
      const w = wrong[k]!;
      if (!w.ok && w.sure) wrong[k] = { ...w, sure: false, reason: `${w.reason} ${apart}` };
    }
    // a component of the project may well show what the other side writes out; one that does more than show is not read in place
    const own = [...alone.a, ...alone.b].find((x) => x.kind === 'node' && x.node.kind === 'component' && this.b.items.definitions.find(x.node.name, x.where.scope.file));
    if (!own || !alone.a.length || !alone.b.length) return;
    for (let k = first; k < wrong.length; k++) {
      const w = wrong[k]!;
      if (!w.ok) wrong[k] = { ...w, sure: false, reason: `${w.reason} Whether ${this.words(own)} comes to the same was not looked at: it takes the rest of its props, holds state or gives something to its parent.` };
    }
  }

  /** The first part of Radix here that the library of the other side has no component for, in a sentence that says so. */
  private withoutPart(list: Item[], other: { files: readonly UnitScope[] }): string | null {
    const unit = other.files[0]?.unit;
    for (const x of list) {
      const local = x.kind === 'node' && x.node.kind === 'component' ? x.node.name.split('.')[0] : null;
      if (local && x.kind === 'node' && /(^|\/)radix-cores(\/|$)/.test(x.where.scope.file.unit.imports.find((i) => i.local === local)?.from ?? '')) {
        return `${this.words(x)} is a part Morph writes for what the framework's library does not do as Radix does, and the checker does not look inside it.`;
      }
      const part = x.kind === 'node' && x.node.kind === 'component' && !x.node.picks ? radixPart(x.node.name, x.where.scope.file.unit.imports) : null;
      if (part && unit && !hasPart(part, unit)) return `${this.words(x)} is a part of Radix that ${other.files[0]!.says} has no component for, and the checker does not know whether what stands there does the same.`;
    }
    return null;
  }

  /** Puts a component's own markup in its place. */
  private inPlace(list: Item[], i: number): boolean {
    const x = list[i];
    if (x?.kind !== 'node' || x.node.kind !== 'component') return false;
    const inner = this.b.items.inPlace(x);
    if (!inner) return false;
    if (++this.unfolded > MOST.inPlace) throw new Unfollowed('components of the file stand inside each other too deeply');
    list.splice(i, 1, ...inner);
    list.splice(0, list.length, ...this.b.items.joined(list));
    return true;
  }

  /** A list written out in the code itself, over against single parts: its rows one after the other. */
  private unroll(list: Item[], i: number, other: Item | undefined): boolean {
    const x = list[i];
    if (x?.kind !== 'node' || x.node.kind !== 'each' || (other?.kind === 'node' && other.node.kind === 'each')) return false;
    const { kit, items } = this.b;
    const over = this.over(items.value(x.node.list, x.where));
    if (over.list.t !== 'list' || over.list.items.length > 50 || over.list.items.some((v) => v.t === 'op' && v.op === '...')) return false;
    kit.by('rows-worked-out-first');
    const node = x.node;
    const rows = over.list.items.flatMap((v, n) => items.list(node.children, items.inRow(x.where, node, over.item(v, kit.const(n)), kit.const(n))));
    list.splice(i, 1, ...rows);
    return true;
  }

  private words(x: Item): string {
    if (x.kind === 'text') return `the text ${quote(x.text)}`;
    if (x.kind === 'fails') return 'nothing, because something it reads from is missing,';
    if (x.kind === 'unclear' || x.kind === 'when') return 'something';
    const { node } = x;
    switch (node.kind) {
      case 'element':
        return `<${node.tag}>`;
      case 'component':
        return `<${node.name}>`;
      case 'each':
        return `a list over ${quote(this.b.items.value(node.list, x.where))}`;
      case 'slot':
        return node.name === 'children' ? 'the children' : `the markup given as \`${node.name}\``;
      case 'presence':
        return 'a part that animates its content out';
      case 'portal':
        return 'a portal';
      case 'html':
        return 'HTML from a text';
      case 'keyed':
        return 'a part with a key';
    }
  }

  /** Two parts that are not the same, in words that say so: an element and a component, or two components, can have one name. */
  private apart(x: Item, y: Item): [string, string] {
    const [one, other] = [this.words(x), this.words(y)];
    if (one !== other || x.kind !== 'node' || y.kind !== 'node') return [one, other];
    if (x.node.kind === y.node.kind) return [one, `another ${x.node.kind} that is named ${other}`];
    return [`the ${x.node.kind} ${one}`, `the ${y.node.kind} ${other}`];
  }

  private fits(x: Item, y: Item, facts: Facts): boolean {
    if (x.kind !== 'node' || y.kind !== 'node') return x.kind === y.kind && x.kind !== 'when' && x.kind !== 'unclear';
    const [n, m] = [x.node, y.node];
    if (n.kind === 'element' && m.kind === 'element') return n.tag === m.tag;
    if (n.kind === 'component' && m.kind === 'component') return this.sameComponent(x as Of<'component'>, y as Of<'component'>, facts);
    if (n.kind === 'slot' && m.kind === 'slot') return n.name === m.name;
    return n.kind === m.kind;
  }

  private sameComponent(x: Of<'component'>, y: Of<'component'>, facts: Facts): boolean {
    if (!x.node.picks && !y.node.picks) return this.b.project.nameOf(x.node.name, x.where.scope.file) === this.b.project.nameOf(y.node.name, y.where.scope.file);
    const picked = (i: Of<'component'>): Term => {
      if (i.node.picks) return this.b.items.value(i.node.picks, i.where);
      return this.b.items.value(t.identifier(i.node.name), i.where);
    };
    return this.b.comparer.values(picked(x), picked(y), facts, this.b.link).same;
  }

  // ---- conditions ----

  /**
   * Finds how many parts of each side a condition is about: `{a && <x/>}{!a && <y/>}` on one side can stand for one
   * condition with two branches on the other. The smallest groups that show the same in every case are taken.
   */
  private conditions(as: Item[], bs: Item[], facts: Facts, wrong: Found[]): { a: number; b: number } {
    const tries: { a: number; b: number; tried: Tried; wrong: Found[] }[] = [];
    const whens = (list: Item[], n: number): boolean => n <= list.length && (n < 2 || list.slice(0, n).every((x) => x.kind === 'when'));
    const look = (a: number, b: number): boolean => {
      const own: Found[] = [];
      const tried = this.attempt(() => this.split(as.slice(0, a), bs.slice(0, b), facts, own));
      tries.push({ a, b, tried, wrong: own });
      return tried.sheet.holds && !own.length;
    };
    const take = ({ a, b, tried, wrong: own }: (typeof tries)[number]): { a: number; b: number } => {
      this.take(tried);
      wrong.push(...own);
      return { a, b };
    };
    for (const [a, b] of [[1, 1], [1, 2], [2, 1], [2, 2], [1, 3], [3, 1], [1, 0], [0, 1]] as const) {
      if (whens(as, a) && whens(bs, b) && [...as.slice(0, a), ...bs.slice(0, b)].some((x) => x.kind === 'when') && look(a, b)) return take(tries.at(-1)!);
    }
    // the conditions may be drawn differently around everything that follows
    if (as.length + bs.length > 2 && as.length + bs.length <= 12 && look(as.length, bs.length)) return take(tries.at(-1)!);
    const cost = (x: (typeof tries)[number]): number => x.tried.sheet.obligations().filter((o) => o.verdict !== 'proved').length + x.wrong.length;
    return take(tries.filter((x) => (x.a && x.b) || !as.length || !bs.length).sort((p, q) => cost(p) - cost(q) || p.a + p.b - (q.a + q.b))[0]!);
  }

  /** Asks the first open question on both sides at once, and compares each case. */
  private split(as: Item[], bs: Item[], facts: Facts, wrong: Found[]): void {
    const { kit, items } = this.b;
    const first = [...as, ...bs].find((x) => x.kind === 'when');
    if (!first || first.kind !== 'when') return this.parts(as, bs, facts, wrong);
    for (const c of kit.cases(first.test, facts)) {
      const now = (list: Item[]): Item[] =>
        items.joined(list.flatMap((x): Item[] => (x.kind === 'when' || (x.kind === 'node' && x.node.kind === 'slot') ? items.list([x.node], items.given(x.where, c.facts)) : x.kind === 'node' ? [{ ...x, where: items.given(x.where, c.facts) }] : [x])));
      this.split(now(as), now(bs), c.facts, wrong);
    }
  }

  // ---- one part ----

  private pair(x: Item, y: Item, facts: Facts): void {
    const { b } = this;
    const id = this.path(x.node);
    const { react, output } = says(b);
    if (x.kind === 'text' && y.kind === 'text') {
      b.sheet.check({ id, about: 'text', what: 'the same text shows', react: x.at, output: y.at, asWritten: x.node.kind === 'text' && y.node.kind === 'text' }, () =>
        sameValue(b, x.text, y.text, facts, () => `the text is not the same: ${react} shows ${quote(x.text)}, ${output} shows ${quote(y.text)}`),
      );
      return;
    }
    if (x.kind !== 'node' || y.kind !== 'node') return;
    this.met.push({ react: x.node, output: y.node });
    this.keys(x, y, facts, id);
    this.bubbles.check(x, y, this.around, facts, id);
    const { around } = this;
    this.around = [...around, [x, y]];
    try {
      this.contents(x, y, facts, id);
    } finally {
      this.around = around;
    }
  }

  private contents(x: NodeItem, y: NodeItem, facts: Facts, id: string): void {
    const { b } = this;
    const { react, output } = says(b);
    const [n, m] = [x.node, y.node];
    if (n.kind === 'element' && m.kind === 'element') {
      this.elements.check(x as ElementItem, y as ElementItem, facts, id);
      this.children(n.children, x.where, m.children, y.where, facts, id, `<${n.tag}>`, n.at, m.at, [x as ElementItem, y as ElementItem]);
    } else if (n.kind === 'component' && m.kind === 'component') this.component(x as Of<'component'>, y as Of<'component'>, facts, id);
    else if (n.kind === 'each' && m.kind === 'each') this.each(x as Of<'each'>, y as Of<'each'>, facts, id);
    else if (n.kind === 'slot' && m.kind === 'slot') this.slot(x as Of<'slot'>, y as Of<'slot'>, facts, id);
    else if (n.kind === 'keyed' && m.kind === 'keyed') this.children(n.children, x.where, m.children, y.where, facts, id, 'the part with a key', n.at, m.at);
    else if (n.kind === 'presence' && m.kind === 'presence') {
      this.props(x, y, n.attrs, m.attrs, facts, id, 'the animated part', null);
      this.children(n.children, x.where, m.children, y.where, facts, id, 'the animated part', n.at, m.at);
    } else if (n.kind === 'portal' && m.kind === 'portal') {
      b.sheet.check({ id, about: 'view', what: 'the portal puts its content in the same place', react: n.at, output: m.at }, () => {
        const to = (p: NodeOf<'portal'>, w: Where): Term => {
          const v = p.to ? b.items.value(p.to, w) : b.kit.undefined;
          const isBody = v === b.kit.undefined || v === b.kit.const(null) || v === b.kit.const('body') || (v.t === 'sym' && v.name === 'document.body');
          return isBody ? (b.kit.by('portal-default-is-body'), b.kit.undefined) : v;
        };
        return sameValue(b, to(n, x.where), to(m, y.where), facts, () => 'the portal puts its content in another place');
      });
      this.children(n.children, x.where, m.children, y.where, facts, id, 'the portal', n.at, m.at);
    } else if (n.kind === 'html' && m.kind === 'html') {
      b.sheet.check({ id, about: 'view', what: 'the same HTML is put in', react: n.at, output: m.at }, () => {
        const [v, w] = [b.items.value(n.value, x.where), b.items.value(m.value, y.where)];
        return sameValue(b, v, w, facts, () => `the HTML is not the same: ${react} puts in ${quote(v)}, ${output} ${quote(w)}`);
      });
    }
  }

  private keys(x: NodeItem, y: NodeItem, facts: Facts, id: string): void {
    if (!x.key && !y.key) return;
    const { b } = this;
    const { react, output } = says(b);
    b.sheet.check({ id: `${id}/key`, about: 'view', what: `${this.words(x)} is made anew at the same moments`, react: x.node.at, output: y.node.at }, () => {
      const [k, m] = [x.key ?? b.kit.undefined, y.key ?? b.kit.undefined];
      if ([x.key, y.key].every((v) => !v || v.t === 'const')) return b.kit.by('constant-key'), OK;
      return sameValue(b, k, m, facts, () => (!x.key || !y.key ? `${x.key ? react : output} makes ${this.words(x)} anew when ${quote(x.key ?? m)} changes; ${x.key ? output : react} keeps it` : `${react} makes ${this.words(x)} anew when ${quote(k)} changes, ${output} when ${quote(m)} changes`));
    });
  }

  // ---- components ----

  /**
   * The props of something that is no element: the values as they are given. A spread stands between those written before
   * it, which it can replace, and those after it, so each of these groups is compared with the one in the same place.
   */
  private props(x: NodeItem, y: NodeItem, as: NodeOf<'component'>['props'], bs: NodeOf<'component'>['props'], facts: Facts, id: string, what: string, to: Receiver | null, isLibrarys = false): void {
    const { b } = this;
    const { react, output } = says(b);
    // in the order they are written, since a spread after one of them can replace it
    const all = (i: NodeItem, props: NodeOf<'component'>['props']): Given[] => {
      const events = i.node.kind === 'component' ? i.node.events : [];
      const at = (n: number): Given[] => events.filter((e) => (e.after ?? 0) === n);
      return [...props.flatMap((p, n) => [...at(n), p]), ...at(props.length)];
    };
    const [la, lb] = [layered(all(x, as)), layered(all(y, bs))];
    const hand = (name: string, p: Given | null | undefined, q: Given | null | undefined, row: string): void => {
      const codeIn = (g: Given | null | undefined): t.Expression | null => (!g ? null : 'handler' in g ? g.handler : g.value === true ? null : g.value);
      const [v, w] = [codeIn(p), codeIn(q)];
      if (to?.child && v && w) b.hands.push({ to: to.child, name, react: { code: v, where: x.where }, output: { code: w, where: y.where }, id: row, what });
    };
    for (let i = 1; i < Math.max(la.length, lb.length); i++) {
      const [p, q] = [la[i]?.spread, lb[i]?.spread];
      hand('...', p, q, `${id}/spread${i > 1 ? ` ${i}` : ''}`);
      b.sheet.check({ id: `${id}/spread${i > 1 ? ` ${i}` : ''}`, about: 'view', what: `the same object of props is spread on ${what}`, react: p?.at ?? x.node.at, output: q?.at ?? y.node.at }, () => {
        const [v, w] = [p ? spreadOf(propValue(b, p, x.where)) : null, q ? spreadOf(propValue(b, q, y.where)) : null];
        if (!v || !w) return open(`${v ? react : output} spreads ${quote((v ?? w)!.value)} on ${what}, and ${v ? output : react} gives its props one by one.`);
        const same = sameValue(b, v.value, w.value, facts, () => `${react} spreads ${quote(v.value)} on ${what} where ${output} spreads ${quote(w.value)}`);
        if (!same.ok) return same;
        spreadMeansTheSame(b, v.value, x.where.scope, what, true);
        const meets = lb.flatMap((l) => [...l.own.keys()]).find((n) => n === 'className' || n === 'style' || /^on[A-Z]/.test(n));
        if (w.joins && meets) throw new Unfollowed(`${output} joins \`${meets}\` with the one a parent gives, and React lets the later one win`);
        return OK;
      });
    }
    for (let i = 0; i < Math.max(la.length, lb.length); i++) {
      const [xs, ys] = [la[i]?.own ?? new Map<string, Given>(), lb[i]?.own ?? new Map<string, Given>()];
      for (const name of new Set([...xs.keys(), ...ys.keys()])) {
        const [asked, q] = [xs.get(name), ys.get(name)];
        const isUnheard = !!q && 'handler' in q && y.where.scope.file.unit.source === 'angular';
        const p = isUnheard ? withoutResult(asked) : asked;
        hand(name, p, q, `${id}/${name}${i ? ` ${i}` : ''}`);
        b.sheet.check({ id: `${id}/${name}${i ? ` ${i}` : ''}`, about: /^on[A-Z]/.test(name) ? 'events' : 'view', what: `${what} is given the same \`${name}\``, react: p?.at ?? x.node.at, output: q?.at ?? y.node.at }, () => {
          const [v, w] = [propValue(b, p, x.where), propValue(b, q, y.where)];
          if (p !== asked) b.kit.by('nobody-hears-the-result');
          const told = (z: Term): string => (z === b.kit.undefined ? 'does not give it' : `gives ${quote(z)}`);
          const sentence = (): string => `${what} is not given the same \`${name}\`: ${react} ${told(v)}, ${output} ${told(w)}`;
          // given on one side of a spread or on the other is not the same, unless what is spread has no such name
          if ((!p || !q) && la.length + lb.length > 2) return open(`${sentence()}, beside a spread that may hold it too.`);
          if (isLibrarys && /^(aria|data)-/.test(name) && v !== w) {
            const [va, vb] = [attributeOf(name, v, b.items.reading(b.items.given(x.where, facts))), attributeOf(name, w, b.items.reading(b.items.given(y.where, facts)))];
            const same = sameValue(b, va, vb, facts, sentence);
            if (!same.ok) return same;
            b.kit.by('attribute-handed-to-a-library');
            b.sheet.outside.add(`${what} puts \`${name}\` on its element as it is given, and does not test it: ${react} ${told(v)}, ${output} ${told(w)}.`);
            return OK;
          }
          const typed = to?.child && 'props' in to.child ? to.child.props.find((c) => c.name === name)?.type : null;
          if (typed) asTyped(b, 'component', typed, to!.unit!, v, w);
          const same = to ? sameHanded(b, v, w, facts, to, `${id}/${name}`, sentence) : sameValue(b, v, w, facts, sentence);
          // a handler that only gives back something else is heard the same, unless the component looks at the result
          if (!same.ok && same.sure && /^on[A-Z]/.test(name) && !to?.child) {
            const heard = b.comparer.values(v, w, facts, b.link, 'callback');
            if (heard.same || !heard.why.sure) return open(`${same.reason} Nothing here shows whether ${what} looks at that.`);
          }
          return same;
        });
      }
    }
  }

  private component(x: Of<'component'>, y: Of<'component'>, facts: Facts, id: string): void {
    const { b } = this;
    const { react, output } = says(b);
    const name = `<${x.node.name}>`;
    const isLibrarys = /^(lucide|motion|radix|ui-sdk)#/.test(b.project.nameOf(x.node.name, x.where.scope.file));
    b.sheet.check({ id, about: 'view', what: `${name} is the same component on both sides`, react: x.node.at, output: y.node.at }, () => {
      if (isLibrarys) b.kit.by('library-counterpart');
      return OK;
    });
    const outer = this.around.flatMap(([p, q]) => (p.node !== x.node && p.node.kind === 'component' && q.node.kind === 'component' ? [[p.node, q.node] as [NodeOf<'component'>, NodeOf<'component'>]] : []));
    const found = b.project.find(x.node.name, x.where.scope.file);
    const child = found?.component ?? null;
    this.props(x, y, x.node.props, y.node.props, facts, id, name, { ...componentReceiver(b, x.node, y.node, outer, child), ...(found && { unit: found.file.unit }) }, !child && (isLibrarys || !!x.node.picks));
    if (x.node.ref || y.node.ref) {
      b.sheet.check({ id: `${id}/ref`, about: 'refs', what: `the refs of ${name} hold it on both sides`, react: x.node.at, output: y.node.at }, () => {
        if (!x.node.ref || !y.node.ref) return differs(`${x.node.ref ? react : output} keeps ${name} in a ref; ${x.node.ref ? output : react} does not.`);
        return sameRef(b, x.node.ref, x.where, y.node.ref, y.where, facts, name);
      });
    }
    motionCheck(b, x, y, facts, id);
    for (const slot of new Set([...x.node.slots, ...y.node.slots].map((s) => s.name))) {
      const [s, r] = [x, y].map((i) => i.node.slots.find((v) => v.name === slot));
      const what = slot === 'children' ? `the content of ${name}` : `\`${slot}\` of ${name}`;
      const [over, under] = [spreadsAfter(x.node.props, s?.after), spreadsAfter(y.node.props, r?.after)];
      if (over !== under) {
        b.sheet.check({ id: `${slot === 'children' ? id : `${id}.${slot}`}/replaced`, about: 'view', what: `the same can stand in for ${what}`, react: x.node.at, output: y.node.at }, () =>
          open(`${over > under ? react : output} spreads props on ${name} after ${what}, which replace it when they have one; ${over > under ? output : react} keeps ${what} then. The checker does not know what those props hold.`));
      }
      const place = (w: Where, args: string[]): Where => {
        const inner = b.items.inside(w);
        args.forEach((a, i) => {
          const given = b.kit.sym('item', `${id}.${slot}.${i}`);
          b.kit.handedOver.add(given);
          b.items.name(t.identifier(a), given, inner);
        });
        return inner;
      };
      this.children(s?.children ?? [], place(x.where, s?.args ?? []), r?.children ?? [], place(y.where, r?.args ?? []), facts, slot === 'children' ? id : `${id}.${slot}`, what, x.node.at, y.node.at);
    }
  }

  private slot(x: Of<'slot'>, y: Of<'slot'>, facts: Facts, id: string): void {
    const { b } = this;
    const { react, output } = says(b);
    const what = x.node.name === 'children' ? 'the children' : `the markup given as \`${x.node.name}\``;
    b.sheet.check({ id, about: 'view', what: `${what} stands in the same place and is given the same values`, react: x.node.at, output: y.node.at }, () => {
      const unasked = b.items.unasked(y.node, y.where);
      if (unasked) return open(`${output} ${unasked}.`);
      const [as, bs] = [x, y].map((i) => b.kit.list(i.node.args.map((a) => b.items.value(a, i.where)))) as [Term, Term];
      return sameValue(b, as, bs, facts, () => `${react} gives ${what} ${quote(as)}, ${output} ${quote(bs)}`);
    });
    // what stands in for it shows only where there is nothing
    if ([x, y].every((i) => i.where.scope.lookup(i.node.name).kind === 'prop' && facts.nil(b.items.value(t.identifier(i.node.name), i.where)) === false)) return;
    this.children(x.node.fallback, x.where, y.node.fallback, y.where, facts, id, `what stands in for ${what}`, x.node.at, y.node.at);
  }

  // ---- lists ----

  /** A list without the work done on each item first: `list.map(f)` is `list`, with f(item) as its item. */
  private over(value: Term): { list: Term; item: (item: Term, index: Term) => Term } {
    const { kit } = this.b;
    let list = value;
    let item = (i: Term, _n: Term): Term => i;
    const through = (fn: Term & { t: 'lambda' }): void => {
      const before = item;
      item = (i, n) => before(kit.apply(fn, [i, n]), n);
      kit.by('rows-worked-out-first');
    };
    for (;;) {
      if (list.t === 'call' && list.self && list.fn.t === 'const' && list.fn.value === 'map' && list.args.length === 1 && list.args[0]!.t === 'lambda' && list.args[0]!.params < 3) {
        through(list.args[0]!);
        list = list.self;
      } else if (list.t === 'call' && !list.self && list.fn.t === 'sym' && list.fn.name === 'Array.from' && list.fn.role === 'global' && (list.args.length === 1 || (list.args.length === 2 && list.args[1]!.t === 'lambda')) && list.args[0]!.t !== 'record') {
        if (list.args[1]) through(list.args[1] as Term & { t: 'lambda' });
        kit.by('copy-in-the-same-order');
        list = list.args[0]!;
      } else if (list.t === 'list' && list.items.length === 1 && list.items[0]!.t === 'op' && list.items[0]!.op === '...') {
        kit.by('copy-in-the-same-order');
        list = (list.items[0] as Term & { t: 'op' }).args[0]!;
      } else return { list, item };
    }
  }

  private each(x: Of<'each'>, y: Of<'each'>, facts: Facts, id: string): void {
    const { b } = this;
    const { kit, items } = b;
    const { react, output } = says(b);
    // each list has rows of its own: what is known about one says nothing about another
    const row = `row of ${id}${facts.literals.length ? ` when ${facts.literals.map((l) => `${l.truth ? '' : 'not '}${l.term.id}`).join(' and ')}` : ''}`;
    let ways: { a: Where; b: Where } | null = null;
    const [item, index] = [kit.sym('item', row), kit.sym('index', row)];
    b.sheet.check({ id: `${id}/list`, about: 'view', what: 'the list goes over the same items', react: x.node.list, output: y.node.list }, () => {
      const [oa, ob] = [this.over(items.value(x.node.list, x.where)), this.over(items.value(y.node.list, y.where))];
      const same = sameValue(b, oa.list, ob.list, facts, () => `${react} goes over ${quote(oa.list)}, ${output} over ${quote(ob.list)}`);
      if (!same.ok) return same;
      const kinds = kindsOf(oa.list, b.declared);
      if (kinds & NIL && kinds & KIND.object && facts.nil(oa.list) !== false && kinds !== 255) b.sheet.outside.add(`${quote(oa.list)} is there when the list shows: React fails without it, other frameworks show no rows.`);
      b.rows.set(row, oa.list);
      const inReact = items.inRow(items.given(x.where, facts), x.node, oa.item(item, index), index);
      neededByRow(b.comparer.runner, x.node, inReact);
      ways = { a: inReact, b: items.inRow(items.given(y.where, facts), y.node, ob.item(item, index), index) };
      return OK;
    });
    // the rows of two different lists cannot be told apart from the lists
    const at = ways as { a: Where; b: Where } | null;
    if (!at) return;
    b.sheet.check({ id: `${id}/key`, about: 'view', what: 'a row is known again by the same key', react: x.node.key ?? x.node.at, output: y.node.key ?? y.node.at }, () => {
      const key = (n: NodeOf<'each'>, w: Where): Term => (n.key ? items.value(n.key, w) : (kit.by('no-key-is-the-place'), index));
      const [k, m] = [key(x.node, at.a), key(y.node, at.b)];
      const same = sameValue(b, k, m, facts, () => `${react} knows a row again by ${quote(k)}, ${output} by ${quote(m)}`);
      // React turns keys into text, so 1 and '1' are one key there
      const placed = [k, m].every((x) => isPlace(x, index, b.places));
      if (placed) b.places.add(index);
      if (!same.ok && placed) return kit.by('key-made-of-the-place'), OK;
      return !same.ok && kit.textOf(k) === kit.textOf(m) ? open(`${react} compares the keys of rows as text, ${output} as they are.`) : same;
    });
    this.children(x.node.children, at.a, y.node.children, at.b, facts, id, 'a row', x.node.at, y.node.at);
  }
}

/**
 * Whether a key is the place in the list, with a constant number added or constant text around it. `fixed`: the places of
 * the rows this list stands in, which stay what they are for as long as the list is there.
 */
function isPlace(x: Term, index: Term, fixed: ReadonlySet<Term>): boolean {
  if (x === index) return true;
  if (x.t === 'glue') {
    const said = x.parts.filter((p) => p.t !== 'const' && !fixed.has(p));
    // the same place said twice (`${i}-${i}`) is as good as once: no two places give one text
    return said.length > 0 && (said.length === 1 ? isPlace(said[0]!, index, fixed) : said.every((p) => p === index));
  }
  return x.t === 'op' && (x.op === '+' || x.op === '-') && x.args.length === 2 && x.args.some((a) => isPlace(a, index, fixed)) && x.args.some((a) => a.t === 'const' && typeof a.value === 'number');
}

/** `() => save(x)` as `() => { save(x) }`, for a caller that never looks at what it gives. */
function withoutResult(p: Given | undefined): Given | undefined {
  if (!p || !('handler' in p)) return p;
  const fn = unwrap(p.handler);
  if (!t.isArrowFunctionExpression(fn) || t.isBlockStatement(fn.body)) return p;
  const step = Object.assign(t.expressionStatement(fn.body), { loc: fn.body.loc });
  return { ...p, handler: Object.assign(t.arrowFunctionExpression(fn.params, Object.assign(t.blockStatement([step]), { loc: fn.body.loc }), fn.async), { loc: fn.loc }) };
}

type Given = NodeOf<'component'>['props'][number] | NodeOf<'component'>['events'][number];
/** Props between two spreads; of two with one name the later one counts, also when a spread stands between them. */
interface PropLayer {
  spread: Given | null;
  own: Map<string, Given>;
}

function layered(all: readonly Given[]): PropLayer[] {
  const out: PropLayer[] = [{ spread: null, own: new Map() }];
  for (const p of all) {
    if (p.name === '...') out.push({ spread: p, own: new Map() });
    else {
      for (const l of out) l.own.delete(p.name);
      out.at(-1)!.own.set(p.name, p);
    }
  }
  return out;
}
