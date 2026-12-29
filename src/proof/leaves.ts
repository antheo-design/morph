import type { Facts } from './facts.js';
import type { Kit } from './kit.js';
import { type Declared, KIND, kindsOf, NIL } from './kinds.js';
import type { Term } from './term.js';

/**
 * Goes through the values a term can come out as, with what is known on the way to each, and puts others in their place.
 * With `declared`, a question a type already answers (`typeof width === 'number'`) is not asked.
 */
export function eachLeaf(kit: Kit, whole: Term, facts: Facts, to: (leaf: Term, facts: Facts) => Term, declared?: Declared): Term {
  const x = kit.under(whole, facts);
  if (x.t !== 'choice') return to(x, facts);
  const said = declared && typeSays(kit, x.test, facts, declared);
  if (typeof said === 'boolean') return eachLeaf(kit, said ? x.yes : x.no, facts, to, declared);
  const yes = facts.assumeIfAtom(x.test, true);
  const no = facts.assumeIfAtom(x.test, false);
  // one side that cannot be is only left out when asking cannot throw
  if (!yes || !no) return eachLeaf(kit, yes ? x.yes : x.no, yes ?? no ?? facts, to, declared);
  return kit.choice(x.test, eachLeaf(kit, x.yes, yes, to, declared), eachLeaf(kit, x.no, no, to, declared));
}

const TYPES: Record<string, number> = { number: KIND.number, string: KIND.string, boolean: KIND.boolean, bigint: KIND.bigint, function: KIND.function, object: KIND.object | KIND.null, undefined: KIND.undefined };

/** The answer of `typeof x === '…'` that the type of `x` gives; null when it may be either, or the question is another one. */
function typeSays(kit: Kit, test: Term, facts: Facts, declared: Declared): boolean | null {
  if (test.t !== 'op' || test.op !== '===') return null;
  const [asked, word] = test.args[0]!.t === 'const' ? [test.args[1]!, test.args[0]!] : [test.args[0]!, test.args[1]!];
  if (asked.t !== 'op' || asked.op !== 'typeof' || word.t !== 'const') return null;
  const wanted = TYPES[String(word.value)];
  const kinds = kindsHere(kit, asked.args[0]!, facts, declared);
  if (wanted === undefined || !kinds) return null;
  return kinds & wanted ? (kinds & ~wanted ? null : true) : false;
}

/** What a value can be at a place where these facts hold. */
export function kindsHere(kit: Kit, x: Term, facts: Facts, declared: Declared): number {
  let kinds = kindsOf(x, declared);
  if (kinds !== kindsOf(x)) kit.by('declared-type');
  const truth = facts.truth(x);
  if (truth === false) kinds &= ~(KIND.object | KIND.function);
  if (truth === true || facts.nil(x) === false) kinds &= ~NIL;
  return kinds;
}
