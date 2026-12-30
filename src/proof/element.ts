import * as t from '@babel/types';
import type { At, FormAttr, FormEvent } from '../form/types.js';
import { attributeOf } from './attrs.js';
import { type Bench, found, sameValue, says, spreadOf } from './bench.js';
import { piecesOf, sameClasses } from './classes.js';
import { eventKey, fire, isLeaf, isTick } from './events.js';
import { exampleOf } from './explain.js';
import type { Facts } from './facts.js';
import type { Item, NodeOf, Where } from './items.js';
import { Undecided, Unfollowed, whyOpen } from './kit.js';
import { LABELLED, NAMED } from './phone/page.js';
import { bare } from './forms.js';
import type { Code } from './same-code.js';
import { quote, when } from './say.js';
import { differs, type Found, OK, open } from './sheet.js';
import { domEvent } from '../readers/react/attributes.js';
import { isUnseen, ONLY_REACT, spreadMeansTheSame } from './spreads.js';
import type { Path, State } from './state.js';
import { styleOf, turnedAround } from './styles.js';
import { everyPart, type Term } from './term.js';
import { Witness } from './witness.js';

export type ElementItem = Item & { kind: 'node'; node: NodeOf<'element'> };

/** What an element is given between two spreads of unknown objects. Values are worked out where they are compared. */
interface Layer {
  /** the object spread before these, null for the first layer */
  spread: { value: Term; at: At; joins: boolean } | null;
  own: Map<string, { value: () => Term | 'bare'; at: At }>;
  events: FormEvent[];
}

const SPREAD_NAMES: Record<string, string> = { className: 'class', htmlFor: 'for' };
/** What React's prop for an event is called where that is not the event's own name. */
const NAMED_BY: Record<string, string> = { focusin: 'focus', focusout: 'blur', input: 'change', dblclick: 'doubleclick' };
const FIELDS = new Set(['input', 'textarea', 'select']);
const isReact = (w: Where): boolean => w.scope.file.unit.source === 'react' || w.scope.file.unit.source === 'react-native';

/** Checks one element against the one that stands for it: attributes, class, style, events, ref and motion. */
export class ElementCheck {
  /** why something only one side writes on this element may still be on both, null when it cannot */
  private hidden: ((name: string) => string | null) | null = null;

  constructor(private readonly b: Bench) {}

  check(a: ElementItem, b: ElementItem, facts: Facts, id: string): void {
    let la: Layer[];
    let lb: Layer[];
    try {
      [la, lb] = [this.layers(a), this.layers(b)];
    } catch (e) {
      if (!(e instanceof Unfollowed)) throw e;
      this.b.sheet.check({ id: `${id}/spread`, about: 'view', what: `<${a.node.tag}> is given the same on both sides`, react: a.node.at, output: b.node.at }, () => open(`${whyOpen(e)}.`));
      return;
    }
    this.spreads(la, lb, a, b, facts, id);
    this.withoutUnseen(la, lb);
    this.besideTheRest(la, lb, a, b, id);
    this.hidden = (name) => hiddenPlace(name, la, lb, a, b);
    if (a.node.tag !== 'select' && FIELDS.has(a.node.tag)) this.starts(la, lb, a, b, facts, id);
    for (let i = 0; i < Math.min(la.length, lb.length); i++) {
      const at = (name: string): string => (i ? `${id}/${name} after spread ${i}` : `${id}/${name}`);
      for (const name of new Set([...la[i]!.own.keys(), ...lb[i]!.own.keys()])) if (!name.startsWith('$') && !this.isOwnName(name, la, lb)) this.attribute(name, la[i]!, lb[i]!, a, b, facts, at(name));
      this.events(la[i]!.events, lb[i]!.events, a, b, facts, at);
    }
    if (FIELDS.has(a.node.tag)) this.controlled(la, lb, a, b, facts, id);
    if (la.some((l) => l.own.has(LABELLED)) && lb.some((l) => l.own.has('$controlled'))) {
      this.b.sheet.check({ id: `${id}/name`, about: 'view', what: `a screen reader has a name for <${a.node.tag}>`, react: a.node.at, output: b.node.at }, () =>
        lb.some((l) => l.own.has(NAMED)) ? OK : differs(`a page takes the name of <${a.node.tag}> from its label; a phone has no labels, and the field is given no name.`));
    }
    this.ref(a, b, facts, id);
    motionCheck(this.b, a, b, facts, id);
  }

