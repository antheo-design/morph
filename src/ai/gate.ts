import type { Diagnostic, EmittedFile, InteractionState, StepStateMismatch, Target, VerifyResult, VerifyStep, WebTarget } from '../types.js';
import { contentExcerpt } from '../verify/steps.js';
import { validateAngular, validateFiles } from '../validate.js';
import { typecheckWeb } from '../typecheck/index.js';
import { useProjectLib } from '../typecheck/host.js';

/** The match every state and every step must reach against the React original. */
export const ASSIST_MATCH = 0.99;

/**
 * The gates a model-written result must pass, in the order they run: the target's real compiler, the strict type check
 * (vue-tsc / svelte-check's; Angular's compiler is already strict, so for Angular both are one run of ngtsc with
 * strictTemplates), the browser harness against the React original (every state and every step at 99% or more, no
 * page error, no DOM fact that differs after a step) and the unmount check (it leaves nothing running that React
 * does not).
 */
export type AssistGate = 'compiler' | 'typecheck' | 'browser' | 'unmount';
export const ASSIST_GATES: readonly AssistGate[] = ['compiler', 'typecheck', 'browser', 'unmount'];

/** What stopped an attempt: a gate, or the step before them (`reply`: no code in the reply; `provider`: the call failed). */
export type AssistStop = AssistGate | 'reply' | 'provider';

export interface GateFailure {
  gate: AssistStop;
  reason: string;
  /** every problem the gate found, located (`path:line: message`), at most 20; `reason` names the first */
  details?: string[];
}

/** At most this many located problems are kept in `GateFailure.details`. */
const MAX_DETAILS = 20;
function located(p: { path?: string; file?: string; line?: number | null; message: string }): string {
  return `${p.path ?? p.file ?? ''}${p.line ? `:${p.line}` : ''}: ${firstLine(p.message)}`;
}

/** The compiler marks code it could not convert; a result that still holds such a mark is not a conversion. */
export const NOT_CONVERTED = /antheo-morph: (not converted|elements in script code are not converted)/;

