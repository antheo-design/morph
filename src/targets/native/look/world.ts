import type * as t from '@babel/types';

/**
 * What a style depends on, as questions with a yes or a no: is `active` true, is `size` "sm", is the window at least 640
 * points wide, is the phone in dark mode. A value is worked out in a world, which knows some answers; when the work needs
 * an answer the world does not have, both worlds are tried. So every value depends on exactly the questions it needed.
 */

export type Side = 'width' | 'height';

export type Question =
  /**
   * whether an expression of the source is true, as a condition; with `said`, whether the last of a list of props that has
   * an attribute gives it this value, or any; `there`: it asks whether this expression has a value at all
   */
  | { kind: 'test'; key: string; code: t.Expression; /** what a name for a condition stands for: `isBusy` of `const isBusy = status === 'checking' || status === 'done'` */ meant?: Formula; there?: t.Expression; said?: { name: string; value: string | null }; /** the function of a list, when the code only means something in it */ within?: t.Function }
  /** whether an expression of the source is this string */
  | { kind: 'equals'; key: string; subject: Subject; value: string }
  /** whether the window, or the box around that is asked for, is at least so large */
  | { kind: 'least'; key: string; side: Side; points: number; of: string | null }
  | { kind: 'dark' | 'still' | 'rtl' | 'ios' | 'portrait'; key: string }
  /** what the phone knows of an element while it is used */
  | { kind: 'state'; key: string; of: StateOwner; state: string };

/** An expression that picks one of several strings: `size` in `sizes[size]`. */
export interface Subject {
  key: string;
  code: t.Expression;
  /** it is a number, never a text: `['a', 'b'][index]`, `variant === 2` */
  number?: true;
  /** every string it can be, when that is known */
  all: readonly string[] | null;
  /** the table of the source it picks from, when it does */
  table: t.ObjectExpression | null;
  /** the type the source gives it where it asks the table: `sizes[size as Size]`, or that it is there: `sizes[size!]` */
  told?: t.TSType | '!';
  /** `size ?? 'md'`: the subject before the `??`, by its key, and the string that stands in for nothing */
  or?: { key: string; otherwise: string };
}

type Equals = Extract<Question, { kind: 'equals' }>;

/**
 * What the answer to one question about a choice says about another: a choice that is one string is no other, and
 * `size ?? 'md'` is "sm" exactly when `size` is. Undefined when it says nothing.
 */
export function toldBy(asked: Equals, known: Equals, yes: boolean): boolean | undefined {
  const [a, b] = [asked.subject, known.subject];
  const same = asked.value === known.value;
  if (a.key === b.key) return yes ? same : same ? false : undefined;
  if (a.or?.key === b.key) return yes ? same : same && asked.value !== a.or.otherwise ? false : undefined;
  if (b.or?.key !== a.key) return undefined;
  // the string that stands in for nothing: the choice may be it, or missing
  if (yes) return known.value === b.or.otherwise ? (same ? undefined : false) : same;
  return same ? false : undefined;
}

/** An element whose state is asked for. */
export interface StateOwner {
  start: number;
}

export type Formula = boolean | Question | { all: readonly Formula[] } | { any: readonly Formula[] } | { not: Formula };

export const isQuestion = (f: Formula): f is Question => typeof f === 'object' && 'kind' in f;

export function not(f: Formula): Formula {
  if (typeof f === 'boolean') return !f;
  return 'not' in f ? f.not : { not: f };
}

export function all(...list: readonly Formula[]): Formula {
  const left = [...new Set(list.flatMap((f) => (typeof f === 'object' && 'all' in f ? f.all : [f])).filter((f) => f !== true))];
  if (left.includes(false)) return false;
  return left.length === 0 ? true : left.length === 1 ? (left[0] ?? true) : { all: left };
}

export function any(...list: readonly Formula[]): Formula {
  const left = [...new Set(list.flatMap((f) => (typeof f === 'object' && 'any' in f ? f.any : [f])).filter((f) => f !== false))];
  if (left.includes(true)) return true;
  return left.length === 0 ? false : left.length === 1 ? (left[0] ?? false) : { any: left };
}

