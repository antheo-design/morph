import * as t from '@babel/types';
import type { FormEvent } from '../form/types.js';
import { type Bench, found, says } from './bench.js';
import { bare } from './forms.js';
import { eventKey, fire, isLeaf } from './events.js';
import type { Facts } from './facts.js';
import { functionsIn } from './handed.js';
import type { Item, NodeOf, Where } from './items.js';
import { open, type Place } from './sheet.js';
import type { Path, State } from './state.js';
import { type Touch, touchesOf } from './reach.js';

type NodeItem = Item & { kind: 'node' };
export type Around = readonly [NodeItem, NodeItem];

/** Events that end at the element they happen on. */
const STAY = new Set('focus blur mouseenter mouseleave pointerenter pointerleave load error scroll scrollend toggle beforetoggle close cancel invalid play playing pause ended timeupdate volumechange loadeddata loadedmetadata canplay canplaythrough seeked seeking stalled waiting suspend abort emptied durationchange ratechange progress'.split(' '));

/** The handlers of one event on an element, on one side. */
interface Half {
  events: FormEvent[];
  item: NodeItem & { node: NodeOf<'element'> };
  touch: Touch;
}

const isElement = (i: NodeItem): i is NodeItem & { node: NodeOf<'element'> } => i.node.kind === 'element';

/**
 * One event runs the handlers of the element it hits and then those of every element around it.
 *
 * React runs them all before it renders again, so a handler further out still has the state from before the first one.
 * The other frameworks read the state as it is by then, and between two handlers of a real event they may even render,
 * so that props and context values are new as well. Each handler was compared by itself; this compares those that could
 * see what one before them did, run one after the other.
 */
export class BubbleCheck {
  constructor(private readonly b: Bench) {}

  check(x: NodeItem, y: NodeItem, around: readonly Around[], facts: Facts, id: string): void {
    if (!around.length) return;
    if (isElement(x) && isElement(y)) this.element(x, y, around, facts, id);
    else this.component(x, y, around, id);
  }

  private keys(item: NodeItem): Map<string, FormEvent[]> {
    const out = new Map<string, FormEvent[]>();
    if (!isElement(item)) return out;
    for (const e of item.node.events) {
      const { key } = eventKey(e, item.node);
      if (STAY.has(key) && !e.capture) continue;
      const full = e.capture ? `${key} (capture)` : key;
      out.set(full, [...(out.get(full) ?? []), e]);
    }
    return out;
  }

  private half(item: NodeItem & { node: NodeOf<'element'> }, events: FormEvent[]): Half {
    return { events, item, touch: touchesOf(events.map((e) => e.handler), item.where.scope) };
  }

  /** Whether what runs second reads something the first may have changed. */
  private meets(first: Touch, second: Touch): boolean {
    return [...second.reads, ...second.latest].some((n) => first.writes.has(n)) || (first.calls && second.given.size > 0);
  }

  private element(x: NodeItem & { node: NodeOf<'element'> }, y: NodeItem & { node: NodeOf<'element'> }, around: readonly Around[], facts: Facts, id: string): void {
    const { sheet, comparer, link, kit } = this.b;
    const [kx, ky] = [this.keys(x), this.keys(y)];
    for (const key of new Set([...kx.keys(), ...ky.keys()])) {
      const chain: [Half, Half][] = [[this.half(x, kx.get(key) ?? []), this.half(y, ky.get(key) ?? [])]];
      for (const [p, q] of around.toReversed()) {
        if (!isElement(p) || !isElement(q)) continue;
        const [ep, eq] = [this.keys(p).get(key) ?? [], this.keys(q).get(key) ?? []];
        if (ep.length || eq.length) chain.push([this.half(p, ep), this.half(q, eq)]);
      }
      if (key.endsWith('(capture)')) chain.reverse();
      const halves = (side: 0 | 1): Half[] => chain.map((c) => c[side]);
      if (![halves(0), halves(1)].some((all) => all.some((first, i) => all.slice(i + 1).some((second) => this.meets(first.touch, second.touch))))) continue;
      const outer = chain.at(-1)![0];
      sheet.check({ id: `${id}/${key} and around it`, about: 'events', what: `\`${key}\` on <${x.node.tag}> does the same together with the handlers around it`, react: x.node.events[0]?.at ?? x.node.at, output: outer.events[0] ? y.node.at : null }, () =>
        found(comparer.runs(this.run(halves(0), facts), this.run(halves(1), facts), link, 'ignored', facts), () => 'the handlers do not do the same together', x.node.at, y.node.at),
      );
      kit.by('handler-does-the-same');
    }
  }

