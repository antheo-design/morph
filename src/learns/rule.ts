import { createHash } from 'node:crypto';
import { MorphError } from '../utils/errors.js';

/**
 * A rule is something Morph has learned: a piece of React it could not convert, and other React that does the same and
 * that it can. It is data, never code. It turns React into React before the compiler sees a file, so it helps every target.
 */
export const RULE_FORMAT = 'antheo-rule';
export const RULE_VERSION = 1;

/**
 * What may stand where a hole is. `$x` is one thing: a value, a node (anything React shows), one element, or a name the
 * pattern declares. `$$x` is a run of them, as long as it happens to be: statements, values, nodes or attributes.
 */
export type HoleKind = 'value' | 'node' | 'element' | 'name' | 'statements' | 'values' | 'nodes' | 'attributes';
export type ValueType = 'string' | 'number' | 'boolean' | 'array' | 'function';

export interface Hole {
  is: HoleKind;
  /** for a run: there is always at least one */
  some?: true;
  /** for a value: what kind it has to be, when the rule is only right for that kind */
  type?: ValueType;
  /** names the pattern declares, and runs of statements that declare some, which this may mention */
  uses?: readonly string[];
  /** for a dependency list: the holes whose every changing value it names */
  lists?: readonly string[];
  /** for a name the code after the pattern may still read: what it holds */
  holds?: 'node' | 'value';
}

export interface RuleProof {
  hash: string;
  morph: string;
  verdict: 'proved';
}

export interface Rule {
  format: typeof RULE_FORMAT;
  version: typeof RULE_VERSION;
  name: string;
  /** what it is for, in a sentence */
  why: string;
  /** a run of statements in the body of a component or hook, or one expression anywhere in it */
  on: 'statements' | 'expression';
  /** for an expression: whether React shows it, or code reads it */
  gives?: 'node' | 'value';
  from: string;
  to: string;
  holes: Readonly<Record<string, Hole>>;
  origin?: { by: 'person' | 'model'; model?: string; date?: string };
  proof?: RuleProof;
}

const KINDS: Readonly<Record<HoleKind, 1 | 2>> = { value: 1, node: 1, element: 1, name: 1, statements: 2, values: 2, nodes: 2, attributes: 2 };
const TYPES: readonly string[] = ['string', 'number', 'boolean', 'array', 'function'] satisfies ValueType[];
const LONGEST = 4000;
const MOST_HOLES = 24;

export const ruleProblem = (message: string): MorphError => new MorphError('rule', message);

/** What the rule says, without who said it: two rules with the same hash are the same rule. */
export function hashOf({ on, gives, from, to, holes }: Rule): string {
  const plain = Object.keys(holes).sort().map((name) => [name, Object.entries(holes[name]!).sort(([a], [b]) => (a < b ? -1 : 1))]);
  return createHash('sha256').update(JSON.stringify([RULE_VERSION, on, gives ?? null, from, to, plain])).digest('hex');
}

type Json = Readonly<Record<string, unknown>>;
const isObject = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((v) => typeof v === 'string');