/** Whether two formulas are written the same. */
export function isSameFormula(a: Formula, b: Formula): boolean {
  if (a === b) return true;
  if (typeof a === 'boolean' || typeof b === 'boolean') return false;
  if (isQuestion(a) || isQuestion(b)) return isQuestion(a) && isQuestion(b) && a.key === b.key;
  if ('not' in a || 'not' in b) return 'not' in a && 'not' in b && isSameFormula(a.not, b.not);
  const [ours, theirs] = 'all' in a ? [a.all, 'all' in b ? b.all : null] : [a.any, 'any' in b ? b.any : null];
  return !!theirs && ours.length === theirs.length && ours.every((one, i) => isSameFormula(one, theirs[i] ?? false));
}

/** The questions of a formula. */
export function questionsOf(f: Formula, into: Question[] = []): Question[] {
  if (typeof f === 'boolean') return into;
  if (isQuestion(f)) into.push(f);
  else if ('not' in f) questionsOf(f.not, into);
  else for (const one of 'all' in f ? f.all : f.any) questionsOf(one, into);
  return into;
}

/** Thrown by a world that is asked what it does not know; `vary` answers it both ways. */
class Unanswered {
  constructor(readonly question: Question) {}
}

/** An answer the place a value is written in gives by itself: what it cannot ask there counts as no. */
export type Settle = (question: Question, later?: Guesses) => boolean | undefined;

/** Answers that were only guessed, each with what to do when the other answer would have changed something. */
export type Guesses = Map<string, { question: Question; note: () => void }>;

export class World {
  private constructor(
    private readonly known: ReadonlyMap<string, { question: Question; yes: boolean }>,
    private readonly settle: Settle,
    /** nothing is asked: what is not certain does not hold, and neither does its opposite */
    private readonly certain: boolean,
    private readonly guesses?: Guesses,
  ) {}

  static readonly open = new World(new Map(), () => undefined, false);
  /** Only what holds in every world holds in this one. */
  static readonly certain = new World(new Map(), () => undefined, true);

  /** A world like this one that lets a place answer first. */
  settledBy(settle: Settle): World {
    return new World(this.known, settle, this.certain);
  }

  /** A world like this one that keeps what is guessed in it. */
  guessing(guesses: Guesses): World {
    return new World(this.known, this.settle, this.certain, guesses);
  }

  with(question: Question, yes: boolean): World {
    return new World(new Map(this.known).set(question.key, { question, yes }), this.settle, this.certain);
  }

  /** The answer, when this world has it or can tell it from the answers it has. */
  answer(question: Question): boolean | undefined {
    const known = this.known.get(question.key);
    if (known) return known.yes;
    const settled = this.settle(question, this.guesses);
    if (settled !== undefined) return settled;
    if (question.kind === 'equals') {
      const { subject, value } = question;
      const told = (asked: Equals): boolean | undefined => {
        for (const { question: other, yes } of this.known.values()) {
          const answer = other.kind === 'equals' ? toldBy(asked, other, yes) : undefined;
          if (answer !== undefined) return answer;
        }
        return undefined;
      };
      const answer = told(question);
      if (answer !== undefined) return answer;
      if (subject.all && !subject.all.includes(value)) return false;
      if (subject.all?.every((v) => v === value || told({ ...question, value: v }) === false)) return true;
    }
    if (question.kind === 'test') {
      // `size` is true when it is known to be a string with something in it
      for (const { question: other, yes } of this.known.values()) if (yes && other.kind === 'equals' && other.subject.key === question.key) return other.value !== '';
      const meant = question.meant === undefined ? undefined : this.settled(question.meant);
      if (meant !== undefined) return meant;
    }
    if (question.kind === 'least') {
      for (const { question: other, yes } of this.known.values()) {
        if (other.kind !== 'least' || other.side !== question.side || other.of !== question.of) continue;
        if (yes && other.points >= question.points) return true;
        if (!yes && other.points <= question.points) return false;
      }
    }
    return question.kind === 'test' || question.kind === 'equals' ? this.meant(question) : undefined;
  }

  /** What the names for conditions that are answered say of another question: with `isBusy` true, the status is not "idle". */
  private meant(question: Question): boolean | undefined {
    const names = [...this.known.values()].filter((one) => one.question.kind === 'test' && one.question.meant !== undefined);
    if (!names.length) return undefined;
    const plain = new World(new Map([...this.known].filter(([, one]) => !names.includes(one))), () => undefined, false);
    const cases = names.reduce<readonly World[] | null>((worlds, { question: name, yes }) => worlds && casesOf(name.kind === 'test' ? (name.meant ?? true) : true, yes, worlds), [plain]);
    return cases ? agreed(cases, question) : undefined;
  }

