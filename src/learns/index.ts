import { resolve } from 'node:path';
import { makeProject } from '../analyzer/deps.js';
import { compileFile } from '../pipeline.js';
import type { CompileOptions, Diagnostic, Target } from '../types.js';
import { errorMessage } from '../utils/errors.js';
import { readSourceFile } from '../utils/fs-safe.js';
import { accept, type Decision } from './accept.js';
import { askFor, ruleIn, SYSTEM, type Refused, type RuleRequest, type RuleWriter } from './ask.js';
import { smallestPiece, type Piece } from './piece.js';
import { keepRule, loadRules } from './store.js';

export { accept, type AcceptOptions, type Decision } from './accept.js';
export type { Refused, RuleRequest, RuleWriter } from './ask.js';
export { judge, type Judged } from './obligations.js';
export { hashOf, readRule, type Hole, type Rule } from './rule.js';
export { keepRule, loadRules, RULES_FOLDER, type Loaded } from './store.js';

const MOST_TRIES = 3;
const USUAL: readonly Target[] = ['vue', 'svelte'];

export interface LearnOptions extends Pick<CompileOptions, 'root' | 'aliases' | 'signal'> {
  /** default: Vue and Svelte */
  targets?: Target[];
  /** who writes the rule; without one, only the question is made */
  writer?: RuleWriter;
  /** at most 3 */
  tries?: number;
  onStep?: (text: string) => void;
}

export interface Learned {
  /** what the file is refused for, cut down to its smallest piece; null when it is not refused */
  piece: Piece | null;
  /** the first question, word for word: nothing else leaves the machine */
  question: Pick<RuleRequest, 'system' | 'prompt'> | null;
  /** the rule that was kept, and where */
  kept: { path: string; decision: Decision } | null;
  refused: Refused[];
}

/** A rule somebody wrote for a file, and what was decided about it. */
export interface Taught {
  decision: Decision;
  /** where it was kept, from the root; null when it was not */
  path: string | null;
}

/**
 * Judges a rule that is already written, by a person or by the agent they work with, and keeps it when it is right. Morph
 * asks nobody here: what `learn` prints is the question, and this takes the answer.
 */
export async function teach(file: string, rule: unknown, options: Omit<LearnOptions, 'writer' | 'tries' | 'onStep'> = {}): Promise<Taught> {
  const { root } = makeProject(resolve(file), options);
  const { rules } = await loadRules(root, { ...(options.signal ? { signal: options.signal } : {}) });
  const decision = await accept(rule, file, { ...options, root, rules, targets: options.targets ?? [...USUAL], typecheck: false });
  return { decision, path: decision.accepted && decision.rule ? keepRule(root, decision.rule) : null };
}

/**
 * Learns to convert a file Morph refuses: finds the smallest piece that is refused, asks for a rule, and keeps it only when
 * it is proved and the file converts with it. From then on the rule is used like any other part of the compiler, with
 * nobody asked again.
 */
export async function learn(file: string, options: LearnOptions = {}): Promise<Learned> {
  const { writer, signal, onStep = () => {} } = options;
  const project = makeProject(resolve(file), options);
  const { rules } = await loadRules(project.root, { ...(signal ? { signal } : {}) });
  const targets = options.targets ?? [...USUAL];
  const compile = { ...(options.aliases ? { aliases: options.aliases } : {}), ...(signal ? { signal } : {}), root: project.root, rules, typecheck: false };
  const { targets: results, file: rel } = await compileFile(file, { ...compile, targets });
  const nothing: Learned = { piece: null, question: null, kept: null, refused: [] };
  const why = results.flatMap((r) => r.diagnostics.filter((d) => d.severity === 'error' && (d.file === rel || d.file === undefined || d.code === 'validation-failed')).map((d): [Target, Diagnostic] => [r.target, d]))[0];
  if (!results.some((r) => r.status === 'unsupported') || !why) return nothing;
  onStep(`refused for ${why[0]}: ${why[1].message}`);
  const piece = await smallestPiece(resolve(file), readSourceFile(project.root, resolve(file)), why[0], why[1], { ...options, root: project.root });
  const refused: Refused[] = [];
  const question = { system: SYSTEM, prompt: askFor(piece, []) };
  if (!writer) return { piece, question, kept: null, refused };
  for (let attempt = 1; attempt <= Math.min(options.tries ?? MOST_TRIES, MOST_TRIES); attempt++) {
    onStep(`asking for a rule, ${attempt} of ${MOST_TRIES}`);
    const reply = await writer({ system: SYSTEM, prompt: askFor(piece, refused), attempt, ...(signal ? { signal } : {}) });
    let decision: Decision;
    try {
      decision = await accept(ruleIn(reply), file, { ...compile, targets });
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      const reason = `The answer is no JSON object: ${errorMessage(error)}`;
      decision = { accepted: false, at: 'shape', reason, told: reason, results: [] };
    }
    if (decision.accepted && decision.rule) return { piece, question, kept: { path: keepRule(project.root, decision.rule), decision }, refused };
    onStep(`not kept: ${decision.reason ?? ''}`);
    refused.push({ reply, reason: decision.reason ?? '', told: decision.told ?? '' });
  }
  return { piece, question, kept: null, refused };
}