  /**
   * `defaultValue` says what a field starts with, and what is typed later stays. The other frameworks only have the value
   * itself for it, which is the same as long as it is one constant that is written once.
   */
  private starts(la: Layer[], lb: Layer[], a: ElementItem, b: ElementItem, facts: Facts, id: string): void {
    const { kit, sheet, items } = this.b;
    const { react, output } = says(this.b);
    const tag = `<${a.node.tag}>`;
    const has = (layers: Layer[], name: string): Layer | undefined => layers.find((l) => l.own.has(name));
    for (const [start, now] of [['defaultValue', 'value'], ['defaultChecked', 'checked']] as const) {
      const [ofReact, ofOutput] = [has(la, start), has(lb, now)];
      if (!ofReact || !ofOutput || has(la, now) || has(lb, start) || has(lb, '$controlled')) continue;
      const [x, y] = [ofReact.own.get(start)!, ofOutput.own.get(now)!];
      ofReact.own.delete(start);
      ofOutput.own.delete(now);
      sheet.check({ id: `${id}/${start}`, about: 'view', what: `${tag} starts with the same \`${now}\` and then keeps what a person makes of it`, react: x.at, output: y.at }, () => {
        const [va, vb] = [attributeOf(now, x.value(), items.reading(items.given(a.where, facts))), attributeOf(now, y.value(), items.reading(items.given(b.where, facts)))];
        const hidden = this.hidden?.(now);
        if (hidden) return open(`${react} starts ${tag} with ${quote(va)}, and ${output} writes ${quote(vb)}. ${hidden}`);
        const same = sameValue(this.b, va, vb, facts, () => `${tag} starts with ${quote(va)} in ${react} and with ${quote(vb)} in ${output}`);
        if (!same.ok) return same;
        if (va.t !== 'const') {
          let given = false;
          everyPart(va, (p) => void (given ||= p.t === 'sym' && p.role === 'prop'));
          const reason = `${react} starts ${tag} with ${quote(va)} and then leaves it alone; ${output} writes it again whenever it changes, over what was typed.`;
          return given ? differs(reason) : open(reason);
        }
        if (la.length > 1 || lb.length > 1) return open(`other attributes are spread on ${tag}, and ${output} may write its \`${now}\` again together with them, over what was typed.`);
        if (b.where.scope.file.unit.source === 'vue') return open(`${output} writes the \`${now}\` of ${tag} once in a template, and on every render when \`h()\` makes the element. The checker does not know which one it is.`);
        return kit.by('constant-start'), OK;
      });
    }
  }

  /** A phone's file names a part itself where a page has its name from a label beside it. */
  private isOwnName(name: string, la: Layer[], lb: Layer[]): boolean {
    if (name !== 'aria-label' || la.some((l) => l.own.has(name)) || !lb.some((l) => l.own.has(NAMED))) return false;
    this.b.sheet.outside.add('The name a screen reader says for a part that has none of its own in React: a page takes it from the label beside the part, a phone is told it.');
    return true;
  }

  // ---- what stands where ----

  /** The attributes in the order they win: a later one replaces an earlier one, and a spread what stands before it. */
  private layers(item: ElementItem): Layer[] {
    const { node, where } = item;
    const { kit, items } = this.b;
    const react = isReact(where);
    const layers: Layer[] = [{ spread: null, own: new Map(), events: [] }];
    /** the layer each attribute starts in, to place the events between them */
    const start: number[] = [];
    const put = (name: string, value: () => Term | 'bare', at: At, joins = !react): void => {
      const { own } = layers.at(-1)!;
      const before = own.get(name);
      const text = (v: Term | 'bare'): Term => (v === 'bare' ? kit.const('') : v);
      // a template may give a class or style in several pieces, which all count
      const pieces = before && joins && (name === 'class' || name === 'style');
      own.set(name, { value: pieces ? () => kit.list([text(before.value()), text(value())]) : value, at: before?.at ?? at });
    };
    const spread = (value: Term, at: At, joins: boolean): void => {
      const { own } = layers.at(-1)!;
      if (value.t === 'const' && typeof value.value !== 'string') return;
      if (value.t === 'record' && value.entries.every((e) => !e.key || (e.key.t === 'const' && !/^on[A-Z]/.test(String(e.key.value))))) {
        for (const e of value.entries) {
          if (!e.key) spread(e.value, at, joins);
          else {
            const name = String((e.key as Term & { t: 'const' }).value);
            if (ONLY_REACT.has(name)) throw new Undecided(`\`${name}\` in an object spread on <${node.tag}> is something of its own in React only`);
            put(SPREAD_NAMES[name] ?? (name.includes('-') ? name : name.toLowerCase()), () => e.value, at, joins);
          }
        }
        return;
      }
      // `{...(on && { id: 'x' })}`: each attribute is there or not, over what stood before
      if (value.t === 'choice' && !joins && [value.yes, value.no].every((v) => v === value.test || (v.t === 'const' && typeof v.value !== 'string') || (v.t === 'record' && v.entries.every((e) => e.key?.t === 'const' && !/^on[A-Z]/.test(String(e.key.value)))))) {
        const side = (v: Term): Map<string, Term> => new Map(v.t === 'record' ? v.entries.map((e) => [String((e.key as Term & { t: 'const' }).value), e.value]) : []);
        const [yes, no] = [side(value.yes), side(value.no)];
        for (const raw of new Set([...yes.keys(), ...no.keys()])) {
          const name = SPREAD_NAMES[raw] ?? (raw.includes('-') ? raw : raw.toLowerCase());
          const before = own.get(name);
          const other = (): Term => {
            const v = before?.value();
            return v === 'bare' ? kit.true : (v ?? kit.undefined);
          };
          own.set(name, { value: () => kit.choice(value.test, yes.get(raw) ?? other(), no.get(raw) ?? other()), at });
        }
        return;
      }
      layers.push({ spread: { value, at, joins }, own: new Map(), events: [] });
    };
    for (const [i, attr] of node.attrs.entries()) {
      start.push(layers.length - 1);
      const given = attr.name === '...' ? spreadOf(this.unreplaced(kit.under(items.value(attr.value, where), where.st.facts), node, i)) : null;
      if (given) spread(given.value, attr.at, given.joins);
      else put(attr.name, () => (attr.value === true ? 'bare' : items.value(attr.value, where)), attr.at);
    }
    start.push(layers.length - 1);
    for (const e of node.events) layers[start[e.after ?? 0] ?? 0]!.events.push(e);
    // what is written after a spread replaces the same thing before it
    for (let i = layers.length - 1; i > 0; i--) for (const name of layers[i]!.own.keys()) for (let j = 0; j < i; j++) layers[j]!.own.delete(name);
    this.beforeTheRest(layers, where);
    return layers;
  }

