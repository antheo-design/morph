import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { CompileOptions, EmittedFile, InteractionState, LeakCounts, ProjectOptions, StepComparison, VerifyResult, VerifyStep, WebTarget } from './types.js';
import { compileFile } from './pipeline.js';
import { makeProject } from './analyzer/deps.js';
import { runVerify } from './verify/runner.js';
import type { DiffCluster } from './verify/diff.js';
import { checkSteps } from './verify/steps.js';
import { checkpoint } from './utils/abort.js';
import { MAX_INPUT_BYTES } from './utils/fs-safe.js';
import { MorphError, errorMessage } from './utils/errors.js';
import { ASSIST_GATES, ASSIST_MATCH, browserVerdict, staticGates, type AssistGate, type GateFailure } from './ai/gate.js';

/**
 * `gate` (v0.3 Milestone A): the four gates assisted mode holds a model-written file to, run on a candidate a person or
 * an agent wrote. It reuses assisted mode's own gates (src/ai/gate.ts: staticGates, browserVerdict), never a second set.
 */

/** At most this many candidate files per run. */
export const MAX_CANDIDATES = 16;

export interface GateOptions extends ProjectOptions {
  target: WebTarget;
  /** the named export to render; default: the file's default export, else its first exported component */
  exportName?: string;
  props?: Record<string, unknown>;
  /** default: idle, hover, active */
  states?: InteractionState[];
  /** a script of user actions, each compared with React's */
  steps?: VerifyStep[];
  /** with no `steps`: discover the script on the React page (as verify's autoSteps) */
  autoSteps?: boolean | { maxSteps?: number };
  /** Chrome or Chromium executable; default: the installed Chrome channel */
  executablePath?: string;
  /** stops the run wherever it is: it rejects with the signal's reason */
  signal?: AbortSignal;
}

export type GateStatus = 'pass' | 'fail' | 'not-run';

export interface GateCheck {
  gate: AssistGate;
  status: GateStatus;
  /** why it failed (null when it passed or did not run) */
  reason: string | null;
  /** every located problem the gate found (`path:line: message`), at most 20 */
  details: string[];
}

export interface GateScore {
  /** the lowest match of every state and step (null when the browser gate did not run) */
  minMatch: number | null;
  /** `cluster`: the largest patch of differing pixels and its box (null when none differs): where it differs most, not a verdict */
  states: { state: InteractionState; match: number; cluster: DiffCluster | null }[];
  steps: { name: string; index: number; match: number; failure: string | null; stateMismatches: number; cluster: DiffCluster | null }[];
}

/** The verdict of one `gate` run. The shape is stable (README: "gate"): fields are only added, never renamed or removed. */
export interface GateResult {
  /** the shape's version: 1 */
  version: 1;
  /** the React original, absolute */
  file: string;
  target: WebTarget;
  /** each candidate file and the output path it stood in for */
  candidates: { file: string; replaces: string }[];
  /** true only when all four gates passed */
  passed: boolean;
  /** the first gate that failed, or null */
  failedGate: AssistGate | null;
  /** the failed gate's reason, or null */
  reason: string | null;
  /** the four gates, in the order they run */
  gates: GateCheck[];
  score: GateScore;
  /** what the component left running after unmount beyond React (null when not measured) */
  leaks: { clean: boolean; beyondReact: LeakCounts | null } | null;
  /** the script that was compared (given or discovered) */
  steps: VerifyStep[];
  /** with autoSteps: the script discovered on the React page */
  discoveredSteps: VerifyStep[] | null;
}

function readCandidate(path: string): string {
  const full = resolve(path);
  const stat = existsSync(full) ? statSync(full) : null;
  if (!stat?.isFile()) throw new MorphError('not-found', `Candidate file not found: ${path}`);
  const size = stat.size;
  if (size > MAX_INPUT_BYTES) throw new MorphError('input-too-large', `${path} is ${Math.round(size / 1024)} KB; the limit is ${MAX_INPUT_BYTES / 1024} KB`);
  return readFileSync(full, 'utf8');
}

/**
 * Puts each candidate in place of the output file with the same name (Foo.vue replaces the compiler's Foo.vue). A
 * candidate no output file is named like (the compiler refused the component whole) is added beside the first
 * component file. Two output files with the candidate's name is an error: the candidate's place is not clear.
 */