  /** The handlers one after the other, until one of them stops the event. */
  private run(halves: Half[], facts: Facts): (st: State) => Path[] {
    const { comparer, kit, items } = this.b;
    const event = kit.sym('event', '0');
    const stops = (p: Path): boolean => p.state.trace.some((o) => o.kind === 'call' && o.self === event && o.fn.t === 'const' && /^stop(Immediate)?Propagation$/.test(String(o.fn.value)));
    return (st) => {
      let paths: Path[] = [{ state: st, end: { how: 'normal' } }];
      halves.forEach((h, i) => {
        paths = paths.flatMap((p) => {
          if (stops(p)) return [p];
          const at = items.given(h.item.where, facts);
          const next = p.state;
          for (const [v, value] of at.st.vars) next.vars.set(v, value);
          next.leaf = isLeaf(h.item.node);
          if (i) this.between(next, h.item.where, i);
          return fire(comparer.runner, h.events, at, event, next);
        });
      });
      return paths;
    };
  }

  /** What may be new by the time the next handler runs. */
  private between(st: State, where: Where, i: number): void {
    const { scope } = where;
    if (!scope.file.live || !(st.trace.length || st.latest.size)) return;
    st.outer = st.beyond = `between ${i}`;
    // a function a parent gives is the one of its newest render; what it finds by now is the parent's own proof (handed.ts)
    st.still = new Set('props' in scope.of ? scope.of.props.filter((p) => /^on[A-Z]/.test(p.name)).map((p) => `prop:${p.name}`) : []);
  }

  /** A component calls its functions when it likes, perhaps for an event that then goes on to the elements around it. */
  private component(x: NodeItem, y: NodeItem, around: readonly Around[], id: string): void {
    const given = (i: NodeItem): t.Node[] => (i.node.kind === 'component' ? [...i.node.props, ...i.node.events].flatMap((p) => { const code = 'handler' in p ? p.handler : p.value; return code === true ? [] : functionsIn(code, i.where.scope, p.name).map((f) => f.code); }) : []);
    const [fx, fy] = [touchesOf(given(x), x.where.scope), touchesOf(given(y), y.where.scope)];
    const met = around.findLast(([p, q]) =>
      [[p, fx], [q, fy]].some(([item, inner]) => {
        const i = item as NodeItem;
        return isElement(i) && [...this.keys(i).values()].some((events) => this.meets(inner as Touch, withoutFunctions(touchesOf(events.map((e) => e.handler), i.where.scope))));
      }),
    );
    if (!met || x.node.kind !== 'component') return;
    // the function it was given stops the event before it goes on
    if (given(x).every(stopsAlways) && given(y).every(stopsAlways)) return;
    const { react, output } = says(this.b);
    const place = (n: NodeItem): Place => n.node.at;
    this.b.sheet.check({ id: `${id}/around it`, about: 'events', what: `what <${x.node.name}> is given does the same together with the handlers around it`, react: place(x), output: place(y) }, () =>
      open(`a function <${x.node!.kind === 'component' ? x.node.name : ''}> calls may change what a handler around it reads. If both run for one event, ${react} still has the old value there and ${output} the new one.`),
    );
  }
}

/** Functions a parent gives are those of its newest render whenever they are read (handed.ts). */
const withoutFunctions = (x: Touch): Touch => ({ ...x, given: new Set([...x.given].filter((n) => !/^prop:on[A-Z]/.test(n))) });

/** Whether a function stops the event it is given before anything else, whatever happens. */
function stopsAlways(code: t.Node): boolean {
  const fn = bare(code);
  if (!t.isArrowFunctionExpression(fn) && !t.isFunctionExpression(fn)) return false;
  const [event] = fn.params;
  const [first] = t.isBlockStatement(fn.body) ? fn.body.body : [];
  if (!t.isIdentifier(event) || !t.isExpressionStatement(first)) return false;
  const call = bare(first.expression);
  return t.isCallExpression(call) && t.isMemberExpression(call.callee) && t.isIdentifier(call.callee.object, { name: event.name }) && t.isIdentifier(call.callee.property, { name: 'stopPropagation' });
}