  /** `{...{ ...rest, onClick }} onClick={own}`: a handler written after the object is the only one of its event, so the one in it is never heard. */
  private unreplaced(value: Term, node: NodeOf<'element'>, at: number): Term {
    if (value.t !== 'record') return value;
    const isReplaced = (name: string): boolean => /^on[A-Z]/.test(name) && node.events.some((e) => !e.capture && e.after !== undefined && e.after > at && e.name === domEvent(name, node.tag, undefined).name);
    const entries = value.entries.filter((e) => !(e.key?.t === 'const' && isReplaced(String(e.key.value))));
    if (entries.length === value.entries.length) return value;
    const [only] = entries;
    return entries.length === 1 && !only!.key ? only!.value : this.b.kit.record(entries);
  }

  /**
   * A handler written after the rest of the props is the only one in React. A listener beside a spread directive is heard
   * as well as what the directive sets. They do the same as long as a parent gives no such handler in the rest, which
   * nothing here can tell: the two are compared, and that is said.
   */
  private besideTheRest(la: Layer[], lb: Layer[], a: ElementItem, b: ElementItem, id: string): void {
    for (const [one, two, item] of [[la, lb, b], [lb, la, a]] as const) {
      if (two.length < 2) continue;
      for (const layer of one.slice(1)) {
        if (layer.spread!.value.t !== 'sym') continue;
        for (const e of [...layer.events]) {
          const beside = two[0]!.events.find((x) => x.name === e.name && x.after === undefined && !x.capture);
          if (!beside || e.capture || one[0]!.events.some((x) => x.name === e.name)) continue;
          layer.events = layer.events.filter((x) => x !== e);
          one[0]!.events.push(e);
          this.b.sheet.check({ id: `${id}/${e.name} beside the rest`, about: 'events', what: `\`${e.name}\` on <${item.node.tag}> has one handler`, react: a.node.at, output: b.node.at }, () =>
            open(`a parent that gives a handler for \`${e.name}\` among the props that are spread here has it run beside the one written after them. Where the spread comes first and the handler replaces it, only the last one runs.`));
        }
      }
    }
  }

  /**
   * The rest of the props holds none that the component names, so what an element is given under such a name is the same
   * before the rest and after it. It is looked at as if it stood before, wherever each side has it.
   */
  private beforeTheRest(layers: Layer[], { scope }: Where): void {
    if (!('props' in scope.of)) return;
    const named = new Set(scope.of.props.map((p) => p.name.toLowerCase()));
    const has = (name: string): boolean => named.has(name) || (name === 'class' && named.has('classname')) || (name === 'for' && named.has('htmlfor'));
    const heard = (event: string): boolean => [event, NAMED_BY[event]].some((n) => n !== undefined && named.has(`on${n}`));
    const [first, ...later] = layers;
    for (const layer of later) {
      const { value } = layer.spread!;
      if (value.t !== 'sym' || value.role !== 'rest') return;
      for (const [name, given] of [...layer.own]) {
        if (!has(name)) continue;
        this.b.kit.by('rest-holds-no-named-prop');
        layer.own.delete(name);
        first!.own.set(name, given);
      }
      const moved = layer.events.filter((e) => !e.capture && heard(e.name) && !first!.events.some((f) => f.name === e.name));
      if (!moved.length) continue;
      this.b.kit.by('rest-holds-no-named-prop');
      first!.events.push(...moved);
      layer.events = layer.events.filter((e) => !moved.includes(e));
    }
  }

  private spreads(la: Layer[], lb: Layer[], a: ElementItem, b: ElementItem, facts: Facts, id: string): void {
    const { react, output } = says(this.b);
    for (let i = 1; i < Math.max(la.length, lb.length); i++) {
      const [x, y] = [la[i]?.spread, lb[i]?.spread];
      this.b.sheet.check({ id: `${id}/spread ${i}`, about: 'view', what: `the same object is spread on <${a.node.tag}>`, react: x?.at ?? a.node.at, output: y?.at ?? b.node.at }, () => {
        if (!x || !y) {
          const [{ value }, one, other] = x ? [x, react, output] : [y!, output, react];
          const said = `${one} spreads ${quote(value)} on <${a.node.tag}>; ${other} does not.`;
          return isUnseen(this.b.kit, value) ? open(`${said} Nothing here shows what is in it.`) : differs(said);
        }
        const same = sameValue(this.b, x.value, y.value, facts, () => `${react} spreads ${quote(x.value)} on <${a.node.tag}> where ${output} spreads ${quote(y.value)}`);
        // two objects nobody can look into may still hold the same attributes
        if (!same.ok && same.sure && [x.value, y.value].some((v) => v.t !== 'record' && v.t !== 'const')) return open(same.reason, same.react, same.output);
        if (same.ok) spreadMeansTheSame(this.b, x.value, a.where.scope, `<${a.node.tag}>`);
        // a handler is always the one of the newest render, which comparing two functions as values does not know
        else if (holdsHandler(x.value) && holdsHandler(y.value)) return open(`handlers in an object spread on <${a.node.tag}> are only compared as values, and as values they are not the same.`);
        return same.ok && x.joins !== y.joins ? this.joinedByVue(la, lb, a, b, y.joins) : same;
      });
    }
  }