/** The code in a reply: the longest fenced block, or null when there is none. */
export function extractCode(reply: string): string | null {
  const fenced = [...reply.matchAll(/```[a-zA-Z]*\r?\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
  if (!fenced.length) return null;
  return fenced.sort((a, b) => b.length - a.length)[0] ?? null;
}

const firstLine = (text: string): string => text.split('\n')[0] ?? text;

/**
 * The gates that run without a browser: the compiler marks, the target's real compiler, the strict type check.
 * Returns the first failure, or null when all of them pass.
 */
export async function staticGates(files: EmittedFile[], target: WebTarget, projectRoot: string): Promise<GateFailure | null> {
  const marked = files.find((f) => NOT_CONVERTED.test(f.contents));
  if (marked) return { gate: 'compiler', reason: `${marked.path} still holds code the compiler marked as not converted.` };
  if (target === 'angular') {
    const problems = await validateAngular(files, projectRoot);
    if (problems.length) return { gate: 'compiler', reason: `the Angular compiler in strict mode rejected it: ${firstLine(problems[0]?.message ?? '')}`, details: problems.slice(0, MAX_DETAILS).map(located) };
    return null;
  }
  const isData = (f: EmittedFile): boolean => f.path.endsWith('.json');
  const problems = validateFiles(files.filter((f) => !isData(f)), target);
  if (problems.length) return { gate: 'compiler', reason: `the ${target} compiler rejected it: ${firstLine(problems[0]?.message ?? '')}`, details: problems.slice(0, MAX_DETAILS).map(located) };
  for (const f of files.filter(isData)) {
    try {
      JSON.parse(f.contents);
    } catch {
      return { gate: 'compiler', reason: `${f.path} is not valid JSON.` };
    }
  }
  useProjectLib(projectRoot);
  const typed = await typecheckWeb(files, target, projectRoot);
  if (typed.length) {
    const p = typed[0];
    return { gate: 'typecheck', reason: `the strict type check found ${typed.length} error${typed.length === 1 ? '' : 's'}, first: ${p?.path}${p?.line ? `:${p.line}` : ''}: ${firstLine(p?.message ?? '')}`, details: typed.slice(0, MAX_DETAILS).map(located) };
  }
  return null;
}

const diagnosticKey = (d: Diagnostic): string => `${d.code}\u0000${d.target ?? ''}\u0000${d.message}`;

/**
 * Judges one verify run (made with `unmount: true` and the candidate's files for `target`) against the bar: every state
 * asked for and every step compared and at 99% or more, no DOM fact different after a step, no error on the target's
 * page, no error of the run itself, and the unmount check clean against React's. `compilerDiagnostics` are the
 * compile's own, which verify repeats about the compiler's output (the candidate replaced it): they are not the run's.
 * Returns the first failure, or null when the candidate passes.
 */
export function browserVerdict(result: VerifyResult, target: WebTarget, states: readonly InteractionState[], steps: readonly VerifyStep[], compilerDiagnostics: readonly Diagnostic[]): GateFailure | null {
  const own = new Set(compilerDiagnostics.map(diagnosticKey));
  const errors = result.diagnostics.filter((d) => d.severity === 'error' && !own.has(diagnosticKey(d)) && (d.target === undefined || d.target === target));
  // what the unmount check says is the unmount gate's, judged after the renders
  const UNMOUNT = new Set(['unmount-failed', 'unmount-leak']);
  const runErrors = errors.filter((d) => !UNMOUNT.has(d.code));
  if (runErrors.length) return { gate: 'browser', reason: `${runErrors[0]?.code}: ${firstLine(runErrors[0]?.message ?? '')}` };
  const pageErrors = result.pageErrors.filter((e) => e.startsWith(`${target}:`));
  if (pageErrors.length) return { gate: 'browser', reason: `the ${target} page threw: ${firstLine(pageErrors[0] ?? '')}` };
  for (const state of states) {
    const c = result.comparisons.find((x) => x.target === target && x.state === state);
    if (!c) return { gate: 'browser', reason: `the ${state} state was not compared.` };
    if (c.match < ASSIST_MATCH) return { gate: 'browser', reason: `${state}: ${(c.match * 100).toFixed(2)}% of pixels match React's (needs 99%).` };
  }
  // what the page shows (its text and the shapes it draws): a wrong icon or digit is a few dozen pixels, under 1% of the
  // page, so the pixel score passes it; this does not
  const start = result.contentStart?.find((c) => c.target === target);
  if (result.contentStart && !start) return { gate: 'browser', reason: `what the ${target} page shows at rest was not compared.` };
  if (start?.mismatches.length) return { gate: 'browser', reason: `at rest: ${contentReason(start.mismatches[0])}` };
  for (const [index, step] of steps.entries()) {
    const c = result.steps?.find((x) => x.target === target && x.index === index);
    if (!c) return { gate: 'browser', reason: `step "${step.name}" was not compared.` };
    if (c.failure) return { gate: 'browser', reason: `step "${step.name}": ${c.failure}` };
    if (c.match < ASSIST_MATCH) return { gate: 'browser', reason: `step "${step.name}": ${(c.match * 100).toFixed(2)}% match React's (needs 99%).` };
    if (c.state.length) {
      const s = c.state[0];
      return { gate: 'browser', reason: `step "${step.name}": ${s?.fact} is ${s?.actual ?? 'missing'}, React's is ${s?.react ?? 'missing'}.` };
    }
    if (c.content?.length) return { gate: 'browser', reason: `step "${step.name}": ${contentReason(c.content[0])}` };
  }
  if (result.minMatch < ASSIST_MATCH) return { gate: 'browser', reason: `the lowest match is ${(result.minMatch * 100).toFixed(2)}% (needs 99%).` };
  const unmountFailed = errors.find((d) => d.code === 'unmount-failed');
  if (unmountFailed) return { gate: 'unmount', reason: firstLine(unmountFailed.message) };
  const unmountLeak = errors.find((d) => d.code === 'unmount-leak');
  const leaks = result.leaks?.find((l) => l.framework === target);
  if (!leaks) return { gate: 'unmount', reason: `${target} was not measured after unmount.` };
  if (!leaks.beyondReact) return { gate: 'unmount', reason: 'React could not be measured after unmount, so there is nothing to compare with.' };
  if (!leaks.clean) {
    const b = leaks.beyondReact;
    const left = [
      b.raf ? `${b.raf} animation frame loop${b.raf === 1 ? '' : 's'}` : '',
      b.intervals ? `${b.intervals} interval${b.intervals === 1 ? '' : 's'}` : '',
      b.timeouts ? `${b.timeouts} timeout${b.timeouts === 1 ? '' : 's'}` : '',
      ...b.listeners.map((l) => `${l.count} ${l.target} ${l.type} listener${l.count === 1 ? '' : 's'}`),
      ...b.observers.map((o) => `${o.count} ${o.kind}${o.count === 1 ? '' : 's'}`),
    ].filter(Boolean);
    return { gate: 'unmount', reason: `after unmount it leaves running what React does not: ${left.join(', ') || 'something'}.` };
  }
  if (unmountLeak) return { gate: 'unmount', reason: firstLine(unmountLeak.message) };
  return null;
}

/** One content difference as a reason: the text and where it first differs, or the icon and how much of it differs. */
function contentReason(m: StepStateMismatch | undefined): string {
  if (!m) return 'what it shows differs from React.';
  if (m.fact === 'content icon') return `${m.react ?? 'an icon'} differs from React's: ${m.actual ?? 'it is missing'} (a different icon or mark, or none).`;
  const what = m.fact === 'content text' ? 'the text it shows' : m.fact;
  const { react, actual } = contentExcerpt(m.react ?? '', m.actual ?? '');
  return `${what} differs from React's: "${actual}" where React's is "${react}".`;
}

/** The web targets the browser gate can run for; React Native has no browser harness, so it can never pass every gate. */
export function gateable(target: Target): target is WebTarget {
  return target === 'vue' || target === 'svelte' || target === 'angular';
}
