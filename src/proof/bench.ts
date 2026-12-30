import type { Answer, Comparer, Link } from './compare.js';
import { exampleOf } from './explain.js';
import type { Facts } from './facts.js';
import type { Claim } from './handed.js';
import type { Items } from './items.js';
import type { Kit } from './kit.js';
import type { Owner, Project } from './project.js';
import type { Declared } from './kinds.js';
import type { Handing, Notice } from './renewed.js';
import { type Found, OK, type Place, type Sheet } from './sheet.js';
import type { Term } from './term.js';

/** What every part of the proof of one component works with. */
export interface Bench {
  kit: Kit;
  comparer: Comparer;
  link: Link;
  declared: Declared;
  items: Items;
  project: Project;
  /** where the obligations go; an attempt puts another one here for a while */
  sheet: Sheet;
  /** what has to hold of the components this one hands functions to (handed.ts) */
  claims: Claim[];
  /** what its effects run again for, and what it gives to others (renewed.ts) */
  notices: Notice[];
  hands: Handing[];
  /** the list the item of a row comes from, by the row's name */
  rows: Map<string, Term>;
  /** the places of rows that are known again by nothing but their place, so they are fixed for as long as the row is there */
  places: Set<Term>;
  /** the React component or hook, as it was handed in */
  owner: Owner;
  /** the React side shows children it was given among the other props (rest-children.ts) */
  restChildren: boolean;
}

/** The value given to a spread, and whether Vue joins it with the class, style and listeners beside it (`$merge`). */
export function spreadOf(value: Term): { value: Term; joins: boolean } {
  const merged = value.t === 'call' && !value.self && value.fn.t === 'sym' && value.fn.name === '$merge';
  return merged ? { value: value.args[0]!, joins: true } : { value, joins: false };
}

/** The names of the two sides in a sentence. */
export const says = (b: Bench): { react: string; output: string } => ({ react: b.link.a.scope.file.says, output: b.link.b.scope.file.says });

/** An answer of the comparer as what goes on the sheet. `sentence` says what the values are for. */
export function found(answer: Answer, sentence: () => string, react?: Place, output?: Place): Found {
  if (answer.same) return OK;
  const { why } = answer;
  const reason = why.reason ? (/[.!?)]$/.test(why.reason) ? why.reason : `${why.reason}.`) : `${sentence()}${exampleOf(why.example ?? null, why.sure)}.`;
  return { ok: false, sure: why.sure, reason, react: why.a?.loc ? why.a : react, output: why.b?.loc ? why.b : output };
}

/** Compares two values and says what differs in the words of `sentence`. */
export function sameValue(b: Bench, x: Term, y: Term, facts: Facts, sentence: () => string, react?: Place, output?: Place): Found {
  return found(b.comparer.values(x, y, facts, b.link), sentence, react, output);
}