  /**
   * Only one side spreads objects, and nothing shows what is in them (`v-bind="given"`, what another component hands to its
   * slot). That is an open question of its own, so what the element is given beside them is compared as if they were not there.
   */
  private withoutUnseen(la: Layer[], lb: Layer[]): void {
    for (const [one, two] of [[la, lb], [lb, la]] as const) {
      if (one.length < 2 || two.length > 1 || !one.slice(1).every((l) => isUnseen(this.b.kit, l.spread!.value))) continue;
      for (const { own, events } of one.splice(1)) {
        for (const [name, given] of own) one[0]!.own.set(name, given);
        one[0]!.events.push(...events);
      }
    }
  }

  /**
   * React lets the later of two attributes win, whatever it is. Vue joins class, style and listeners that come from
   * `$attrs` with the element's own, in any order. That is only the same when the parent has no way to give one.
   */
  private joinedByVue(la: Layer[], lb: Layer[], a: ElementItem, b: ElementItem, isOutput: boolean): Found {
    const vue = isOutput ? says(this.b).output : says(this.b).react;
    const { of } = (isOutput ? a : b).where.scope;
    const props = new Set('props' in of ? of.props.map((p) => p.name.toLowerCase()) : []);
    const own = (name: string): boolean => [...la, ...lb].some((l) => l.own.has(name));
    const joined = [
      ...(own('class') && !props.has('classname') && !props.has('class') ? ['class'] : []),
      ...(own('style') && !props.has('style') ? ['style'] : []),
      ...[...new Set([...a.node.events, ...b.node.events].map((e) => e.name))].filter((n) => ![n, n.replace(/^focusin$/, 'focus').replace(/^focusout$/, 'blur'), n === 'input' ? 'change' : n].some((k) => props.has(`on${k}`))),
    ];
    if (!joined.length) return OK;
    const others = joined.filter((n) => n !== 'input');
    const sentences = [
      ...(others.length ? [`when a parent gives <${a.node.tag}> its own ${others.map((n) => `\`${n}\``).join(' or ')}, React lets the later one win and ${vue} joins the two.`] : []),
      // the form has one name for both of React's handlers, and only one of them is replaced
      ...(joined.length > others.length ? [`when a parent gives <${a.node.tag}> its own \`onInput\`, ${vue} runs it and the one of the element in the order they are written; React runs it before an \`onChange\` of the element, and in place of an \`onInput\`.`] : []),
    ];
    return open(sentences.join(' '));
  }

  // ---- attributes ----

  private attribute(name: string, la: Layer, lb: Layer, a: ElementItem, b: ElementItem, facts: Facts, id: string): void {
    const { kit, sheet, items } = this.b;
    const [x, y] = [la.own.get(name), lb.own.get(name)];
    const tag = `<${a.node.tag}>`;
    const { react, output } = says(this.b);
    const about = name === 'style' ? 'style' : 'view';
    const code = (n: ElementItem): t.Node | null => {
      const v = n.node.attrs.find((at) => at.name === name)?.value;
      return v && v !== true ? v : null;
    };
    sheet.check({ id, about, what: `${quote(name)} of ${tag} is the same`, react: x?.at ?? a.node.at, output: y?.at ?? b.node.at, asWritten: t.isStringLiteral(code(a)) && t.isStringLiteral(code(b)) }, () => {
      const at = { a: items.reading(items.given(a.where, facts)), b: items.reading(items.given(b.where, facts)) };
      const raw = (v: typeof x): Term => {
        const value = v?.value();
        return value === undefined ? kit.undefined : value === 'bare' ? kit.true : value;
      };
      if (name === 'class') return this.classes(raw(x), raw(y), at.a, at.b, facts, tag);
      if (name === 'style') return this.styles(raw(x), raw(y), a.where, b.where, facts, tag);
      if (name === 'autofocus' && (x || y)) {
        const [va, vb] = [attributeOf(name, x?.value() ?? kit.undefined, at.a), attributeOf(name, y?.value() ?? kit.undefined, at.b)];
        if (va === kit.undefined && vb === kit.undefined) return OK;
        return open(`React puts the focus on ${tag} each time it appears; the plain \`autofocus\` attribute only does so when nothing on the page has had the focus yet.`);
      }
      const va = attributeOf(name, x?.value() ?? kit.undefined, at.a);
      const vb = attributeOf(name, y?.value() ?? kit.undefined, at.b);
      const told = (v: Term): string => (v === kit.undefined ? 'leaves it out' : v === kit.true ? 'has it on' : `sets it to ${quote(v)}`);
      const same = sameValue(this.b, va, vb, facts, () => `${quote(name)} of ${tag} is not the same: ${react} ${told(va)}, ${output} ${told(vb)}`);
      const place = !same.ok && same.sure && (!x || !y) ? this.hidden?.(name) : null;
      return place && !same.ok ? { ...same, sure: false, reason: `${same.reason} ${place}` } : same;
    });
  }

  private classes(x: Term, y: Term, ra: Parameters<typeof attributeOf>[2], rb: Parameters<typeof attributeOf>[2], facts: Facts, tag: string): Found {
    const { kit, comparer, link } = this.b;
    // the same code is still not the same class when it gives a list, which only templates take apart
    piecesOf(x, ra);
    if (comparer.values(x, y, facts, link).same) return OK;
    const r = sameClasses(x, y, ra, rb, (p, q, f) => comparer.values(p, q, f, link).same);
    if (r === true) {
      if (x === kit.undefined || y === kit.undefined) kit.by('empty-class');
      return OK;
    }
    const { react, output } = says(this.b);
    const list = (names: string[]): string => names.map((n) => (n.startsWith('`') ? n : `\`${n}\``)).join(', ');
    const said = [r.a.length ? `${react} gives ${tag} the class ${list(r.a)} that ${output} does not` : '', r.b.length ? `${output} gives ${tag} the class ${list(r.b)} that ${react} does not` : ''].filter(Boolean).join(', and ');
    // names against names differ in an example of the case; against a value nobody knows they may still be the same
    const example = r.sure ? new Witness(this.b.declared, 'props', undefined, kit.unsettled).forValues(kit.const(1), kit.const(2), r.facts.literals) : null;
    return { ok: false, sure: example !== null, reason: `${said}${when(r.facts)}${exampleOf(example, true)}.` };
  }

  private styles(x: Term, y: Term, wa: Where, wb: Where, facts: Facts, tag: string): Found {
    const { kit, items } = this.b;
    const { react, output } = says(this.b);
    const ask = (v: Term): Term | null => {
      if (v.t === 'choice') return v.test;
      const inner = v.t === 'record' ? v.entries.filter((e) => !e.key).map((e) => e.value) : v.t === 'list' ? v.items : [];
      for (const i of inner) {
        const q = ask(i);
        if (q) return q;
      }
      return null;
    };
    const look = (p: Term, q: Term, f: Facts, depth: number): Found => {
      const [u, v] = [kit.under(p, f), kit.under(q, f)];
      if (u === v && u.t !== 'record' && u.t !== 'list' && u.t !== 'glue') return OK;
      const test = ask(u) ?? ask(v);
      if (test) {
        if (depth > 8) throw new Unfollowed('the style asks more conditions than the checker follows');
        for (const c of kit.cases(kit.question(test, f), f)) {
          const r = look(p, q, c.facts, depth + 1);
          if (!r.ok) return r;
        }
        return kit.by('case-by-case'), OK;
      }
      const [ra, rb] = [styleOf(u, items.reading(items.given(wa, f))), styleOf(v, items.reading(items.given(wb, f)))];
      if (ra.length !== rb.length) return open(`a style from outside is put on ${tag} on one side only.`);
      for (let i = 0; i < ra.length; i++) {
        const [m, n] = [ra[i]!, rb[i]!];
        if (m.from && n.from) {
          const same = sameValue(this.b, m.from, n.from, f, () => `the style of ${tag} starts from another object`);
          if (!same.ok) return same;
        }
        for (const name of new Set([...m.props.keys(), ...n.props.keys()])) {
          const [vm, vn] = [m.props.get(name) ?? kit.undefined, n.props.get(name) ?? kit.undefined];
          const told = (z: Term): string => (z === kit.undefined ? 'does not set it' : `sets it to ${quote(z)}`);
          const same = sameValue(this.b, vm, vn, f, () => `the style property ${quote(name)} of ${tag} is not the same: ${react} ${told(vm)}, ${output} ${told(vn)}`);
          if (!same.ok) return same;
        }
        const turned = turnedAround(m, n);
        if (turned) return differs(`the style of ${tag} sets ${quote(turned[0])} and ${quote(turned[1])} in another order, and the later one wins.`);
      }
      return OK;
    };
    return look(x, y, facts, 0);
  }

  // ---- events ----

  private events(ea: FormEvent[], eb: FormEvent[], a: ElementItem, b: ElementItem, facts: Facts, id: (name: string) => string): void {
    const { kit, sheet, comparer, link } = this.b;
    const group = (list: FormEvent[], item: ElementItem): Map<string, FormEvent[]> => {
      const out = new Map<string, FormEvent[]>();
      for (const e of list) {
        const { key } = eventKey(e, item.node);
        const full = e.capture ? `${key} (capture)` : key;
        out.set(full, [...(out.get(full) ?? []), e]);
      }
      return out;
    };
    const [ga, gb] = [group(ea, a), group(eb, b)];
    for (const name of new Set([...ga.keys(), ...gb.keys()])) {
      const [xs, ys] = [ga.get(name) ?? [], gb.get(name) ?? []];
      sheet.check({ id: id(name), about: 'events', what: `\`${name}\` on <${a.node.tag}> does the same`, react: xs[0]?.at ?? a.node.at, output: ys[0]?.at ?? b.node.at }, () => {
        kit.by('handler-does-the-same');
        for (const [list, item] of [[xs, a], [ys, b]] as const) for (const e of list) if (eventKey(e, item.node).by) kit.by(eventKey(e, item.node).by!);
        const event = kit.sym('event', '0');
        const run = (list: FormEvent[], item: ElementItem, stopsAtError = false) => (st: State): Path[] => {
          st.vars = new Map(item.where.st.vars);
          st.leaf = isLeaf(item.node);
          return fire(comparer.runner, list, item.where, event, st, stopsAtError);
        };
        // code that is the same as written also does the same when it is given the same event
        const [x, y] = [xs, ys].map((l) => (l.length === 1 && !l[0]!.first.length ? l[0]!.handler : null));
        const written: [Code, Code] | undefined = x && y ? [{ node: x, env: a.where.env, vars: a.where.st.vars }, { node: y, env: b.where.env, vars: b.where.st.vars }] : undefined;
        // several listeners on one side and one handler that calls them all on the other are first compared as if none failed
        const joined = xs.length !== ys.length && xs.length > 0 && ys.length > 0;
        const alike = (stopsAtError: boolean): Found => found(comparer.runs(run(xs, a, stopsAtError), run(ys, b, stopsAtError), link, 'ignored', facts, written, !!written), () => 'the handlers do not do the same', xs[0]?.handler, ys[0]?.handler);
        const same = alike(joined);
        if (!same.ok && same.sure && (!xs.length || !ys.length)) {
          const { react, output } = says(this.b);
          const place = this.hidden?.(name) ?? null;
          return { ...same, sure: place === null, reason: `${xs.length ? react : output} listens to \`${name}\` on <${a.node.tag}> and ${xs.length ? output : react} does not: ${same.reason}${place ? ` ${place}` : ''}` };
        }
        if (!same.ok) return same;
        if (joined && !alike(false).ok) {
          const { react, output } = says(this.b);
          const [more, less] = xs.length > ys.length ? [react, output] : [output, react];
          return open(`the two sides part when one of the handlers of \`${name}\` throws: ${more} then still runs those after it, and ${less} does not.`);
        }
        if (xs.length && ys.length && xs.some((e) => e.passive) !== ys.some((e) => e.passive)) {
          const prevents = run(xs, a)(this.settled(facts)).some((p) => p.state.trace.some((o) => o.kind === 'call' && o.fn.t === 'const' && o.fn.value === 'preventDefault'));
          if (prevents) return open('the handler calls preventDefault, which does nothing in a passive listener, and only one side listens passively.');
          kit.by('passive-does-not-matter');
        }
        return OK;
      });
    }
  }

  private settled(facts: Facts): State {
    const st = this.b.items.start(this.b.link.a.scope, facts).st;
    st.render = false;
    return st;
  }

  /**
   * React puts the state back into a field it controls after every event. The others leave what the person typed until
   * the state changes. The two agree when the handler always leads to a state that shows exactly what the field holds.
   */
  private controlled(la: Layer[], lb: Layer[], a: ElementItem, b: ElementItem, facts: Facts, id: string): void {
    const { kit, sheet, items, comparer } = this.b;
    const tick = isTick(a.node);
    const name = tick ? 'checked' : 'value';
    const shown = la.map((l) => l.own.get(name)).find(Boolean);
    const other = lb.map((l) => l.own.get(name)).find(Boolean);
    if (!shown || !other || lb.some((l) => l.own.has('$controlled'))) return;
    sheet.check({ id: `${id}/${name} after typing`, about: 'events', what: `the field shows the same after someone ${tick ? 'ticks it' : 'types'}`, react: shown.at, output: other.at }, () => {
      const start = shown.value();
      if (start === 'bare' || start === kit.undefined || start === kit.const(null)) return OK;
      const readonly = la.some((l) => l.own.has('readonly') || l.own.has('disabled'));
      const edits = b.node.events.filter((e) => ['input', 'change'].includes(e.name));
      const back = `React puts ${quote(start)} back into the field after each event; the other side leaves what was typed`;
      if (!edits.length) return readonly ? OK : open(`${back}, and nothing stores it.`);
      const event = kit.sym('event', '0');
      // while listeners run, an event always has both elements it speaks of
      const known = ['target', 'currentTarget'].reduce((f, k) => f.assume(kit.get(event, kit.const(k)), true) ?? f, facts);
      const st = this.settled(known);
      st.vars = new Map(b.where.st.vars);
      st.leaf = true;
      const code = b.node.attrs.find((x) => x.name === name)?.value;
      if (!code || code === true) return open(`${back}.`);
      const radio = tick && b.node.attrs.some((x) => x.name === 'type' && t.isStringLiteral(x.value as t.Node, { value: 'radio' }));
      const before = items.value(code, b.where);
      const typed = (v: Term, now: Facts): boolean => {
        const x = kit.under(v, now);
        if (x.t === 'choice') return [...kit.cases(x.test, now)].every((c) => typed(c.truth ? x.yes : x.no, c.facts));
        const isTyped = x.t === 'get' && x.key.t === 'const' && x.key.value === name && x.object.t === 'get' && x.object.object === event && x.object.key.t === 'const' && /^(target|currentTarget)$/.test(String(x.object.key.value));
        // the field showed the old state, and a click turned it around; a radio only ever turns on
        return isTyped || (tick && (x === kit.under(kit.not(before), now) || (radio && now.truth(x) === true)));
      };
      const wrong = fire(comparer.runner, edits, b.where, event, st).flatMap((path) => {
        const after = this.shownAfter(path, code, b.where);
        return typed(after, path.state.facts) ? [] : [{ path, after }];
      });
      for (const w of wrong) {
        const seen = this.leftAsTyped(name, a, { ...w, item: b, before, typed: tick ? (radio ? kit.true : kit.not(before)) : kit.get(kit.get(event, kit.const('target')), kit.const(name)) }, event);
        if (seen !== null) return differs(`${back}${when(w.path.state.facts)}, and nothing makes it show the state again${seen}.`);
      }
      if (wrong.length) return open(`${back}${when(wrong[0]!.path.state.facts)}, where the handler does not store exactly that.`);
      kit.by('shown-as-typed');
      return OK;
    });
  }

  /** What a field is given once an event has been handled. */
  private shownAfter(p: Path, code: t.Expression, where: Where): Term {
    const after = p.state.fork();
    after.render = true;
    after.vars = new Map(where.st.vars);
    return this.b.comparer.runner.values.value(code, where.env, after);
  }

  /**
   * An example in which React shows its state again and the other side what was typed, in words, or null when there is
   * none for certain. A parent may always leave the props as they were. A box is only written when its value is another
   * one than before; a text field is also written when anything else makes the component render, so for that one the
   * handler must not have stored anything at all.
   */
  private leftAsTyped(name: 'value' | 'checked', a: ElementItem, there: { path: Path; after: Term; item: ElementItem; before: Term; typed: Term }, event: Term): string | null {
    const { kit, comparer, link } = this.b;
    const known = there.path.state.facts;
    // what the handler found in the field is what was typed
    const asked = new Set<Term>();
    for (const x of [there.after, ...known.literals.map((l) => l.term)]) everyPart(x, (p) => void asked.add(p));
    const inField = ['target', 'currentTarget'].map((k) => kit.get(kit.get(event, kit.const(k)), kit.const(name))).filter((x) => x !== there.typed && asked.has(x));
    const facts = inField.reduce<Facts | null>((f, x) => f && f.assume(kit.equal(x, there.typed), true), known);
    if (!facts) return null;
    const start = this.settled(facts);
    const storesNothing = (p: Path): boolean => [...p.state.latest].every(([n, v]) => start.latest.get(n) === v);
    // when something was stored, an effect may store more once the page shows it
    const hasEffects = [a.where, there.item.where].some(({ scope }) => scope.steps.some((s) => s.kind === 'effect' && s.deps !== 'mount'));
    const isTold = (p: Path): boolean => p.end.how === 'normal' && (storesNothing(p) || (name === 'checked' && !hasEffects));
    if (!isTold(there.path)) return null;
    const other = kit.choice(kit.equal(there.after, there.before), there.typed, there.after);
    start.vars = new Map(a.where.st.vars);
    start.leaf = true;
    const edits = a.node.events.filter((e) => ['input', 'change'].includes(e.name));
    // React shows what was stored; where that is the same on both sides, it is what the output is given (`after`)
    const stored = (n: string, p: Path): Term | undefined => p.state.latest.get(n) ?? start.latest.get(n);
    const storesTheSame = (p: Path): boolean => [...new Set([...p.state.latest.keys(), ...there.path.state.latest.keys()])].every((n) => {
      const [v, w] = [stored(n, p), stored(n, there.path)];
      return v === w || (!!v && !!w && comparer.values(v, w, p.state.facts, link).same);
    });
    for (const p of fire(comparer.runner, edits, a.where, event, start)) {
      if (!isTold(p) || !storesTheSame(p)) return null;
      const example = comparer.exampleFor(there.after, other, p.state.facts);
      if (example) return exampleOf(example, true);
    }
    return null;
  }

  // ---- ref ----

  private ref(a: ElementItem, b: ElementItem, facts: Facts, id: string): void {
    if (!a.node.ref && !b.node.ref) return;
    const { react, output } = says(this.b);
    this.b.sheet.check({ id: `${id}/ref`, about: 'refs', what: `the refs of <${a.node.tag}> hold it on both sides`, react: a.node.ref ?? a.node.at, output: b.node.ref ?? b.node.at }, () => {
      if (!a.node.ref) return differs(`${output} keeps <${b.node.tag}> in a ref; ${react} does not.`);
      if (!b.node.ref) return differs(`${react} keeps <${a.node.tag}> in a ref; ${output} does not.`);
      return sameRef(this.b, a.node.ref, a.where, b.node.ref, b.where, facts, `<${a.node.tag}>`);
    });
  }
}

