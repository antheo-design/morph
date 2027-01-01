import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { FormSource } from '../form/types.js';
import type { InteractionState, Target, TargetResult, VerifyStep, WebTarget } from '../types.js';
import { TARGETS } from '../types.js';
import { compileFile, worst } from '../pipeline.js';
import { runVerify } from '../verify/runner.js';
import { checkSteps } from '../verify/steps.js';
import { findProjectRoot } from '../analyzer/deps.js';
import { runGate, gateLines } from '../gate.js';
import { convertAny, frameworkOf, proveConversion, proveMorph, type AnyTarget, type Compared } from '../any/index.js';
import { ANY_TARGETS } from '../cli/any.js';
import { counted } from '../cli/words.js';
import { isMorphFile, readMorph } from '../cli/morph-file.js';
import { near } from '../cli/run.js';
import { compileMorph } from '../morph-file/index.js';
import { taughtLines } from '../cli/learn.js';
import { learn, loadRules, RULES_FOLDER, teach, type Rule } from '../learns/index.js';
import { proofLine, runProve, unprovedLines } from '../cli/proof.js';
import { bytesOf, isInside, readSourceFile, resolveInside, toPosix, writeInside } from '../utils/fs-safe.js';
import { MorphError, errorMessage } from '../utils/errors.js';
import { STATES, WEB, isObject, type Json, type JsonObject, type ToolName, type ToolOutput } from './common.js';

/** The bodies of the server's five tools: morph's own functions and nothing else. They run in the tools' thread (tool-worker.ts). */

/** At most this much file text goes back from morph_convert (bigger outputs: pass `out`). */
const MAX_RETURNED_BYTES = 1024 * 1024;
const MAX_STEPS_BYTES = 256 * 1024;

/** A path argument inside the root (refused outside it, through symlinks too); `mustExist` for inputs. */
function inside(root: string, p: string, what: string, mustExist: boolean): string {
  const full = resolveInside(root, p);
  if (mustExist && !existsSync(full)) {
    const beside = near(full);
    throw new MorphError('not-found', `${what} not found: ${p}${beside ? `. Did you mean ${toPosix(join(dirname(p), basename(beside)))}?` : ''}`);
  }
  return full;
}

/**
 * The project root a tool compiles against: the file's own (its nearest folder with a tsconfig.json or package.json)
 * when that is inside the server root, else the server root itself. morph refuses imports that leave the project root,
 * so a file's imports can never reach outside the server root either.
 */
function projectRoot(root: string, file: string): string {
  const own = findProjectRoot(file);
  return isInside(root, own) ? own : root;
}

