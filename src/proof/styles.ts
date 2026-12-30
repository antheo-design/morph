import type { Reading } from './attrs.js';
import type { Facts } from './facts.js';
import { Unfollowed } from './kit.js';
import { ANY, isText, KIND, NIL } from './kinds.js';
import { eachLeaf, kindsHere } from './leaves.js';
import { quote } from './say.js';
import { isSpread, type Term } from './term.js';

/** The properties React writes a plain number to as it is (its `unitlessNumbers`); every other one gets px. */
const UNITLESS = new Set(
  'animation-iteration-count aspect-ratio border-image-outset border-image-slice border-image-width box-flex box-flex-group box-ordinal-group column-count columns flex flex-grow flex-positive flex-shrink flex-negative flex-order grid-area grid-row grid-row-end grid-row-span grid-row-start grid-column grid-column-end grid-column-span grid-column-start font-weight line-clamp line-height opacity order orphans scale tab-size widows z-index zoom fill-opacity flood-opacity stop-opacity stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity stroke-width'.split(' '),
);

/** Shorthands whose parts do not start with their name. */
const PARTS: Record<string, RegExp> = {
  inset: /^(top|right|bottom|left)$/,
  gap: /^(row|column)-gap$/,
  font: /^(font-|line-height$)/,
  border: /^border-/,
  'border-width': /^border-\w+-width$/,
  'border-color': /^border-\w+-color$/,
  'border-style': /^border-\w+-style$/,
  'border-radius': /^border-\w+-\w+-radius$/,
  flex: /^flex-(grow|shrink|basis)$/,
  'flex-flow': /^flex-(direction|wrap)$/,
  'grid-area': /^grid-(row|column)/,
  'place-items': /^(align|justify)-items$/,
  'place-content': /^(align|justify)-content$/,
  'place-self': /^(align|justify)-self$/,
  all: /./,
};
const overlap = (a: string, b: string): boolean => a !== b && [[a, b], [b, a]].some(([big, small]) => small!.startsWith(`${big}-`) || PARTS[big!]?.test(small!));

/** What a style sets: single properties in order, cut into runs by the objects from outside that stand between them. */
export interface StyleRun {
  /** an object nobody can look into, whose properties are written before the ones of this run */
  from: Term | null;
  props: Map<string, Term>;
}

const kebab = (name: string): string => (name.startsWith('--') ? name : name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replace(/^ms-/, '-ms-'));

/** Whether React adds px to a plain number under this name. */
export const takesPixels = (name: string): boolean => !name.startsWith('--') && !UNITLESS.has(kebab(name));

/** The runs of a style value: an object, a list of them, or a style text. The value must ask no question at its top. */
export function styleOf(value: Term, r: Reading): StyleRun[] {
  const runs: StyleRun[] = [{ from: null, props: new Map() }];
  const set = (name: string, v: Term): void => {
    const { props } = runs.at(-1)!;
    // written again: the later value stands, in the later place
    props.delete(name);
    props.set(name, v);
  };
  const react = r.source === 'react' || r.source === 'react-native';
  const add = (x: Term): void => {
    if (x.t === 'const' && typeof x.value !== 'string') return;
    if (x.t === 'record') {
      for (const e of x.entries) {
        if (!e.key) add(e.value);
        else if (e.key.t !== 'const') throw new Unfollowed('a style sets a property whose name is worked out');
        else set(kebab(String(e.key.value)), propertyValue(kebab(String(e.key.value)), e.value, r));
      }
    } else if (x.t === 'call' && x.fn.t === 'sym' && x.fn.name === '$style') x.args.forEach((i) => add(isSpread(i) ? i.args[0]! : i));
    else if (x.t === 'list' && !react) x.items.forEach((i) => add(isSpread(i) ? i.args[0]! : i));
    else if (isText(x)) {
      if (react) throw new Unfollowed('React is given a text as a style');
      r.kit.by('style-as-properties');
      for (const [name, v] of declarations(x, r)) if (name === null) runs.push({ from: v, props: new Map() });
      else set(name, propertyValue(name, v, r));
    } else {
      runs.push({ from: x, props: new Map() });
      r.assume(`${quote(x)}, a style from outside, sets the same in both frameworks: React adds px to its plain numbers, the others write them as they are.`);
    }
  };
  add(value);
  return runs;
}