/**
 * Two refs are the same when giving them the element, and taking it back, does the same.
 *
 * How often a function is given the element is each framework's own business: React does it again after every render that
 * made the function anew, with null in between, and Vue after every update, without the null. So a function is only
 * followed when being given the same element once more changes nothing.
 */
export function sameRef(b: Bench, x: t.Expression, wx: Where, y: t.Expression, wy: Where, facts: Facts, tag: string): Found {
  const { kit, comparer, link } = b;
  const { react, output } = says(b);
  const run = (code: t.Expression, w: Where, node: Term) => (st: State): Path[] => {
    st.vars = new Map(w.st.vars);
    return comparer.runner.evaluate(code, w.env, st).flatMap((o): Path[] => {
      if (o.threw) return [{ state: o.st, end: { how: 'throw', value: o.value, at: o.threw } }];
      if (o.value.t === 'sym' && o.value.role === 'ref') {
        o.st.latest.set(o.value.name, node);
        return [{ state: o.st, end: { how: 'normal' } }];
      }
      if (o.value.t !== 'closure') throw new Unfollowed(`${quote(o.value)} is given as a ref`);
      kit.by('attach-by-function');
      const { closure } = o.value;
      return comparer.runner.call(closure, [node], o.st).map((p) => {
        const next = p.state.fork();
        // storing the element in one place does not change where that place is
        if (p.state.trace.length === 1) [next.epoch, next.changed] = [o.st.epoch, o.st.changed];
        if (!comparer.runner.call(closure, [node], next).every((again) => changesNothing(p, again))) throw new Undecided('a ref function does more than keep the element, and React and the other frameworks do not call one equally often');
        if (p.end.how === 'return' && p.end.value !== kit.undefined && !isAssigned(o.value, p.end.value, node)) throw new Unfollowed('a ref function gives back a cleanup');
        return p;
      });
    });
  };
  // the same thing given as a ref (a prop, what a hook gave) does the same whatever it is
  const [vx, vy] = [x, y].map((code, i) => comparer.runner.values.value(code, (i ? wy : wx).env, (i ? wy : wx).st)) as [Term, Term];
  if (vx === vy && vx.t !== 'closure') {
    if (vx.t !== 'sym' || vx.role !== 'ref') b.sheet.outside.add(`${quote(vx)}, given as a ref, does nothing more when it is given the same element again.`);
    return OK;
  }
  for (const node of [kit.sym('arg', 'node'), kit.const(null)]) {
    const same = found(comparer.runs(run(x, wx, node), run(y, wy, node), link, 'ignored', facts), () => `${react} keeps ${tag} in ${quote(vx)}, ${output} in ${quote(vy)}`);
    if (!same.ok) return same;
  }
  return OK;
}

