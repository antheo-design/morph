import { Facts } from './facts.js';
import { Undecided, Unfollowed } from './kit.js';
import { ANY, isText, KIND, NIL } from './kinds.js';
import { eachLeaf, kindsHere } from './leaves.js';
import type { Reading } from './attrs.js';
import { quote } from './say.js';
import { isSpread, type Term } from './term.js';

/** Conditions tried on the way to showing two class lists equal. */
const DEPTH = 10;

/** Packages whose one function joins classes and does nothing else. */
const JOINERS = /^(clsx|clsx\/lite|classnames|classcat)#(default|clsx)$/;

/** One part of a class list: some classes, or none, depending on conditions. */
export type Piece = Term;

/** The parts of a class value. The names of a constant are parts of their own, so that lists meet name by name. */
export function piecesOf(x: Term, r: Reading, inList = false): Piece[] {
  const { kit } = r;
  const react = r.source === 'react' || r.source === 'react-native';
  if (x.t === 'const') {
    // true and false are no class; in a template they would be the word, and there they come as text
    if (typeof x.value !== 'string') return x.value && !inList && !react ? [kit.const(String(x.value))] : [];
    return x.value.split(/\s+/).filter(Boolean).map((n) => kit.const(n));
  }
  if (x.t === 'glue') return glued(x.parts, r);
  if (x.t === 'call' && !x.self && x.fn.t === 'sym' && (x.fn.role === 'import' ? JOINERS.test(x.fn.name) : x.fn.name === '$class')) {
    kit.by('class-builder');
    return x.args.flatMap((a) => piecesOf(isSpread(a) ? a.args[0]! : a, r, true));
  }
  if (x.t === 'choice') return choicePieces(x, r, inList);
  const joined = joinedTexts(x, r);
  if (joined) return kit.by('class-builder'), joined.flatMap((i) => piecesOf(i, r, true));
  if (x.t === 'list') {
    if (react && !inList) throw new Unfollowed('React is given a list as a class');
    if (r.source === 'angular' && !inList) return x.items.flatMap((i) => asAngularTakes(i, r));
    return x.items.flatMap((i) => piecesOf(isSpread(i) ? i.args[0]! : i, r, true));
  }
  if (x.t === 'record') {
    if (react && !inList) throw new Unfollowed('React is given an object as a class');
    return x.entries.flatMap((e) => {
      if (!e.key) return piecesOf(e.value, r, true);
      if (r.source === 'angular' && !inList) return asAngularTakes(e.key, r).map((name) => kit.choice(e.value, name, kit.undefined));
      return piecesOf(e.key, r, true).map((name) => kit.choice(e.value, name, kit.undefined));
    });
  }
  return [x];
}

/**
 * The parts of `['box', on && 'open', className].filter(Boolean).join(' ')`, which are the names of a list where each is a text
 * or nothing. Null where one may be something else: `true` or an object would be a word here, and no class in a list.
 */
function joinedTexts(x: Term, { kit, facts, declared }: Reading): readonly Term[] | null {
  const isCall = (c: Term | null, method: string): c is Term & { t: 'call' } => c?.t === 'call' && c.fn.t === 'const' && c.fn.value === method && c.args.length === 1;
  if (!isCall(x, 'join') || x.args[0]!.t !== 'const' || x.args[0]!.value !== ' ' || !isCall(x.self, 'filter')) return null;
  const [{ self: list, args: [by] }] = [x.self];
  if (list?.t !== 'list' || by!.t !== 'sym' || by!.role !== 'global' || by!.name !== 'Boolean') return null;
  const isText = (leaf: Term, at: Facts): boolean => {
    // `on && 'open'` with `on` falsy: filter(Boolean) takes it out, whatever it is
    if (at.truth(leaf) === false) return true;
    if (leaf.t === 'const') return typeof leaf.value === 'string' || !leaf.value;
    // React types this prop as a text
    return (leaf.t === 'sym' && leaf.role === 'prop' && leaf.name === 'className') || !(kindsHere(kit, leaf, at, declared) & ~(KIND.string | NIL));
  };
  let all = true;
  for (const i of list.items) eachLeaf(kit, i, facts, (leaf, at) => ((all &&= !isSpread(leaf) && isText(leaf, at)), leaf));
  return all ? list.items : null;
}

/**
 * One name of a list or object that Angular's `[class]` is given. Angular turns it into text whatever it is, so `false`
 * becomes the class "false", and leaves out a name with a space in it. Vue, Svelte and clsx do neither.
 */
function asAngularTakes(x: Term, r: Reading): Piece[] {
  if (x.t === 'const') return x.value === '' || String(x.value).includes(' ') ? [] : [r.kit.const(String(x.value))];
  if (!(kindsHere(r.kit, x, r.facts, r.declared) & ~KIND.boolean)) return [r.kit.choice(x, r.kit.const('true'), r.kit.const('false'))];
  if (x.t !== 'choice') throw new Undecided(`Angular leaves out a class of a list when it has a space, and nothing shows whether ${quote(x)} has one`);
  const [yes, no] = [asAngularTakes(x.yes, r), asAngularTakes(x.no, r)];
  return [...yes.map((p) => r.kit.choice(x.test, p, r.kit.undefined)), ...no.map((p) => r.kit.choice(x.test, r.kit.undefined, p))];
}