/** `width: ${n}px; color: red` cut into properties and values. */
function* declarations(x: Term, r: Reading): Generator<[string | null, Term]> {
  const parts = x.t === 'glue' ? x.parts : [x];
  let name: string | null = null;
  let held: Term[] = [];
  let depth = 0;
  const flush = function* (): Generator<[string | null, Term]> {
    const filled = held.filter((p) => !(p.t === 'const' && String(p.value).trim() === ''));
    if (name !== null) yield [kebab(name.trim()), trimmed(held, r)];
    else if (filled.length === 1 && filled[0]!.t !== 'const') yield [null, filled[0]!];
    else if (filled.length) throw new Unfollowed('a style text is put together in a way the checker does not read');
    name = null;
    held = [];
  };
  for (const p of parts) {
    if (p.t !== 'const') {
      held.push(p);
      continue;
    }
    let text = '';
    for (const c of String(p.value)) {
      if (c === '(') depth++;
      if (c === ')') depth--;
      if (c === ';' && depth === 0) {
        if (text) held.push(r.kit.const(text));
        text = '';
        yield* flush();
      } else if (c === ':' && name === null && depth === 0 && held.length === 0) {
        name = text;
        text = '';
      } else text += c;
    }
    if (text) held.push(r.kit.const(text));
  }
  yield* flush();
}

function trimmed(parts: Term[], r: Reading): Term {
  const at = (i: number, cut: (s: string) => string): void => {
    const p = parts[i];
    if (p?.t === 'const') parts[i] = r.kit.const(cut(String(p.value)));
  };
  at(0, (s) => s.trimStart());
  at(parts.length - 1, (s) => s.trimEnd());
  return r.kit.glue(parts);
}

/** Around a value a function of the compiler writes as React does (`toPx`, `toStyle`), so the framework's own rule does not count for it. */
export const AS_REACT = '$asReact';
const isAsReact = (x: Term): x is Term & { t: 'call' } => x.t === 'call' && x.fn.t === 'sym' && x.fn.name === AS_REACT;

/** What a property is set to, as text; undefined when it is not set. */
function propertyValue(name: string, value: Term, r: Reading): Term {
  if (isAsReact(value)) return propertyValue(name, value.args[0]!, { ...r, source: 'react' });
  const { kit } = r;
  const react = r.source === 'react' || r.source === 'react-native';
  const plainNumber = name.startsWith('--') || UNITLESS.has(name);
  // no length is zero however it is written
  const constant = (text: string): Term => kit.const(!plainNumber && /^0(px)?$/.test(text) ? '0' : text);
  // where the path says that a value is 0, `0` and `0px` are the same length
  const isZero = (x: Term, facts: Facts): boolean => !plainNumber && facts.zero(x);
  return eachLeaf(kit, value, r.facts, (x, facts) => {
    if (x.t === 'const') {
      if (typeof x.value !== 'number') return typeof x.value === 'string' && x.value.trim() !== '' ? constant(x.value.trim()) : kit.undefined;
      if (plainNumber || x.value === 0) return constant(String(x.value));
      // a browser drops `width: 5`: a length needs a unit
      return react ? (kit.by('pixels-are-added'), constant(`${x.value}px`)) : kit.undefined;
    }
    if (isText(x)) return x.t === 'glue' && x.parts.length === 1 && isZero(x.parts[0]!, facts) ? kit.glue([...x.parts, kit.const('px')]) : x;
    const kinds = kindsHere(kit, x, facts, r.declared);
    const nil = (text: Term): Term => (kinds & NIL && facts.nil(x) !== false ? kit.choice(kit.nil(x), kit.undefined, text) : text);
    const pixels = kit.glue([x, kit.const('px')]);
    const text = isZero(x, facts) ? pixels : kit.glue([x]);
    if (plainNumber || !react) return nil(text);
    if (!(kinds & ~(KIND.number | KIND.bigint | NIL))) return kit.by('pixels-are-added'), nil(pixels);
    if (kinds !== ANY && !(kinds & KIND.number)) return nil(text);
    kit.by('pixels-are-added');
    return nil(kit.choice(kit.equal(kit.op('typeof', [x]), kit.const('number')), pixels, text));
  }, r.declared);
}

/** Two properties that set the same thing and stand the other way round on the two sides. */
export function turnedAround(a: StyleRun, b: StyleRun): [string, string] | null {
  const [x, y] = [[...a.props.keys()], [...b.props.keys()]];
  for (let i = 0; i < x.length; i++) {
    for (let j = i + 1; j < x.length; j++) {
      const [p, q] = [y.indexOf(x[i]!), y.indexOf(x[j]!)];
      if (p >= 0 && q >= 0 && p > q && overlap(x[i]!, x[j]!)) return [x[i]!, x[j]!];
    }
  }
  return null;
}
