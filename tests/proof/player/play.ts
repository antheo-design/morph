import * as t from '@babel/types';
import type { FormComponent, FormUnit } from '../../../src/form/types.js';
import { CannotPlay, type Names } from './code.js';
import { elementsOf, Player, type Shown } from './player.js';
import { Dice, World } from './world.js';

/**
 * Plays two forms of one component side by side: the same props, the same clicks and keys, the same time passing, in an
 * order a seed decides. Whatever one of them shows or does that the other does not is a difference somebody could notice.
 * Finding none proves nothing; finding one proves that the two are not the same.
 */
const KEYS = ['Escape', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Home', 'End', 'Tab', 's', 'a'];
const WORDS = ['', 'a', 'b', 'Ann Lee', 'error', '10', 'some text'];
const NUMBERS = [0, 1, 2, 3, 4, 10, -1, 250];
/** Events a browser always sends two of, whichever a file listens to: React's onBlur is focusout, which others may write as blur. */
const PAIRS: Readonly<Record<string, readonly [string, string]>> = { focus: ['focus', 'focusin'], focusin: ['focus', 'focusin'], blur: ['blur', 'focusout'], focusout: ['blur', 'focusout'] };
const ALONE = new Set(['mouseenter', 'mouseleave', 'pointerenter', 'pointerleave', 'focus', 'blur', 'scroll', 'load', 'error']);
const MOST = 200;
const drained = (): Promise<void> => new Promise((done) => void setImmediate(done));

/** Stands in a made value for what each side has to have its own of: a function of the parent's, or an object of its. */
class Own {
  constructor(readonly what: 'function' | 'object', readonly name: string) {}
}

/** Each side's own copy of a made value, so that neither can reach the other through it. */
function copyFor(side: Side, v: unknown, component: FormComponent): unknown {
  if (v instanceof Own) return v.what === 'function' ? side.callback(v.name, component) : side.world.foreign(v.name);
  if (Array.isArray(v)) return v.map((x) => copyFor(side, x, component));
  if (typeof v !== 'object' || v === null) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copyFor(side, x, component)]));
}

