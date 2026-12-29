import { anonymous, type Piece } from './piece.js';

/** What a writer is told: everything it needs is in the text, and nothing of the person's own is. */
export interface RuleRequest {
  system: string;
  prompt: string;
  attempt: number;
  signal?: AbortSignal;
}
/** Writes a rule: a reply with one JSON object in it. A model by default; a person, or a test, may be one too. */
export type RuleWriter = (request: RuleRequest) => Promise<string>;

export interface Refused {
  reply: string;
  /** for the person: it may name what is in their file */
  reason: string;
  /** for whoever wrote the rule: the reason without anything of the person's */
  told: string;
}

export const SYSTEM = `You write rewrite rules for Morph, a compiler from React to Vue, Svelte and Angular. Morph refuses some React code. A rule says how such code is written as other React code that does exactly the same and that Morph can convert. You never see a result being used on trust: a prover checks that both sides of the rule are the same for any code its holes may stand for, so a rule that is only right for the example is refused.

A rule is one JSON object:
{
  "format": "antheo-rule", "version": 1,
  "name": "small-letters-and-dashes",
  "why": "one sentence: what it is for",
  "on": "expression" or "statements",
  "gives": "node" when React shows the expression, "value" when code reads it (only with "on": "expression"),
  "from": "the React code as it is written today, with holes",
  "to": "React code that does the same, with the same holes",
  "holes": { "$name": { "is": "..." } }
}
Holes: $x stands for one thing, $$x for a run of any length.
- "is" for $x: "value", "node" (anything React shows), "element" (one JSX element), "name" (a name that "from" declares: a variable, a parameter).
- "is" for $$x: "statements" (written as a statement: $$x;), "values" (...$$x in a list), "nodes" (...$$x in a list, or {$$x} between tags), "attributes" ({...$$x} on an element).
- "uses": the holes of names, and of statements before it, that the code of this hole may read. Leave none out.
- "some": true for a run that always has at least one.
- "type": for a value that has to be a literal "string", "number", "boolean", "array" or "function".
- "lists": for the values of a dependency list: the holes whose every changing value the list has to name.
- "holds": for a name that the code after the statements may still read: "node" or "value".
Rules for "to":
- Where the code of a hole reads a name that has another name in "to", write the hole as a call: $wrapped(inner) puts inner for the first name in its "uses".
- Names that "to" declares itself are plain names (inner, place). Everything else has to be a hole, one of React's exports, or Array, Boolean, Math, Number, Object, String, Map, Set or JSON.
- Do the same work at the same moments, in the same order. Add nothing and leave nothing out. No comments.
- Morph converts well: ternaries and && between tags, list.map with one element or keyed Fragment for each item, const values, useMemo, useState, useEffect.

Two examples:
{"format":"antheo-rule","version":1,"name":"rows-of-parts","why":"Rows that are lists of elements become keyed fragments.","on":"expression","gives":"node","from":"$list.map(($item, $index) => { $$before; return [...$$parts]; })","to":"$list.map(($item, $index) => { $$before; return <Fragment key={$index}>{$$parts}</Fragment>; })","holes":{"$list":{"is":"value"},"$item":{"is":"name"},"$index":{"is":"name"},"$$before":{"is":"statements","uses":["$item","$index"]},"$$parts":{"is":"nodes","some":true,"uses":["$item","$index","$$before"]}}}
{"format":"antheo-rule","version":1,"name":"wrapped-if","why":"Markup wrapped under a condition in the same variable becomes one choice.","on":"statements","from":"let $x = $inner; if ($test) $x = $wrapped;","to":"const inside = $inner; const $x = $test ? $wrapped(inside) : inside;","holes":{"$x":{"is":"name","holds":"node"},"$inner":{"is":"node"},"$test":{"is":"value"},"$wrapped":{"is":"element","uses":["$x"]}}}

Answer with the JSON object only.`;

/** The question about one piece, with what was wrong with the answers so far. */
export function askFor(piece: Piece, before: readonly Refused[]): string {
  const said = before.map(({ reply, told }, i) => `Answer ${i + 1} was refused.\n${reply.slice(0, 3000)}\nWhy: ${told}`).join('\n\n');
  return `Morph refuses this for ${FRAMEWORKS[piece.target] ?? piece.target}:\n\n\`\`\`tsx\n${anonymous(piece.code, 'piece.tsx')}\n\`\`\`\n\nThe reason it gives: ${piece.error.code}: ${piece.error.told}\n${said ? `\n${said}\n` : ''}\nWrite the rule for the part that is refused, as general as it is right.`;
}
const FRAMEWORKS: Record<string, string> = { vue: 'Vue', svelte: 'Svelte', angular: 'Angular', 'react-native': 'React Native' };

/** The JSON object in a reply, whatever stands around it. */
export function ruleIn(reply: string): unknown {
  const from = reply.indexOf('{');
  const to = reply.lastIndexOf('}');
  if (from < 0 || to < from) throw new SyntaxError('There is no JSON object in the answer.');
  return JSON.parse(reply.slice(from, to + 1));
}
