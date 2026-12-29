import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { findProjectRoot } from '../analyzer/deps.js';
import { complete, type ProviderName } from '../ai/provider.js';
import { CLI_PROVIDERS } from '../ai/cli-provider.js';
import { learn, loadRules, teach, type Learned, type RuleWriter, type Taught } from '../learns/index.js';
import type { Diagnostic, Target } from '../types.js';
import { errorMessage, MorphError } from '../utils/errors.js';
import { diagnosticLine } from './format.js';

const LARGEST_RULE = 64 * 1024;

/** `learn`: from the file to the rule that was kept, or the question to give to whoever may know. */
export async function runLearn(file: string, options: { targets?: Target[]; provider?: ProviderName; model?: string; say: (line: string) => void }): Promise<{ result: Learned; lines: string[] }> {
  const { targets, provider, model, say } = options;
  if (provider && (CLI_PROVIDERS as readonly string[]).includes(provider)) throw new MorphError('ai-provider', `learn starts nobody's ${provider.replace('-cli', '')} for them. Let the agent you already work in write the rule: "antheo-morph mcp" gives it morph_learn, and SKILL.md says how. Or name a provider with an API key.`);
  const writer: RuleWriter | undefined = provider && (({ system, prompt, signal }) => complete({ provider, ...(model ? { model } : {}), ...(signal ? { signal } : {}) }, system, prompt));
  const result = await learn(file, { ...(targets ? { targets } : {}), ...(writer ? { writer } : {}), onStep: say });
  return { result, lines: linesOf(result, file, provider) };
}

/** `learn --rule`: judges the rule in a file, for the file it was written for. */
export async function runTeach(file: string, rulePath: string, options: { targets?: Target[] }): Promise<{ result: Taught; lines: string[] }> {
  if (statSync(rulePath).size > LARGEST_RULE) throw new MorphError('input-too-large', `${rulePath} is over ${LARGEST_RULE / 1024} KB, which is too large for a rule.`);
  let rule: unknown;
  try {
    rule = JSON.parse(readFileSync(rulePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new MorphError('rule', `${rulePath} is not valid JSON: ${errorMessage(error)}`);
  }
  const result = await teach(file, rule, options);
  return { result, lines: taughtLines(result) };
}

/** What was decided about a rule: where it is kept and what it changed, or why it is not kept. */
export function taughtLines({ decision, path }: Taught): string[] {
  if (path === null || !decision.rule) return [`Not kept: ${decision.reason ?? 'it is not proved.'}`];
  return [
    `Learned ${decision.rule.name}: ${decision.rule.why}`,
    `  proved for any code its holes may stand for, and kept in ${path}`,
    ...decision.results.map((r) => `  ${r.target}: was refused, is now ${r.after}`),
    '  Commit that file: the rule is used from now on, and nobody is asked again.',
  ];
}

function linesOf({ piece, question, kept, refused }: Learned, file: string, provider: string | undefined): string[] {
  if (!piece || !question) return [`${file} is not refused: there is nothing to learn from it.`];
  if (kept) return taughtLines(kept);
  if (!provider) return ['The smallest piece Morph refuses, without anything of the project in it. Write the rule it asks for in a file and give it with --rule, or name a --provider with an API key to ask; this is all it would be sent:', '', question.system, '', question.prompt];
  return [`No rule was kept. ${provider} was asked ${refused.length} time${refused.length === 1 ? '' : 's'}:`, ...refused.map((r, i) => `  ${i + 1}. ${r.reason}`)];
}

/** The learned rules a file's project keeps; what is wrong with one is said on stderr, and it is not used. */
export async function rulesFor(input: string, folder = false): Promise<Awaited<ReturnType<typeof loadRules>>> {
  const root = findProjectRoot(folder ? resolve(input, 'x') : resolve(input));
  return loadRules(root);
}

export const problemLine = diagnosticLine;

/** The uses of learned rules in a result, one line for each rule. */
export function usedLines(diagnostics: readonly Diagnostic[]): string[] {
  const uses = new Map<string, string[]>();
  for (const d of diagnostics) {
    if (d.code !== 'rule') continue;
    const [, name = ''] = /learned rule (\S+)/.exec(d.message) ?? [];
    uses.set(name, [...(uses.get(name) ?? []), `${d.file ?? ''}:${d.line ?? ''}`]);
  }
  return [...uses].map(([name, places]) => `    learned rule ${name} used at ${places.join(', ')}`);
}
