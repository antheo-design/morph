import { resolve } from 'node:path';
import { makeProject } from '../analyzer/deps.js';
import { compared } from '../any/proof.js';
import type { Obligation, ProofReport } from '../form/proof-types.js';
import { buildGraph, compileFile } from '../pipeline.js';
import { readReact } from '../readers/react/index.js';
import type { CompileOptions, Status, Target } from '../types.js';
import { errorMessage, MorphError } from '../utils/errors.js';
import { learnedSources } from './apply.js';
import { judge } from './obligations.js';
import { readRule, type Rule } from './rule.js';

export interface Decision {
  accepted: boolean;
  /** what it was refused for */
  at?: 'shape' | 'proof' | 'file';
  reason?: string;
  /** the same reason without anything of the person's file in it, for whoever wrote the rule */
  told?: string;
  rule?: Rule;
  /** what became of the file, for each framework that had refused it */
  results: { target: Target; before: Status; after: Status; proof: ProofReport['verdict'] | null }[];
}

/** What a part of a component is called where nothing of the component itself may be told. */
const PARTS: Readonly<Record<Obligation['about'], string>> = {
  props: 'its props',
  state: 'its state',
  derived: 'a value it works out',
  refs: 'a ref',
  effects: 'an effect',
  functions: 'a function',
  hooks: 'a hook',
  context: 'a context',
  expose: 'what it gives its parent',
  view: 'its markup',
  events: 'an event handler',
  text: 'a text',
  style: 'a style',
  motion: 'an animation',
  module: 'the code around the component',
  imports: 'an import',
};

/** A reason that holds nothing of the person's: it is told as it is. */
const said = (reason: string): Pick<Decision, 'reason' | 'told'> => ({ reason, told: reason });

export type AcceptOptions = Pick<CompileOptions, 'root' | 'aliases' | 'targets' | 'typecheck' | 'signal'> & { rules?: readonly Rule[] };

/**
 * Whether a rule may be kept. Nobody's word counts, neither a person's nor a model's: it has to have the shape of a rule,
 * Proof has to find both its sides the same for any code its holes may stand for, and the file it was written for has to
 * convert with it, with nothing different where it was used.
 */
export async function accept(data: unknown, file: string, options: AcceptOptions = {}): Promise<Decision> {
  let rule: Rule;
  try {
    rule = readRule(data);
    const verdict = await judge(rule, options.signal);
    // up to here only the rule itself was looked at, so all that is said is about the rule
    if (!verdict.proved) return { accepted: false, at: 'proof', ...said(verdict.reason ?? 'It is not proved.'), rule, results: [] };
  } catch (error) {
    if (!(error instanceof MorphError)) throw error;
    return { accepted: false, at: 'shape', ...said(errorMessage(error)), results: [] };
  }
  const known = options.rules ?? [];
  const before = await compileFile(file, { ...options, rules: known });
  const refused = before.targets.filter((t) => t.status === 'unsupported').map((t) => t.target);
  const no = (reason: string, told: string, results: Decision['results'] = []): Decision => ({ accepted: false, at: 'file', reason, told, rule, results });
  const plainly = (reason: string): Decision => no(reason, reason);
  if (!refused.length) return plainly('The file converts without it, so there is nothing to learn from it.');
  const rules = [...known, rule];
  const entry = resolve(file);
  const project = makeProject(entry, options);
  const { nodes } = buildGraph(entry, project);
  const uses = learnedSources(nodes, project, rules)?.uses.filter((u) => u.rule === rule.name) ?? [];
  if (!uses.length) return plainly('It is right, but nothing in the file is like its "from".');
  const after = await compileFile(file, { ...options, targets: refused, rules });
  const code = new Map(nodes.filter((n) => !n.css && !n.data).map((n) => [n.rel, n.code]));
  const original = [...code].map(([rel, text]) => readReact({ file: rel, code: text, files: code }));
  const results: Decision['results'] = [];
  for (const t of after.targets) {
    const proof = t.status === 'unsupported' ? null : await compared(original, t.target, t.files);
    results.push({ target: t.target, before: 'unsupported', after: t.status, proof: proof?.verdict ?? null });
    const wrong = proof?.components.flatMap((c) => c.parts).find((p) => p.verdict === 'differs' && uses.some((u) => u.file === p.original?.file && u.line <= p.original.line && p.original.line <= u.lastLine));
    if (wrong) {
      const where = `Where it was used the ${t.target} file is not the same as the React one`;
      return no(`${where}: ${wrong.what}. ${wrong.reason ?? ''}`.trim(), `${where}, in ${PARTS[wrong.about]}. The code a hole stood for there is not like what the rule allows for.`, results);
    }
  }
  if (results.every((r) => r.after === 'unsupported')) {
    const why = after.targets.flatMap((t) => t.diagnostics).find((d) => d.severity === 'error');
    return no(`It applies, but the file is still refused: ${why?.message ?? 'no reason given'}`, `It applies, but the file is still refused, with the error ${why?.code ?? 'unknown'}.`, results);
  }
  return { accepted: true, rule, results };
}