/** Whether a run that starts where another one ended leaves everything as that one did, and does nothing but store it again. */
function changesNothing(first: Path, again: Path): boolean {
  const done = first.state.trace;
  const more = again.state.trace.slice(done.length);
  const stored = more.every((o) => o.kind === 'set' && done.some((d) => d.kind === 'set' && d.object === o.object && d.key === o.key && d.value === o.value));
  const { latest } = again.state;
  return stored && done.every((d) => d.kind === 'set') && (again.end.how === 'throw') === (first.end.how === 'throw') && [...latest].every(([name, v]) => first.state.latest.get(name) === v);
}

/** `node => (ref.current = node)` gives the node back without meaning it. */
const isAssigned = (fn: Term, value: Term, node: Term): boolean => value === node && fn.t === 'closure' && !t.isBlockStatement(fn.closure.node.body);

/**
 * How many spreads are written after something, and could replace it. What has no place (`after` left out) stands
 * between the tags, or in a node without a spread, and nothing replaces it.
 */
export function spreadsAfter(attrs: readonly FormAttr[], after: number | undefined): number {
  return after === undefined ? 0 : attrs.slice(after).filter((a) => a.name === '...').length;
}

/** Where an attribute or listener that one side does not write can still come from: an object nobody can look into, or a ref function that sets it. */
function hiddenPlace(name: string, la: Layer[], lb: Layer[], a: ElementItem, b: ElementItem): string | null {
  if ([...la, ...lb].some((l) => l.spread?.value.t === 'call')) return 'It may be in the object that is spread on the element.';
  const byRef = [a, b].some(({ node }) => node.ref && !t.isIdentifier(bare(node.ref)));
  return byRef && /^(default)?(value|checked)$/i.test(name) ? 'The function given as a ref may set it.' : null;
}