export function placeCandidates(own: EmittedFile[], candidates: { file: string; contents: string }[]): { files: EmittedFile[]; placed: { file: string; replaces: string }[] } {
  const files = [...own];
  const placed: { file: string; replaces: string }[] = [];
  const firstComponent = own.find((f) => f.kind === 'component');
  const folder = firstComponent ? firstComponent.path.slice(0, firstComponent.path.lastIndexOf('/') + 1) : '';
  const seen = new Set<string>();
  for (const c of candidates) {
    const name = basename(c.file);
    if (seen.has(name)) throw new MorphError('gate-candidate', `Two candidates are named ${name}: each candidate stands in for one output file.`);
    seen.add(name);
    const matches = files.map((f, i) => ({ f, i })).filter(({ f }) => f.path === name || f.path.endsWith(`/${name}`));
    if (matches.length > 1) throw new MorphError('gate-candidate', `${name} matches ${matches.length} output files (${matches.map((m) => m.f.path).join(', ')}); rename the candidate after the one it replaces.`);
    const match = matches[0];
    if (match) {
      files[match.i] = { ...match.f, contents: c.contents };
      placed.push({ file: c.file, replaces: match.f.path });
    } else {
      const path = `${folder}${name}`;
      files.push({ path, contents: c.contents, kind: /\.(vue|svelte)$/.test(name) || /\.component\.ts$/.test(name) ? 'component' : 'module' });
      placed.push({ file: c.file, replaces: path });
    }
  }
  return { files, placed };
}

function scoreOf(result: VerifyResult, target: WebTarget, steps: readonly VerifyStep[]): GateScore {
  const states = result.comparisons.filter((c) => c.target === target).map((c) => ({ state: c.state, match: c.match, cluster: c.cluster ?? null }));
  const stepRows = (result.steps ?? []).filter((s: StepComparison) => s.target === target).map((s) => ({ name: steps[s.index]?.name ?? s.step, index: s.index, match: s.match, failure: s.failure ?? null, stateMismatches: s.state.length, cluster: s.cluster ?? null }));
  const all = [...states.map((s) => s.match), ...stepRows.map((s) => s.match)];
  return { minMatch: all.length ? Math.min(...all) : null, states, steps: stepRows };
}

/**
 * Runs the four gates on candidate files for one web target, in order, stopping at the first that fails: (1) the
 * target's real compiler and no `antheo-morph: not converted` mark left, (2) the strict type check (vue-tsc's /
 * svelte-check's; Angular: ngtsc with strictTemplates covers both), (3) the browser harness against the React original
 * (every state and every step at 99% or more at pixelmatch threshold 0.1, no DOM fact that differs after a step, no page
 * error), (4) the unmount check (nothing left running that React does not leave). Passes only if all four pass.
 */