/** A value of the declared kind. `at` makes what a list tells its rows apart by different in every row. */
function madeOf(type: t.TSType | null, name: string, dice: Dice, unit: FormUnit, at = ''): unknown {
  if (!type || t.isTSUnknownKeyword(type) || t.isTSAnyKeyword(type)) return dice.one(['x', 1, null]);
  if (t.isTSParenthesizedType(type)) return madeOf(type.typeAnnotation, name, dice, unit, at);
  if (t.isTSBooleanKeyword(type)) return dice.chance(0.5);
  if (t.isTSNumberKeyword(type)) return name === 'id' ? Number(`9${at}`) : dice.one(NUMBERS);
  if (t.isTSStringKeyword(type)) return name === 'id' ? `id${at}` : dice.one(WORDS);
  if (t.isTSNullKeyword(type)) return null;
  if (t.isTSUndefinedKeyword(type) || t.isTSVoidKeyword(type)) return undefined;
  if (t.isTSLiteralType(type) && 'value' in type.literal) return type.literal.value;
  if (t.isTSUnionType(type)) return madeOf(dice.one(type.types), name, dice, unit, at);
  if (t.isTSArrayType(type)) return Array.from({ length: dice.below(4) }, (_, i) => madeOf(type.elementType, name, dice, unit, `${at}${i}`));
  const members = t.isTSTypeLiteral(type) ? type.members : null;
  if (members) {
    const out: Record<string, unknown> = {};
    for (const m of members) {
      if (!t.isTSPropertySignature(m) || !t.isIdentifier(m.key)) throw new CannotPlay('a type with something other than members');
      if (m.optional && dice.chance(0.4)) continue;
      out[m.key.name] = madeOf(m.typeAnnotation?.type === 'TSTypeAnnotation' ? m.typeAnnotation.typeAnnotation : null, m.key.name, dice, unit, at);
    }
    return out;
  }
  // `keyof typeof sizes`: the names of an object the file declares
  if (isCallback(type)) return new Own('function', name);
  if (t.isTSTypeOperator(type, { operator: 'keyof' }) && t.isTSTypeQuery(type.typeAnnotation) && t.isIdentifier(type.typeAnnotation.exprName)) {
    const { name: of } = type.typeAnnotation.exprName;
    for (const s of unit.module) {
      const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
      const value = t.isVariableDeclaration(d) && d.declarations.find((x) => t.isIdentifier(x.id, { name: of }))?.init;
      const object = value && (t.isTSAsExpression(value) || t.isTSSatisfiesExpression(value) ? value.expression : value);
      if (object && t.isObjectExpression(object)) return dice.one(object.properties.flatMap((p) => (t.isObjectProperty(p) ? [t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : String((p.key as t.NumericLiteral).value)] : [])));
    }
  }
  if (t.isTSTypeReference(type) && t.isIdentifier(type.typeName)) {
    const { name: named } = type.typeName;
    const [of] = type.typeParameters?.params ?? [];
    if (named === 'RefObject') return { current: new Own('object', `${name}.current`) };
    if (named === 'Array' && of) return madeOf(t.tsArrayType(of), name, dice, unit, at);
    if (named === 'ReactNode') return `<${name}>`;
    for (const d of unit.types) {
      const own = t.isExportNamedDeclaration(d) ? d.declaration : d;
      if (t.isTSTypeAliasDeclaration(own) && own.id.name === named) return madeOf(own.typeAnnotation, name, dice, unit, at);
      if (t.isTSInterfaceDeclaration(own) && own.id.name === named) return madeOf(t.tsTypeLiteral(own.body.body), name, dice, unit, at);
    }
    // a type nothing here says more about: whatever is called on it is written down
    if (!type.typeParameters) return new Own('object', name);
  }
  throw new CannotPlay(`a value of type ${type.type}`);
}

const isCallback = (type: t.TSType | null): boolean => t.isTSFunctionType(type) || (t.isTSParenthesizedType(type) && isCallback(type.typeAnnotation));

interface Event { type: string; key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; text: string }

/** One of the two components, with the world around it. */
class Side {
  readonly world = new World();
  readonly player: Player;
  props: Record<string, unknown> = {};
  /** what the parent changes after it was called; Svelte's props show it at once, the others after the next update */
  private asked: Record<string, unknown> = {};
  private told = 0;
  private calls = 0;
  broken = false;

  constructor(units: readonly FormUnit[], private readonly unit: FormUnit, component: FormComponent, private readonly parentFollows: boolean, private readonly parentFails: boolean, library: Names) {
    this.player = new Player(units, unit, component, () => this.props, this.world, library);
  }

  /** The function a parent gives, which writes down each call and may answer with a new value for the prop it is about. */
  callback(name: string, component: FormComponent): (...args: unknown[]) => void {
    const about = name.replace(/^on/, '').replace(/Change$/, '');
    const prop = about ? about[0]!.toLowerCase() + about.slice(1) : 'value';
    return (...args) => {
      this.world.say(name, args);
      if (this.parentFails && ++this.calls % 3 === 0) throw new Error('the parent fails');
      if (!this.parentFollows || !component.props.some((p) => p.name === prop && !isCallback(p.type))) return;
      if (this.unit.source === 'svelte') this.props = { ...this.props, [prop]: args[0] };
      else this.asked[prop] = args[0];
      this.player.touch();
    };
  }

  /** Runs something, then shows what came of it, and again for whatever waited for a promise. */
  async turn(act: () => unknown): Promise<void> {
    if (this.broken) return;
    try {
      this.world.follow(act());
    } catch (e) {
      this.caught(e);
    }
    for (let i = 0; i < 6; i++) {
      try {
        this.props = { ...this.props, ...this.asked };
        this.asked = {};
        this.player.settle();
      } catch (e) {
        this.caught(e);
        this.broken = true;
        return;
      }
      await drained();
    }
  }