/** `on ? 'a b' : 'a c'` is `a`, and `b` or `c`: what both sides of a choice have stands outside of it. */
function choicePieces(x: Term & { t: 'choice' }, r: Reading, inList: boolean): Piece[] {
  const { kit } = r;
  const yesFacts = Facts.none.assumeIfAtom(x.test, true) ?? Facts.none;
  const noFacts = Facts.none.assumeIfAtom(x.test, false) ?? Facts.none;
  const where = (truth: boolean): Reading => ({ ...r, facts: r.facts.assumeIfAtom(x.test, truth) ?? r.facts });
  const yes = piecesOf(kit.under(x.yes, yesFacts), where(true), inList);
  const no = x.no === x.test ? [] : piecesOf(kit.under(x.no, noFacts), where(false), inList);
  // `x && 'a'` with x falsy: nothing, unless x itself can show as a class name
  const both = kit.total(x.test) ? yes.filter((p) => no.includes(p)) : [];
  const only = (side: Piece[], put: (p: Piece) => Term): Piece[] => side.filter((p) => !both.includes(p)).map(put);
  return [...both, ...only(yes, (p) => kit.choice(x.test, p, kit.undefined)), ...only(no, (p) => kit.choice(x.test, kit.undefined, p))];
}

/** The words of a template: a part that touches no space is one word with its neighbours. */
function glued(parts: readonly Term[], r: Reading): Piece[] {
  const { kit } = r;
  const out: Piece[] = [];
  let word: Term[] = [];
  const end = (): void => {
    if (!word.length) return;
    const [first] = word as [Term];
    // a part alone between spaces can hold several classes, or none
    if (word.length === 1 && (first.t === 'choice' || isText(first))) out.push(...piecesOf(first, r).map((p) => (p.t === 'glue' && p.parts.length === 1 ? plain(p, r) : p)));
    else {
      const whole = kit.glue(word);
      out.push(whole.t === 'glue' && whole.parts.length === 1 ? plain(whole, r) : whole);
    }
    word = [];
  };
  for (const p of parts) {
    if (p.t !== 'const') {
      word.push(p);
      continue;
    }
    String(p.value)
      .split(/(\s+)/)
      .forEach((s) => {
        if (/^\s+$/.test(s)) end();
        else if (s) word.push(kit.const(s));
      });
  }
  end();
  return out;
}

/** `${name}` is `name` when that is a text; otherwise it stays apart, since a missing one shows as the word `undefined`. */
function plain(p: Term & { t: 'glue' }, r: Reading): Term {
  const [x] = p.parts;
  const kinds = kindsHere(r.kit, x!, r.facts, r.declared);
  return kinds === KIND.string ? x! : p;
}

/** Whether two class values always give an element the same classes; `false` with the case in which they do not. */
export function sameClasses(a: Term, b: Term, ra: Reading, rb: Reading, equal: (a: Term, b: Term, facts: Facts) => boolean): true | { facts: Facts; a: string[]; b: string[]; sure: boolean } {
  const kit = ra.kit;
  const [as, bs] = [settle(piecesOf(a, ra), ra), settle(piecesOf(b, rb), rb)];
  const look = (x: Piece[], y: Piece[], facts: Facts, depth: number): true | { facts: Facts; a: string[]; b: string[]; sure: boolean } => {
    // a falsy text is an empty one, which adds no class; a number would be the class "0" somewhere
    const isNothing = (p: Piece): boolean => facts.nil(p) === true || (facts.truth(p) === false && !(kindsHere(kit, p, facts, ra.declared) & ~(KIND.string | KIND.boolean | NIL)));
    const here = (list: Piece[]): Piece[] => [...new Set(list.map((p) => kit.under(p, facts)).filter((p) => !isNothing(p)).flatMap((p) => (p.t === 'choice' ? [p] : piecesOf(p, ra, true))))];
    let [p, q] = [here(x), here(y)];
    [p, q] = [p.filter((v) => !q.includes(v)), q.filter((v) => !p.includes(v))];
    const question = [...p, ...q].find((v) => v.t === 'choice') as (Term & { t: 'choice' }) | undefined;
    if (question) {
      if (depth >= DEPTH) throw new Unfollowed('the class asks more conditions than the checker follows');
      // asking can fail when something it reads from is missing, so both sides have to ask it
      if (!kit.total(question.test, facts) && ![a, b].every((whole) => kit.mentions(whole, (p) => p === question.test))) throw new Unfollowed(`only one side asks ${quote(question.test)} for its class, which fails when something it reads from is missing`);
      for (const c of kit.cases(question.test, facts)) {
        const r = look(x, y, c.facts, depth + 1);
        if (r !== true) return r;
      }
      return kit.by('case-by-case'), true;
    }
    const left = p.filter((v) => !q.some((w) => equal(v, w, facts)));
    const right = q.filter((w) => !p.some((v) => equal(v, w, facts)));
    if (!left.length && !right.length) return true;
    const names = (list: Piece[]): string[] => list.map((v) => (v.t === 'const' ? String(v.value) : quote(v)));
    return { facts, a: names(left), b: names(right), sure: [...left, ...right].every((v) => v.t === 'const') };
  };
  const r = look(as, bs, ra.facts, 0);
  if (r === true && a !== b) kit.by('classes-are-a-set');
  return r;
}

/** Puts what can only be a class name or nothing in its simplest form, so `on ? 'a' : ''` and `on && 'a'` meet. */
function settle(pieces: Piece[], r: Reading): Piece[] {
  const { kit } = r;
  return pieces.map((p) =>
    eachLeaf(kit, p, Facts.none, (x, facts) => {
      if (x.t === 'const' && (x.value === '' || typeof x.value !== 'string')) return kit.undefined;
      const kinds = kindsHere(kit, x, facts, r.declared);
      return kinds !== ANY && !(kinds & ~(KIND.boolean | NIL)) ? kit.undefined : x;
    }),
  );
}