  ask(question: Question): boolean {
    const answer = this.answer(question) ?? (this.certain ? false : undefined);
    if (answer === undefined) throw new Unanswered(question);
    return answer;
  }

  /** Whether a formula holds. It asks only when what is known does not settle it. */
  holds(f: Formula): boolean {
    const settled = this.settled(f) ?? (this.certain ? false : undefined);
    if (settled !== undefined) return settled;
    const open = questionsOf(f).find((q) => this.answer(q) === undefined);
    if (!open) throw new Error('a formula with every answer must be settled');
    return this.ask(open);
  }

  private settled(f: Formula): boolean | undefined {
    if (typeof f === 'boolean') return f;
    if (isQuestion(f)) return this.answer(f);
    if ('not' in f) {
      const inner = this.settled(f.not);
      return inner === undefined ? undefined : !inner;
    }
    const [list, stop] = 'all' in f ? [f.all, false] : [f.any, true];
    let open = false;
    for (const one of list) {
      const settled = this.settled(one);
      if (settled === stop) return stop;
      if (settled === undefined) open = true;
    }
    return open ? undefined : !stop;
  }
}

/** More cases than this are not told apart. */
const MOST = 24;

/** The worlds in which a formula comes out as `holds`, each on top of one of these; null when they are too many. */
export function casesOf(formula: Formula, holds: boolean, from: readonly World[]): readonly World[] | null {
  if (typeof formula === 'boolean') return formula === holds ? from : [];
  if (isQuestion(formula)) return from.filter((world) => world.answer(formula) !== !holds).map((world) => world.with(formula, holds));
  if ('not' in formula) return casesOf(formula.not, !holds, from);
  const [list, isEvery] = 'all' in formula ? [formula.all, holds] : [formula.any, !holds];
  if (isEvery) return list.reduce<readonly World[] | null>((worlds, one) => worlds && casesOf(one, holds, worlds), from);
  const out: World[] = [];
  for (const one of list) {
    const cases = casesOf(one, holds, from);
    if (!cases || out.length + cases.length > MOST) return null;
    out.push(...cases);
  }
  return out;
}

/** The answer all of these worlds give. */
export function agreed(worlds: readonly World[], question: Question): boolean | undefined {
  let answer: boolean | undefined;
  for (const world of worlds) {
    const own = world.answer(question);
    if (own === undefined || (answer !== undefined && answer !== own)) return undefined;
    answer = own;
  }
  return answer;
}

/** A value in every world that matters: known at once, or after a question. */
export type Tree<T> = { value: T } | { question: Question; yes: Tree<T>; no: Tree<T> };

/** Works a value out in all worlds. Questions whose answer changes nothing are left out. */
export function vary<T>(compute: (world: World) => T, same: (a: T, b: T) => boolean, world: World = World.open): Tree<T> {
  let question: Question;
  try {
    const guesses: Guesses = new Map();
    const value = compute(world.guessing(guesses));
    for (const { question: guessed, note } of guesses.values()) if (!sameTree({ value }, vary(compute, same, world.with(guessed, true)), same)) note();
    return { value };
  } catch (asked) {
    if (!(asked instanceof Unanswered)) throw asked;
    question = asked.question;
  }
  const yes = vary(compute, same, world.with(question, true));
  const no = vary(compute, same, world.with(question, false));
  return sameTree(yes, no, same) ? yes : { question, yes, no };
}

export function sameTree<T>(a: Tree<T>, b: Tree<T>, same: (a: T, b: T) => boolean): boolean {
  if ('value' in a) return 'value' in b && same(a.value, b.value);
  return 'question' in b && a.question.key === b.question.key && sameTree(a.yes, b.yes, same) && sameTree(a.no, b.no, same);
}

export function leavesOf<T>(tree: Tree<T>): T[] {
  return 'value' in tree ? [tree.value] : [...leavesOf(tree.yes), ...leavesOf(tree.no)];
}

export function questionsAsked<T>(tree: Tree<T>, into = new Map<string, Question>()): Map<string, Question> {
  if ('value' in tree) return into;
  into.set(tree.question.key, tree.question);
  questionsAsked(tree.yes, into);
  return questionsAsked(tree.no, into);
}

/** What a phone at rest answers: upright, of the usual size, in light mode, nothing touched, no condition of the source met. */
export function atRest(question: Question): boolean {
  return question.kind === 'least' ? question.of === null && question.points <= (question.side === 'width' ? 390 : 844) : question.kind === 'portrait' || question.kind === 'ios';
}