  private caught(e: unknown): void {
    if (e instanceof CannotPlay) throw e;
    this.world.say('throws');
  }

  /** What it did since the last time it was asked, and what it shows now. */
  tell(): string {
    const did = this.world.did.slice(this.told);
    this.told = this.world.did.length;
    return [...did.map((d) => `did ${d}`), `listens to ${this.world.listening()}`, this.broken ? 'shows nothing: it broke' : text(this.player.shown, '', this.world)].join('\n');
  }

  chain(place: readonly number[]): Shown[] {
    const out: Shown[] = [];
    let all = this.player.shown;
    for (const i of place) {
      const next = elementsOf(all)[i];
      if (!next) return [];
      out.push(next);
      all = next.children;
    }
    return out;
  }

  private readonly spent = new WeakMap<object, Set<string>>();

  /** A person does this to an element: the event, and on a box that can be ticked the ones the browser sends with it. */
  act(place: readonly number[], event: Event, bubbles: boolean): void {
    const target = this.chain(place).at(-1);
    if (!target) return;
    const field = this.world.elements.get(target.el)!;
    if (target.attrs.some(([k, v]) => k === 'type' && /checkbox|radio/.test(v)) && /^(click|input|change)$/.test(event.type)) {
      field.checked = !field.checked;
      const { prevented, stopped } = this.send(place, { ...event, type: 'click' }, true);
      if (prevented) field.checked = !field.checked;
      // the browser sends these two in one go, with no code in between
      const after = prevented ? [] : ['input', 'change'].map((type) => this.send(place, { ...event, type }, true).stopped);
      this.world.say('ticking is over', [prevented, stopped, ...after]);
      return;
    }
    if (/^(input|change)$/.test(event.type)) field.value = event.text;
    const both = PAIRS[event.type];
    if (both) {
      // the browser sends the one that stays on the element, then the one that goes up from it
      const [alone, up] = both;
      this.send(place, { ...event, type: alone }, false);
      this.world.say(`${up} is over`, [this.send(place, { ...event, type: up }, true).stopped]);
      return;
    }
    const { prevented, stopped } = this.send(place, event, bubbles);
    // a parent sees whether the event comes to it, and the browser whether it may go on
    this.world.say(`${event.type} is over`, [prevented, stopped]);
  }

  /** Sends an event to an element: down to it, then up from it. */
  private send(place: readonly number[], event: Event, bubbles: boolean): { prevented: boolean; stopped: boolean } {
    let path = this.chain(place);
    const target = path.at(-1);
    if (!target) return { prevented: false, stopped: false };
    // React sends events through a portal to the component around it; on the page there is nothing around it
    const portal = path.findLastIndex((s) => s.tag === '#portal');
    if (this.unit.source !== 'react' && portal >= 0) path = path.slice(portal);
    const state = { stopped: false, prevented: false };
    const e: Record<string, unknown> & { preventDefault(): void; stopPropagation(): void } = {
      $event: true, ...event, target: target.el, currentTarget: null as unknown,
      preventDefault: () => void (state.prevented = true), stopPropagation: () => void (state.stopped = true),
      get defaultPrevented() { return state.prevented; },
      get nativeEvent(): unknown { return e; },
    };
    const visit = (s: Shown, capture: boolean): void => {
      s.handlers.forEach((h, i) => {
        if (h.name !== event.type || h.capture !== capture) return;
        const used = this.spent.get(s.el) ?? new Set();
        this.spent.set(s.el, used);
        if (used.has(`${h.name}${i}`)) return;
        for (const m of h.first) {
          if (m === 'self' && s !== target) return;
          if (m === 'stop') e.stopPropagation();
          if (m === 'prevent') e.preventDefault();
          if (m === 'once') used.add(`${h.name}${i}`);
        }
        e.currentTarget = s.el;
        try {
          this.world.follow(h.run(e));
        } catch (error) {
          this.caught(error);
        }
      });
    };
    for (const s of path) if (!state.stopped && (bubbles || s === target)) visit(s, true);
    for (const s of [...path].reverse()) if (!state.stopped && (bubbles || s === target)) visit(s, false);
    return state;
  }