const holdsHandler = (v: Term): boolean => (v.t === 'record' ? v.entries.some((e) => e.key?.t === 'const' && /^on[A-Z]/.test(String(e.key.value))) : v.t === 'choice' && (holdsHandler(v.yes) || holdsHandler(v.no)));

const attrsOf = (node: (Item & { kind: 'node' })['node']): readonly FormAttr[] => (node.kind === 'element' ? node.attrs : node.kind === 'component' ? node.props : []);

/** The props an animation library is given: the same ones, with the same values. */
export function motionCheck(b: Bench, a: Item & { kind: 'node' }, c: Item & { kind: 'node' }, facts: Facts, id: string): void {
  const props = (i: Item & { kind: 'node' }): { name: string; value: t.Expression; after?: number; at: At }[] => ('motion' in i.node ? (i.node.motion?.props ?? []) : []);
  const [xs, ys] = [props(a), props(c)];
  const { react, output } = says(b);
  for (const name of new Set([...xs, ...ys].map((p) => p.name))) {
    const [x, y] = [xs.findLast((p) => p.name === name), ys.findLast((p) => p.name === name)];
    b.sheet.check({ id: `${id}/motion ${name}`, about: 'motion', what: `the motion prop \`${name}\` is the same`, react: x?.at ?? a.node.at, output: y?.at ?? c.node.at }, () => {
      const [vx, vy] = [x ? b.items.value(x.value, a.where) : b.kit.undefined, y ? b.items.value(y.value, c.where) : b.kit.undefined];
      const told = (v: Term): string => (v === b.kit.undefined ? 'does not give it' : `gives it ${quote(v)}`);
      const [over, under] = [spreadsAfter(attrsOf(a.node), x?.after), spreadsAfter(attrsOf(c.node), y?.after)];
      // first with a parent that gives nothing more, then with one that does
      const same = sameValue(b, vx, vy, facts, () => `the motion prop \`${name}\` is not the same: ${react} ${told(vx)}, ${output} ${told(vy)}`);
      if (!same.ok || over === under) return same;
      return open(`${over > under ? react : output} spreads props after \`${name}\`, which replace it when they have one, and ${over > under ? output : react} does not.`);
    });
  }
}

/** The value of an attribute or prop as it was given, for components. */
export function propValue(b: Bench, attr: FormAttr | FormEvent | undefined, where: Where): Term {
  if (!attr) return b.kit.undefined;
  if ('handler' in attr) {
    if (attr.first.length) throw new Unfollowed('an event of a component has a modifier');
    return b.items.value(attr.handler, where);
  }
  return b.items.value(attr.value, where);
}