/** Reads a rule from data nobody here wrote. Every field is looked at, and one that is not known is an error. */
export function readRule(data: unknown): Rule {
  if (!isObject(data)) throw ruleProblem('A rule is an object.');
  const known = ['format', 'version', 'name', 'why', 'on', 'gives', 'from', 'to', 'holes', 'origin', 'proof'];
  const other = Object.keys(data).find((k) => !known.includes(k));
  if (other !== undefined) throw ruleProblem(`A rule has no "${other.slice(0, 40)}".`);
  if (data.format !== RULE_FORMAT || data.version !== RULE_VERSION) throw ruleProblem(`This is not a rule of format ${RULE_FORMAT}, version ${RULE_VERSION}.`);
  const { name, why, on, gives, from, to, holes, origin, proof } = data;
  if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{1,59}$/.test(name)) throw ruleProblem('A rule needs a "name" of small letters, digits and dashes.');
  const fail = (what: string): MorphError => ruleProblem(`The rule ${name}: ${what}`);
  if (typeof why !== 'string' || !why.trim() || why.length > 600) throw fail('"why" says in a sentence what it is for.');
  if (on !== 'statements' && on !== 'expression') throw fail('"on" is "statements" or "expression".');
  if (on === 'expression' ? gives !== 'node' && gives !== 'value' : gives !== undefined) throw fail(on === 'expression' ? '"gives" is "node" when React shows the expression, "value" when code reads it.' : '"gives" is for expressions.');
  for (const [key, text] of [['from', from], ['to', to]] as const) if (typeof text !== 'string' || !text.trim() || text.length > LONGEST) throw fail(`"${key}" is React code of at most ${LONGEST} characters.`);
  if (!isObject(holes) || Object.keys(holes).length > MOST_HOLES) throw fail(`"holes" says what each hole stands for, at most ${MOST_HOLES} of them.`);
  const read: Record<string, Hole> = {};
  for (const [hole, value] of Object.entries(holes)) read[hole] = holeOf(hole, value, Object.keys(holes), fail);
  return {
    format: RULE_FORMAT,
    version: RULE_VERSION,
    name,
    why,
    on,
    ...(gives === undefined ? {} : { gives: gives as 'node' | 'value' }),
    from: from as string,
    to: to as string,
    holes: read,
    ...(isObject(origin) && (origin.by === 'person' || origin.by === 'model') ? { origin: { by: origin.by, ...(typeof origin.model === 'string' ? { model: origin.model.slice(0, 80) } : {}), ...(typeof origin.date === 'string' ? { date: origin.date.slice(0, 40) } : {}) } } : {}),
    ...(isObject(proof) && typeof proof.hash === 'string' && typeof proof.morph === 'string' && proof.verdict === 'proved' ? { proof: { hash: proof.hash, morph: proof.morph, verdict: 'proved' } } : {}),
  };
}

function holeOf(name: string, value: unknown, all: readonly string[], fail: (what: string) => MorphError): Hole {
  const run = /^\$\$[a-zA-Z]\w*$/.test(name);
  if (!run && !/^\$[a-zA-Z]\w*$/.test(name)) throw fail(`"${name.slice(0, 40)}" is no hole: $x stands for one thing, $$x for a run of them.`);
  if (!isObject(value) || typeof value.is !== 'string' || !Object.hasOwn(KINDS, value.is)) throw fail(`${name} says what it "is": ${Object.keys(KINDS).join(', ')}.`);
  const is = value.is as HoleKind;
  if (KINDS[is] !== (run ? 2 : 1)) throw fail(run ? `${name} is a run: statements, values, nodes or attributes.` : `${name} is one thing: a value, a node, an element or a name.`);
  const other = Object.keys(value).find((k) => !['is', 'some', 'type', 'uses', 'lists', 'holds'].includes(k));
  if (other !== undefined) throw fail(`${name} has "${other.slice(0, 40)}", which no hole has.`);
  const { some, type, uses, lists, holds } = value;
  if (some !== undefined && (!run || some !== true)) throw fail(`${name}: "some" is true for a run that is never empty, and is left out otherwise.`);
  if (type !== undefined && (is !== 'value' || !TYPES.includes(type as string))) throw fail(`${name}: "type" is for a value: ${TYPES.join(', ')}.`);
  for (const [key, list] of [['uses', uses], ['lists', lists]] as const) if (list !== undefined && (!strings(list) || !list.every((h) => all.includes(h) && h !== name))) throw fail(`${name}: "${key}" is a list of other holes.`);
  if (uses !== undefined && is === 'name') throw fail(`${name} is a name, so it uses nothing.`);
  if (lists !== undefined && is !== 'values') throw fail(`${name}: "lists" is for the values of a dependency list.`);
  if (holds !== undefined && (is !== 'name' || (holds !== 'node' && holds !== 'value'))) throw fail(`${name}: "holds" is for a name, and is "node" or "value".`);
  return { is, ...(some === undefined ? {} : { some: true as const }), ...(type === undefined ? {} : { type: type as ValueType }), ...(uses === undefined ? {} : { uses: uses as string[] }), ...(lists === undefined ? {} : { lists: lists as string[] }), ...(holds === undefined ? {} : { holds: holds as 'node' | 'value' }) };
}