function readStepsInside(root: string, p: string): VerifyStep[] {
  const full = inside(root, p, 'steps file', true);
  if (statSync(full).size > MAX_STEPS_BYTES) throw new MorphError('input-too-large', `steps: ${p} is over ${MAX_STEPS_BYTES / 1024} KB.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(full, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new MorphError('steps', `steps: ${p} is not valid JSON: ${errorMessage(error)}`);
  }
  if (!Array.isArray(parsed)) throw new MorphError('steps', `steps: ${p} must hold a JSON array of steps.`);
  // untrusted until checkSteps has passed; it checks every field it relies on
  const steps: VerifyStep[] = parsed;
  checkSteps(steps);
  return steps;
}

const str = (v: Json | undefined): string | undefined => (typeof v === 'string' ? v : undefined);
const strList = (v: Json | undefined): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);

function renderOptions(root: string, a: JsonObject): { exportName?: string; props?: Record<string, unknown>; states?: InteractionState[]; steps?: VerifyStep[]; autoSteps?: boolean } {
  const states = strList(a['states'])?.filter((s): s is InteractionState => (STATES as readonly string[]).includes(s));
  const steps = str(a['steps']);
  const props = a['props'];
  return {
    ...(str(a['exportName']) ? { exportName: str(a['exportName']) } : {}),
    ...(isObject(props) ? { props } : {}),
    ...(states ? { states } : {}),
    ...(steps ? { steps: readStepsInside(root, steps) } : {}),
    ...(a['autoSteps'] === true && !steps ? { autoSteps: true } : {}),
  };
}

/** `value` as the JSON that is sent, without the pictures a comparison holds. */
const asJson = (value: unknown): Json => JSON.parse(JSON.stringify(value, (k, v: unknown) => (k === 'png' ? undefined : v))) as Json;

type Body = (root: string, a: JsonObject, signal: AbortSignal) => Promise<ToolOutput>;

/** The learned rules of a file's project, and what is said of those that are not used. Their folder may not lead out of the root. */
async function rulesOf(root: string, file: string, signal: AbortSignal): Promise<{ rules: Rule[]; problems: string[] }> {
  const project = projectRoot(root, file);
  resolveInside(root, join(project, RULES_FOLDER));
  const { rules, problems } = await loadRules(project, { signal });
  return { rules, problems: problems.map((p) => `  [${p.severity}] ${p.code} ${p.file ?? ''}: ${p.message}`) };
}

interface Converted {
  file: string;
  framework: FormSource;
  results: (Omit<TargetResult, 'target'> & { target: AnyTarget })[];
  proofs: (Compared | null)[];
  /** what is said of learned rules that are not used */
  problems: string[];
}

/** A component of any framework, or one saved as a .morph file, to each target that was asked for. */
async function converted(root: string, file: string, a: JsonObject, signal: AbortSignal): Promise<Converted> {
  const project = projectRoot(root, file);
  const wanted = strList(a['targets'])?.filter((t): t is AnyTarget => (ANY_TARGETS as readonly string[]).includes(t));
  const typecheck = a['typecheck'] === false ? { typecheck: false } : {};
  const morph = isMorphFile(file) ? readMorph(file) : null;
  const framework = morph ? 'react' : (frameworkOf(file, readSourceFile(project, file)) ?? 'react');
  if (framework !== 'react') {
    const r = await convertAny(file, { root: project, signal, ...(wanted ? { targets: wanted } : {}), ...typecheck });
    return { file: r.file, framework, results: r.targets, proofs: r.targets.map((t) => t.proof), problems: [] };
  }
  if (wanted?.includes('react')) throw new MorphError('bad-arguments', `This component is React already. It converts to ${TARGETS.join(', ')}.`);
  const targets = (wanted as Target[] | undefined) ?? ['vue', 'svelte'];
  if (morph) {
    const r = await compileMorph(morph, { targets, signal, ...typecheck });
    return { file: r.file, framework, results: r.targets, proofs: await proveMorph(morph, r.targets), problems: [] };
  }
  const { rules, problems } = await rulesOf(root, file, signal);
  const r = await compileFile(file, { root: project, targets, signal, ...(rules.length ? { rules } : {}), ...typecheck });
  signal.throwIfAborted();
  return { file: r.file, framework, results: r.targets, proofs: await proveConversion(file, r.targets, { root: project, rules }), problems };
}

async function convertTool(root: string, a: JsonObject, signal: AbortSignal): Promise<ToolOutput> {
  const out = str(a['out']);
  const outDir = out ? inside(root, out, 'out', false) : null;
  const { file, framework, results, proofs, problems } = await converted(root, inside(root, str(a['file']) ?? '', 'file', true), a, signal);
  signal.throwIfAborted();
  let budget = MAX_RETURNED_BYTES;
  const written: string[] = [];
  const shown = results.map((t, i) => ({
    target: t.target,
    status: t.status,
    validated: t.validated,
    diagnostics: t.diagnostics.filter((d) => d.severity !== 'info'),
    proof: summary(proofs[i] ?? null),
    files: t.files.map((f) => {
      const bytes = Buffer.byteLength(f.contents, 'utf8');
      if (outDir) written.push(writeInside(join(outDir, t.target), f.path, bytesOf(f)));
      const fits = bytes <= budget;
      if (fits) budget -= bytes;
      return { path: f.path, kind: f.kind, bytes, ...(fits ? { contents: f.contents } : { truncated: true }) };
    }),
  }));
  const status = worst(results.map((t) => t.status));
  const said = shown.flatMap((t, i) => [
    `  ${t.target}: ${t.status}, ${t.validated ? 'passes' : 'FAILS'} its compiler, ${counted(t.files.length, 'file')}${proofText(proofs[i] ?? null, framework, t.target)}`,
    ...t.diagnostics.map((d) => `    [${d.severity}] ${d.code}${d.line ? ` line ${d.line}` : ''}: ${d.message}`),
  ]);
  const text = [`${file}: ${status}`, ...said, ...problems, ...(outDir ? [`written to ${outDir}`] : [])].join('\n');
  return { text, structured: asJson({ file, framework, status, targets: shown, ...(problems.length ? { rulesNotUsed: problems } : {}), ...(outDir ? { written } : {}) }) };
}

/** What the proof of one result says: how much of it, and each part that is not the same or not decided. */
function summary(proof: Compared | null): Json {
  if (!proof) return null;
  const parts = proof.components.flatMap((c) => c.parts.map((p) => ({ component: c.component, ...p })));
  return asJson({ verdict: proof.verdict, proved: parts.filter((p) => p.verdict === 'proved').length, of: parts.length, unproved: parts.filter((p) => p.verdict !== 'proved') });
}

const proofText = (proof: Compared | null, original: FormSource, target: AnyTarget): string => (proof ? [`; ${proofLine(proof, original)}`, ...unprovedLines(proof, [original, target], ['differs']).map((l) => `    ${l}`)].join('\n') : '');

async function proveTool(root: string, a: JsonObject): Promise<ToolOutput> {
  const file = inside(root, str(a['file']) ?? '', 'file', true);
  const candidates = (strList(a['candidates']) ?? []).map((c) => inside(root, c, 'candidate', true));
  const framework = [...TARGETS, 'react' as const].find((t) => t === str(a['framework']));
  const [first = file] = candidates;
  const { result, lines } = await runProve(file, candidates, { root: projectRoot(root, file), outputRoot: projectRoot(root, first), ...(framework ? { framework } : {}) });
  return { text: lines.join('\n'), structured: asJson({ file: result.file, framework: result.framework, output: result.output, proof: summary(result), diagnostics: result.diagnostics, outside: [...new Set(result.components.flatMap((c) => c.outside))] }) };
}

async function verifyTool(root: string, a: JsonObject, signal: AbortSignal): Promise<ToolOutput> {
  const file = inside(root, str(a['file']) ?? '', 'file', true);
  const targets = strList(a['targets'])?.filter((t): t is WebTarget => (WEB as readonly string[]).includes(t));
  const r = await runVerify(file, { root: projectRoot(root, file), signal, ...renderOptions(root, a), ...(targets ? { targets } : {}), ...(a['unmount'] === true ? { unmount: true } : {}) });
  const structured = {
    file: r.file,
    exportName: r.exportName,
    minMatch: r.minMatch,
    comparisons: r.comparisons.map((c) => ({ target: c.target, state: c.state, match: c.match })),
    steps: (r.steps ?? []).map((s) => ({ target: s.target, step: s.step, index: s.index, match: s.match, failure: s.failure ?? null, stateMismatches: s.state })),
    leaks: r.leaks ?? null,
    pageErrors: r.pageErrors.slice(0, 20),
    diagnostics: r.diagnostics.filter((d) => d.severity !== 'info'),
    discoveredSteps: r.discoveredSteps ?? null,
  };
  const text = [`${r.file}: lowest match ${(r.minMatch * 100).toFixed(2)}%`, ...structured.comparisons.map((c) => `  ${c.target} ${c.state}: ${(c.match * 100).toFixed(2)}%`), ...structured.steps.map((s) => `  ${s.target} step "${s.step}": ${(s.match * 100).toFixed(2)}%${s.failure ? ` (${s.failure})` : ''}`), ...structured.diagnostics.map((d) => `  [${d.severity}] ${d.code}: ${d.message}`)].join('\n');
  return { text, structured: asJson(structured) };
}

async function gateTool(root: string, a: JsonObject, signal: AbortSignal): Promise<ToolOutput> {
  const file = inside(root, str(a['file']) ?? '', 'file', true);
  const candidates = (strList(a['candidates']) ?? []).map((c) => inside(root, c, 'candidate', true));
  const target = str(a['target']);
  if (target !== 'vue' && target !== 'svelte' && target !== 'angular') throw new MorphError('gate-target', 'target must be vue, svelte or angular.');
  const r = await runGate(file, candidates, { root: projectRoot(root, file), target, signal, ...renderOptions(root, a) });
  return { text: gateLines(r).join('\n'), structured: asJson(r) };
}

/**
 * Without a rule: what the file is refused for, as the question a rule answers. With one: whether it is kept. The agent
 * that calls this writes the rule. Nothing here asks a model.
 */
async function learnTool(root: string, a: JsonObject, signal: AbortSignal): Promise<ToolOutput> {
  const file = inside(root, str(a['file']) ?? '', 'file', true);
  const project = projectRoot(root, file);
  resolveInside(root, join(project, RULES_FOLDER));
  const targets = strList(a['targets'])?.filter((t): t is Target => (TARGETS as readonly string[]).includes(t));
  const options = { root: project, signal, ...(targets ? { targets } : {}) };
  if (a['rule'] !== undefined) {
    const taught = await teach(file, a['rule'], options);
    const { decision, path } = taught;
    return { text: taughtLines(taught).join('\n'), structured: asJson({ kept: path !== null, path, at: decision.at ?? null, reason: decision.reason ?? null, results: decision.results }) };
  }
  const { piece, question } = await learn(file, options);
  if (!piece || !question) return { text: 'The file is not refused: there is nothing to learn from it.', structured: { refused: false } };
  const next = 'Write the rule yourself and call morph_learn again with the same file and targets, and the rule as `rule`.';
  return { text: [question.system, question.prompt, next].join('\n\n'), structured: asJson({ refused: true, target: piece.target, code: piece.error.code, instructions: question.system, question: question.prompt, next }) };
}

const BODIES: Record<ToolName, Body> = { morph_convert: convertTool, morph_prove: proveTool, morph_verify: verifyTool, morph_gate: gateTool, morph_learn: learnTool };

/** Runs one tool on arguments the server has checked against its fields (server.ts). Once the signal aborts it rejects with its reason. */
export function runTool(tool: ToolName, root: string, args: JsonObject, signal: AbortSignal): Promise<ToolOutput> {
  return BODIES[tool](root, args, signal);
}