  /** Sends an event to what the component listens to outside of itself. */
  sendOutside(at: string, event: Event, place: readonly number[] | null): void {
    const target = (place && this.chain(place).at(-1)?.el) ?? this.outside;
    for (const l of [...this.world.listeners]) {
      if (l.target !== at || l.type !== event.type || !this.world.listeners.includes(l)) continue;
      if (l.once) this.world.listeners = this.world.listeners.filter((x) => x !== l);
      let prevented = false;
      this.world.follow(l.run({ $event: true, ...event, target, preventDefault: () => void (prevented = true), stopPropagation: () => {}, get defaultPrevented() { return prevented; } }));
      if (prevented) this.world.say(`${event.type} is prevented`);
    }
  }
  private readonly outside = this.world.element('aside');
}

/** Elements a browser lays out as a block, which has no space before its first word or after its last one. */
const isBlock = (s: Shown): boolean => /^(p|div|li|h[1-6]|button|section|article|header|footer|td|th|figcaption|legend|summary|form|main|nav|aside)$/.test(s.tag) && !s.attrs.some(([k, v]) => (k === 'class' && /(^| )(inline|contents)( |$)|whitespace-pre/.test(v)) || (k === 'style' && /white-space|display/.test(v)));

/** What a page shows. An element a person can be in carries a number, since focus is lost when it is made anew. */
function text(all: readonly (Shown | string)[], margin: string, world: World, inBlock = false): string {
  const out: string[] = [];
  let words = '';
  let first = true;
  const end = (last = false): void => {
    if (inBlock && first) words = words.replace(/^[ \t\n\r\f]+/, '');
    if (inBlock && last) words = words.replace(/[ \t\n\r\f]+$/, '');
    first = false;
    if (words) out.push(margin + JSON.stringify(words));
    words = '';
  };
  for (const s of all) {
    if (typeof s === 'string') words += s;
    else {
      end();
      const since = /^(input|button|a|textarea|select)$/.test(s.tag) || s.attrs.some(([k]) => k === 'tabindex') ? ` #${world.since(s.el)}` : '';
      out.push(`${margin}<${s.tag}${since}${s.attrs.map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join('')}>`);
      const inner = text(s.children, `${margin}  `, world, isBlock(s));
      if (inner) out.push(inner);
    }
  }
  end(true);
  return out.join('\n');
}

interface Target { place: number[]; event: string | null; off: boolean }

function targets(all: readonly (Shown | string)[], at: number[] = []): Target[] {
  return elementsOf(all).flatMap((s, i) => {
    const place = [...at, i];
    const off = s.attrs.some(([k]) => k === 'disabled');
    return [{ place, event: null, off }, ...s.handlers.map((h) => ({ place, event: h.name, off })), ...targets(s.children, place)];
  });
}

export interface Difference { seed: number; after: string[]; react: string; output: string }