export async function runGate(sourceFile: string, candidateFiles: readonly string[], options: GateOptions): Promise<GateResult> {
  const { target } = options;
  if (target !== 'vue' && target !== 'svelte' && target !== 'angular') throw new MorphError('gate-target', `gate needs one web target (vue, svelte or angular), not "${String(target)}".`);
  if (!candidateFiles.length) throw new MorphError('gate-candidate', 'gate needs at least one candidate file.');
  if (candidateFiles.length > MAX_CANDIDATES) throw new MorphError('gate-candidate', `gate takes at most ${MAX_CANDIDATES} candidate files.`);
  const entry = resolve(sourceFile);
  if (!existsSync(entry)) throw new MorphError('not-found', `File not found: ${sourceFile}`);
  // a bad script is the caller's error, found before anything is compiled
  if (options.steps?.length) checkSteps(options.steps);
  const candidates = candidateFiles.map((file) => ({ file: resolve(file), contents: readCandidate(file) }));
  const project = makeProject(entry, options);
  const compileOptions: CompileOptions = { ...(options.root ? { root: options.root } : {}), ...(options.aliases ? { aliases: options.aliases } : {}), ...(options.signal ? { signal: options.signal } : {}) };
  const compiled = await compileFile(entry, { ...compileOptions, targets: [target], typecheck: false });
  const own = compiled.targets[0];
  if (!own) throw new MorphError('gate-target', `The compiler returned no result for ${target}.`);
  await checkpoint(options.signal);
  const { files, placed } = placeCandidates(own.files, candidates);
  const states = options.states ?? ['idle', 'hover', 'active'];
  const gates: GateCheck[] = ASSIST_GATES.map((gate) => ({ gate, status: 'not-run', reason: null, details: [] }));
  const result = (failure: GateFailure | null, score: GateScore, leaks: GateResult['leaks'], steps: VerifyStep[], discovered: VerifyStep[] | null): GateResult => {
    const failedGate = failure && failure.gate !== 'reply' && failure.gate !== 'provider' ? failure.gate : null;
    const at = failedGate ? ASSIST_GATES.indexOf(failedGate) : ASSIST_GATES.length;
    for (const [i, g] of gates.entries()) {
      if (i < at) g.status = 'pass';
      else if (i === at && failure) {
        g.status = 'fail';
        g.reason = failure.reason;
        g.details = failure.details ?? [];
      }
    }
    return { version: 1, file: compiled.file, target, candidates: placed, passed: failure === null, failedGate, reason: failure?.reason ?? null, gates, score, leaks, steps, discoveredSteps: discovered };
  };
  const noScore: GateScore = { minMatch: null, states: [], steps: [] };
  let failure: GateFailure | null;
  try {
    failure = await staticGates(files, target, project.root);
  } catch (error) {
    failure = { gate: 'compiler', reason: `the check could not run: ${errorMessage(error)}` };
  }
  await checkpoint(options.signal);
  if (failure) return result(failure, noScore, null, options.steps ?? [], null);
  const auto = options.steps === undefined && options.autoSteps ? { autoSteps: options.autoSteps } : {};
  const verifyResult = await runVerify(entry, {
    ...compileOptions,
    targets: [target],
    compiled,
    files: { [target]: files },
    unmount: true,
    // the content check: the text and the SVG shapes on the page, which a wrong icon or digit changes
    content: true,
    states,
    ...(options.exportName ? { exportName: options.exportName } : {}),
    ...(options.props ? { props: options.props } : {}),
    ...(options.steps ? { steps: options.steps } : {}),
    ...auto,
    ...(options.executablePath ? { executablePath: options.executablePath } : {}),
  });
  const steps = options.steps ?? verifyResult.discoveredSteps ?? [];
  const score = scoreOf(verifyResult, target, steps);
  failure = browserVerdict(verifyResult, target, states, steps, own.diagnostics);
  const measured = verifyResult.leaks?.find((l) => l.framework === target);
  const leaks = measured ? { clean: measured.clean, beyondReact: measured.beyondReact ?? null } : null;
  return result(failure, score, leaks, steps, verifyResult.discoveredSteps ?? null);
}

const pct = (n: number): string => `${(n * 100).toFixed(2)}%`;

/** The verdict as text an agent can act on: the result, each gate, the failing gate's located problems, the scores. */
export function gateLines(r: GateResult): string[] {
  const lines = [r.passed ? `gate ${r.target}: PASS (all 4 gates)` : `gate ${r.target}: FAIL at the ${r.failedGate} gate (${ASSIST_GATES.indexOf(r.failedGate ?? 'compiler') + 1} of 4)`];
  for (const c of r.candidates) lines.push(`  candidate ${c.file} -> ${c.replaces}`);
  for (const g of r.gates) {
    lines.push(`  ${g.gate.padEnd(10)} ${g.status === 'pass' ? 'pass' : g.status === 'fail' ? 'FAIL' : 'not run'}${g.reason ? `  ${g.reason}` : ''}`);
    for (const d of g.details) lines.push(`      ${d}`);
  }
  if (r.score.minMatch !== null) {
    lines.push(`  scores (needs ${pct(ASSIST_MATCH)} each): ${[...r.score.states.map((s) => `${s.state} ${pct(s.match)}`), ...r.score.steps.map((s) => `step "${s.name}" ${pct(s.match)}${s.failure ? ` (${s.failure})` : ''}${s.stateMismatches ? ` (${s.stateMismatches} DOM fact${s.stateMismatches === 1 ? '' : 's'} differ)` : ''}`)].join(', ')}`);
  }
  if (r.discoveredSteps) lines.push(`  auto-steps: ${r.discoveredSteps.length} step(s) discovered on the React page`);
  return lines;
}
