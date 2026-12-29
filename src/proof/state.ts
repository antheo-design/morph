import type * as t from '@babel/types';
import type { Closure } from './closure.js';
import type { Term } from './term.js';
import { Facts } from './facts.js';
import { type Kept, NOTHING_KEPT } from './follow.js';
import type { Locals, Scope } from './scope.js';

/** A value of the component that unknown code could look at while it runs, and what it would see. */
export interface Seen {
  cell: string;
  value: Term;
  /** only in what the hook gives back, and in no function: whoever called the hook has to look by itself (looks.ts) */
  shown?: true;
}

/**
 * One thing a run does that something outside it can notice, in order. State and refs are not in here: what a turn
 * leaves in them is compared at its end, because nobody looks at them before (see `seen` for the ones who could).
 */
export type Outcome =
  | {
      kind: 'call';
      /** the function called, or the method's name when `self` is there */
      fn: Term;
      self: Term | null;
      args: Term[];
      built: boolean;
      /** a function given to it can only run later (a timer, a listener), not inside the call */
      keeps: boolean;
      seen: Seen[];
      at: t.Node;
    }
  /** a member of an object that is not the component's own state: `node.scrollTop = 0`; `value: null` for `delete` */
  | { kind: 'set'; object: Term; key: Term; value: Term | null; at: t.Node }
  /** a list or object of the code's own that is changed later through another name: from here on it is one object (changed.ts) */
  | { kind: 'make'; value: Term; at: t.Node }
  /** the turn ends here and goes on when the value settles; `left` is what the state holds then */
  | { kind: 'await'; value: Term; left: ReadonlyMap<string, Term>; moment: string; at: t.Node }
  /** an async function started and not waited for: runs up to its first wait inside this turn */
  | { kind: 'spawn'; closure: Closure; args: Term[]; from: State; at: t.Node }
  | Loop;

/**
 * A loop, as what one round of it does from any state it can be in. Two loops with the same start and the same round do
 * the same thing however often they go round.
 */
export interface Loop {
  kind: 'loop';
  /** what it goes over (`for … of`), or null when its round starts with a test */
  over: Term | null;
  /** the value of each thing the loop changes, before the first round */
  slots: { name: string; from: Term }[];
  round: Path[];
  at: t.Node;
}

export type End =
  | { how: 'normal' }
  | { how: 'return' | 'throw'; value: Term; at: t.Node | null }
  | { how: 'break' | 'continue'; label: string | null };

/** One way through a piece of code: what holds on it, what it did, and how it ended. */
export interface Path {
  state: State;
  end: End;
}

/** A plain read of state that gave a newer value than the one the turn started with. */
export interface Reread {
  cell: string;
  at: t.Node;
}

/** The key of a read nobody can name: whatever a function that is not at hand reads while it runs. */
export const INSIDE = 'inside a call';

/** Something an effect read while it ran, which a framework that follows reads would run it again for. */
export interface Read {
  /** kind and name (`cell:open`) */
  key: string;
  /** what it was at the start of the turn */
  term: Term;
  /** read whatever the values are; one inside a part of an expression that may be skipped is not */
  sure: boolean;
}

/**
 * What a flag of an effect says (cleanup.ts): while the local has its first value the cleanup has not run, so none of
 * the names the effect runs again for has changed. `still` and `renewed` are as in `State`.
 */
export interface Guard {
  /** where the local is declared, and its name there */
  within: Locals;
  name: string;
  /** its key in the state, null until it is declared; true to ask what holds if the cleanup had not run at all */
  local: string | null | true;
  /** whether its first value is truthy */
  first: boolean;
  still: ReadonlySet<string>;
  renewed: ReadonlySet<string>;
}

/**
 * The state of one path of a run.
 *
 * `latest` holds what the turn wrote so far; what is not in it still has the value of `moment` (the start of the turn,
 * or after the last wait). State is read through here on both sides. A plain read in React does not come here: it is the
 * value of the render the code belongs to, whatever was written since.
 */
export class State {
  facts: Facts = Facts.none;
  vars = new Map<number, Term>();
  /** locals that hold a list or object nobody else can see yet, so changing it in place is a new value of the local */
  owned = new Set<number>();
  latest = new Map<string, Term>();
  moment = '';
  /** the moment props were last able to change */
  outer = '';
  /** the moment context values and what hooks gave back were last able to change */
  beyond = '';
  /** the moment the current turn started */
  turn = '';
  /** names that had not changed since the start when the current turn began, although the moment is later (effects.ts) */
  still: ReadonlySet<string> = new Set();
  /** what may have changed in the middle of this turn, so that `still` says nothing of it any more */
  moved = { props: false, outside: false };
  /** results of calls that an object of the page or a function of the language gave; everything else may be somebody's (receivers.ts) */
  gave: ReadonlyMap<string, 'page' | 'language'> = new Map();
  /** tells whether the effect this code belongs to was cleaned up */
  guard: Guard | null = null;
  /**
   * In a React callback that its effect makes again whenever one of these changes: the names, and the moment the callback
   * started. A plain read of one gives the value of that moment, because an older callback would be gone (effects.ts).
   */
  renewed: { names: ReadonlySet<string>; moment: string } | null = null;
  /** the code that runs belongs to a value or function a dependency list keeps, and sees these as they were */
  kept: Kept = NOTHING_KEPT;
  /** which effect last could have changed objects of the page */
  epoch = '';
  /** the component or hook whose code runs, also while a helper of its file does: its state is what other code can reach */
  within: Scope | null = null;
  trace: Outcome[] = [];
  /** how many runs this one is inside of; names the results of its calls */
  depth = 0;
  /** how many lambda terms this is inside of */
  lambdas = 0;
  /** data the component holds was changed in place, so even data has to be read with an epoch */
  changed = false;
  /** evaluated while rendering: calls depend on their arguments only (React's rule that rendering is pure) */
  render = false;
  /** the element with the handler cannot contain another, so `currentTarget` is `target` */
  leaf = false;
  /** `source` while a cleanup runs: what an element ref holds then differs between frameworks */
  cleaning: string | null = null;
  /** numbers the shared locals of this run; every path of it counts on together */
  names = { count: 0 };
  rereads: Reread[] = [];
  /** state was read plainly where the framework gives the value of that moment */
  readLive = false;
  /** what was read so far, when somebody follows it (effects.ts); nothing is followed after a wait */
  reads: Read[] | null = null;
  follows = false;
  /** where each cell was last written */
  wrote = new Map<string, t.Node>();

  fork(): State {
    const s = new State();
    Object.assign(s, this);
    s.vars = new Map(this.vars);
    s.owned = new Set(this.owned);
    s.latest = new Map(this.latest);
    s.trace = [...this.trace];
    s.rereads = [...this.rereads];
    s.reads = this.reads && [...this.reads];
    s.wrote = new Map(this.wrote);
    return s;
  }

  given(facts: Facts): State {
    if (facts === this.facts) return this;
    const s = this.fork();
    s.facts = facts;
    return s;
  }
}