/** Plays both with this seed; the first difference, or null when there was none. Throws `CannotPlay` for what it cannot run. */
export async function play(react: readonly FormUnit[], output: readonly FormUnit[], name: string, seed: number, { actions = 14, library = {} }: { actions?: number; library?: Names } = {}): Promise<Difference | null> {
  const dice = new Dice(seed);
  const all = [react, output];
  const units = all.map((side) => side.find((u) => u.components.some((c) => c.name === name))!);
  const components = units.map((u) => u.components.find((c) => c.name === name)!);
  const follows = dice.chance(0.6);
  const fails = dice.chance(0.25);
  const sides = units.map((u, i) => new Side(all[i]!, u, components[i]!, follows, fails, library));
  const [a, b] = sides as [Side, Side];
  const props = [...components[0]!.props, ...components[1]!.props.filter((p) => !components[0]!.props.some((q) => q.name === p.name))];
  // a parent keeps the one function an output or an event of a component has: which one it is cannot be seen from inside
  const renewed = props.filter((p) => !components.some((c) => c.props.some((q) => q.name === p.name && q.listener)));
  // and one that takes what nobody named may be given some of that
  const more = components.every((c) => c.rest || c.fallthrough) && dice.chance(0.5) ? { title: dice.one(WORDS) } : {};
  const after: string[] = [];

  const both = async (what: string, act: (s: Side, i: number) => unknown): Promise<Difference | null> => {
    after.push(what);
    for (const [i, s] of sides.entries()) await s.turn(() => act(s, i));
    const [x, y] = [a.tell(), b.tell()];
    return x === y ? null : { seed, after, react: x, output: y };
  };
  /** Gives these props anew. */
  const give = (some: typeof props) => {
    const made = some.map((p): [string, unknown] => {
      const missing = p.optional && dice.chance(0.4);
      return [p.name, missing ? undefined : madeOf(p.type, p.name, dice, units[0]!)];
    });
    return (s: Side, i: number): void => {
      s.props = { ...more, ...s.props, ...Object.fromEntries(made.map(([k, v]) => [k, copyFor(s, v, components[i]!)])) };
      s.player.touch();
    };
  };
  const event = (type: string): Event => ({ type, key: dice.one(KEYS), ctrlKey: dice.chance(0.3), metaKey: false, shiftKey: dice.chance(0.2), text: dice.one(WORDS) });

  let found = await both('it is shown', give(props));
  for (let n = 0; n < actions && !found && after.length < MOST; n++) {
    if (a.broken && b.broken) return null;
    const there = [...targets(a.player.shown), ...targets(b.player.shown)];
    const handled = there.filter((x) => x.event && !x.off);
    const outside = sides.flatMap((s) => s.world.listeners);
    const roll = dice.next();
    if (handled.length && roll < 0.55) {
      const { place, event: type } = dice.one(handled);
      const bubbles = !ALONE.has(type!);
      const within = there.filter((x) => !x.off && !x.event && x.place.length > place.length && place.every((p, i) => p === x.place[i]));
      const to = bubbles && within.length && dice.chance(0.3) ? dice.one(within).place : place;
      const e = event(type!);
      found = await both(`${type} on ${to.join('/')}`, (s) => s.act(to, e, bubbles));
    } else if (outside.length && roll < 0.7) {
      const { target, type } = dice.one(outside);
      const place = there.length && dice.chance(0.5) ? dice.one(there).place : null;
      const e = event(type);
      found = await both(`${type} on the ${target}`, (s) => s.sendOutside(target, e, place));
    } else if (roll < 0.85) {
      const ms = dice.one([16, 40, 200, 300, 4000]);
      // a timer that starts itself again, or two of itself, would keep a run going for ever
      for (const until = a.world.now + ms; !found && after.length < MOST; ) {
        const due = sides.map((s) => s.world.due(until));
        found = await both(`${ms} ms`, (_, i) => due[i]?.());
        if (!due.some(Boolean)) break;
      }
    } else if (roll < 0.9 && [a, b].some((s) => s.player.handle())) {
      const members = [a, b].flatMap((s) => Object.keys((s.player.handle() ?? {}) as object));
      if (!members.length) continue;
      const member = dice.one(members);
      found = await both(`the parent calls ${member}`, (s) => (s.player.handle() as Record<string, () => unknown>)[member]!());
    } else if (renewed.length) {
      const some = dice.chance(0.5) ? [dice.one(renewed)] : renewed.filter((p) => isCallback(p.type));
      found = await both(`new ${some.map((p) => p.name).join(', ')}`, give(some));
    }
  }
  found ??= await both('it is taken away', (s) => s.player.end());
  for (let i = 0; i < 6 && !found; i++) {
    const due = sides.map((s) => s.world.due(a.world.now + 5000));
    if (!due.some(Boolean)) break;
    found = await both('time after it is gone', (_, i) => due[i]?.());
  }
  return found;
}
