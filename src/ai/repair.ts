import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CompileOptions, Diagnostic, EmittedFile, Status, Target, TargetResult, VerifyOptions, VerifyResult, VerifyStep, WebTarget } from '../types.js';
import { compileFile } from '../pipeline.js';
import { makeProject } from '../analyzer/deps.js';
import { runVerify } from '../verify/runner.js';
import { checkpoint, untilAborted } from '../utils/abort.js';
import { MorphError, errorMessage } from '../utils/errors.js';
import { complete, envSecrets, redact, type ProviderName, type ProviderOptions } from './provider.js';
import { ASSIST_GATES, ASSIST_MATCH, NOT_CONVERTED, browserVerdict, extractCode, gateable, staticGates, type AssistGate, type AssistStop, type GateFailure } from './gate.js';

export { ASSIST_GATES, type AssistGate, type AssistStop } from './gate.js';

const MAX_REPAIR_ITERATIONS = 3;
/** Provider errors that say the options are wrong, not that this attempt failed (provider.ts). */
// a CLI that is not installed, or one that cannot be started without a shell, fails the same way every time
const CONFIG_ERRORS = new Set(['ai-no-key', 'ai-no-model', 'ai-provider', 'ai-cli-missing', 'ai-cli-shim']);

/** What a writer is asked for: one generated file, written again so that it behaves as the React original does. */
export interface AssistRequest {
  target: WebTarget;
  /** the React original: its path relative to the project root, and its text */
  sourceFile: string;
  source: string;
  /** the generated file to write again: its path in the output, and the compiler's text */
  generatedPath: string;
  generated: string;
  /** the compiler's diagnostics for this target (info notes left out) */
  diagnostics: Diagnostic[];
  /** 1 to 3 */
  attempt: number;
  /** why the previous attempt was rejected (null on the first) */
  previous: string | null;
  /** aborts when the run is stopped (the run does not wait for a writer that goes on) */
  signal?: AbortSignal;
}

/**
 * Writes one candidate: returns a reply whose longest fenced code block is the whole new file. The default writer asks
 * the chosen provider; tests and callers with their own writer pass one here (no provider is called then).
 */
export type AssistWriter = (request: AssistRequest) => Promise<string>;

export interface RepairOptions extends CompileOptions, Partial<Omit<ProviderOptions, 'provider' | 'signal'>> {
  target: Target;
  /** the model provider (an HTTPS one, or a local official CLI: see PROVIDERS); needed unless `writer` is given */
  provider?: ProviderName;
  /** writes the candidates in place of a provider (no request is made then) */
  writer?: AssistWriter;
  /** at most 3 */
  maxIterations?: number;
  /**
   * also start when the compiler's own output converts but fails the browser gate (a match under 99% in a state or a
   * step, or a leak): verify runs on it first. Without it, assisted mode starts only on blocking diagnostics.
   */
  verify?: boolean;
  /**
   * how the browser gate renders: export, props, states, steps, viewport, Chrome (`unmount` is always on). Without
   * `steps`, the script is discovered on the React page (`autoSteps`, on by default; `autoSteps: false` turns it off)
   * once, and the same script then judges every attempt.
   */
  verifyOptions?: Omit<VerifyOptions, 'targets' | 'files' | 'compiled' | 'unmount' | 'signal'>;
}

/** Assisted mode for a batch: how to ask (provider or writer) and how to render; each refused target is its own run. */
export type AssistOptions = Omit<RepairOptions, 'target' | 'verify' | keyof CompileOptions>;

export interface RepairAttempt {
  iteration: number;
  accepted: boolean;
  /** the gate (or the step before them) that rejected it; null when accepted */
  failedGate: AssistStop | null;
  /** the gates it passed, in order */
  passed: AssistGate[];
  /** the lowest match in the browser gate, when it got that far */
  score: number | null;
  reason: string;
}

export interface RepairResult {
  file: string;
  target: Target;
  /** whether assisted mode started (blocking diagnostics, or with `verify` the compiler's output failing the browser gate) */
  triggered: boolean;
  /** whether a model-written candidate passed every gate and replaced the compiler's output */
  accepted: boolean;
  /** `assisted` when accepted; else the compiler's own status */
  status: Status;
  /** with `verify`: the lowest match of the compiler's own output; else null */
  initialScore: number | null;
  /** the lowest match of the result (the accepted candidate's, else `initialScore`) */
  finalScore: number | null;
  attempts: RepairAttempt[];
  /** the accepted candidate's files, or the compiler's own, unchanged */
  files: EmittedFile[];
  /** the target's result: the compiler's own when nothing was accepted (byte for byte), else status `assisted` with an `assisted` warning */
  diagnostics: Diagnostic[];
  result: TargetResult;
  /** why nothing was asked although the conversion needed it (React Native; no component file in the output) */
  skipped?: string;
}

const SYSTEM =
  'You rewrite one file of a React-to-framework compiler\'s output. You receive the original React component, the generated file and the compiler diagnostics. Reply with the complete new generated file in one fenced code block, nothing else. It must render and behave exactly as the React original in every state, pass the framework\'s compiler and its strict type check, and tear down on unmount everything it starts. Keep the same props and file name; use only the target framework and the packages the generated file already imports; never add a runtime package.';

/** The default writer: one request to the chosen provider per attempt. */
function providerWriter(options: RepairOptions, provider: ProviderName): AssistWriter {
  // `executable` (tests only) reaches a CLI provider
  const { model, apiKey, baseUrl, fetchImpl, timeoutMs, executable } = options;
  const opts: ProviderOptions = { provider, ...(model ? { model } : {}), ...(apiKey !== undefined ? { apiKey } : {}), ...(baseUrl ? { baseUrl } : {}), ...(fetchImpl ? { fetchImpl } : {}), ...(timeoutMs ? { timeoutMs } : {}), ...(executable ? { executable } : {}) };
  return async (r) => {
    const issues = r.diagnostics.map((d) => `- [${d.severity}] ${d.code}: ${d.message}`).join('\n');
    const prompt = `Target: ${r.target}\n\nOriginal React component (${r.sourceFile}):\n\`\`\`tsx\n${r.source}\n\`\`\`\n\nGenerated file (${r.generatedPath}):\n\`\`\`\n${r.generated}\n\`\`\`\n\nDiagnostics:\n${issues || '- (none: the output does not match React in the browser)'}${r.previous ? `\n\nYour previous attempt was rejected: ${r.previous}` : ''}`;
    return complete({ ...opts, ...(r.signal ? { signal: r.signal } : {}) }, SYSTEM, prompt);
  };
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Assisted mode (opt-in): a model rewrites the file the compiler could not convert, and its result is accepted only if
 * it passes every gate: the target's real compiler, the strict type check, the browser harness against the React
 * original (99% in every state and step, unmount check clean). "Better than before" is not acceptance. It starts only
 * on blocking diagnostics (or, with `verify`, on the compiler's output failing the browser gate) and makes at most 3
 * attempts. An accepted result has status `assisted` and a warning that says a model wrote it and which gates it
 * passed; when nothing is accepted the result is the compiler's own, unchanged, and each attempt names the gate that
 * rejected it. Secrets are redacted from everything reported. Once its signal aborts the run rejects with the signal's
 * reason: a stop is never counted as an attempt that failed.
 */
export async function runRepair(file: string, options: RepairOptions): Promise<RepairResult> {
  const entry = resolve(file);
  const iterations = Math.max(0, Math.min(options.maxIterations ?? MAX_REPAIR_ITERATIONS, MAX_REPAIR_ITERATIONS));
  const { target, signal } = options;
  if (!options.writer && !options.provider) throw new MorphError('ai-provider', 'Assisted mode needs a provider (anthropic, openai, ollama, gemini, openrouter, xai, claude-cli, codex-cli, gemini-cli) or a writer.');
  const project = makeProject(entry, options);
  const compileOptions: CompileOptions = { ...(options.root ? { root: options.root } : {}), ...(options.aliases ? { aliases: options.aliases } : {}), ...(options.signal ? { signal: options.signal } : {}), ...(options.typecheck === false ? { typecheck: false } : {}), ...(options.fonts ? { fonts: options.fonts } : {}) };
  const compiled = await compileFile(entry, { ...compileOptions, targets: [target] });
  const own = compiled.targets[0];
  if (!own) throw new Error('no target result');
  const base = (triggered: boolean, attempts: RepairAttempt[], initialScore: number | null, skipped?: string): RepairResult => ({ file: compiled.file, target, triggered, accepted: false, status: own.status, initialScore, finalScore: initialScore, attempts, files: own.files, diagnostics: own.diagnostics, result: own, ...(skipped ? { skipped } : {}) });
  const blocking = own.diagnostics.some((d) => d.severity === 'error');
  // React Native has no browser harness: a model-written result could never pass every gate, so none is asked for
  if (!gateable(target)) return base(false, [], null, blocking ? 'react-native has no browser harness, so a model-written result could never pass every gate; nothing was asked' : undefined);
  const render = options.verifyOptions ?? {};
  const states = render.states ?? ['idle', 'hover', 'active'];
  // without a given script, auto-steps is on by default, so every candidate is proved
  // behaviourally as well as visually; the first run's discovered script then judges every later run
  const { autoSteps: autoOption, ...renderRest } = render;
  const discover = render.steps === undefined && autoOption !== false;
  let steps: VerifyStep[] = render.steps ?? [];
  let discovered = !discover;
  const forVerify = (files: EmittedFile[] | null): VerifyOptions => ({
    ...compileOptions,
    ...renderRest,
    targets: [target],
    compiled,
    unmount: true,
    // the content check: the text and the SVG shapes on the page (a wrong icon or digit), as in gate
    content: true,
    ...(discovered ? { steps } : { autoSteps: autoOption === undefined ? true : autoOption }),
    ...(files ? { files: { [target]: files } } : {}),
  });
  // what a run discovered becomes the script of every later run
  const adopt = (r: VerifyResult): void => {
    if (!discovered && r.discoveredSteps) {
      steps = r.discoveredSteps;
      discovered = true;
    }
  };
  let initialScore: number | null = null;
  let triggered = blocking;
  if (!blocking && options.verify && own.validated) {
    const r = await runVerify(entry, forVerify(null));
    adopt(r);
    initialScore = r.minMatch;
    triggered = browserVerdict(r, target, states, steps, own.diagnostics) !== null;
  }
  if (!triggered) return base(false, [], initialScore);

  const secrets = [options.apiKey, ...envSecrets()];
  const writer = options.writer ?? providerWriter(options, options.provider ?? 'anthropic');
  // the file to write again: the component holding the compiler's marks, else the first component
  // (Vue, Svelte): a component the compiler refused whole (a class component) has no file at all; the one verify renders
  // is then asked for as a new file where the emitter would have put it, beside the file's other components
  const marked = own.files.find((f) => f.kind === 'component' && NOT_CONVERTED.test(f.contents));
  const ext = target === 'vue' ? '.vue' : target === 'svelte' ? '.svelte' : null;
  const wanted = render.exportName ?? compiled.analysis.components.find((c) => c.isDefault)?.name ?? compiled.analysis.components.find((c) => c.exported)?.name;
  const anyComponent = own.files.find((f) => f.kind === 'component');
  const missing =
    !marked && ext && wanted && anyComponent && !own.files.some((f) => f.kind === 'component' && f.path.endsWith(`/${wanted}${ext}`))
      ? { path: `${anyComponent.path.slice(0, anyComponent.path.lastIndexOf('/') + 1)}${wanted}${ext}`, contents: '', kind: 'component' as const }
      : null;
  const component = marked ?? missing ?? anyComponent;
  if (!component) return base(true, [], initialScore, 'the output has no component file to write again (the refused code is in a module); nothing was asked');
  const baseFiles = missing ? [...own.files, missing] : own.files;
  const source = readFileSync(entry, 'utf8');
  const attempts: RepairAttempt[] = [];
  let previous: string | null = null;
  for (let i = 1; i <= iterations; i++) {
    const reject = (failure: GateFailure, passed: AssistGate[], score: number | null): void => {
      const reason = redact(failure.reason, secrets);
      attempts.push({ iteration: i, accepted: false, failedGate: failure.gate, passed, score, reason });
      previous = `${failure.gate}: ${reason}`;
    };
    let reply: string;
    await checkpoint(signal);
    try {
      const asked = writer({ target, sourceFile: compiled.file, source, generatedPath: component.path, generated: component.contents, diagnostics: own.diagnostics.filter((d) => d.severity !== 'info'), attempt: i, previous, ...(signal ? { signal } : {}) });
      reply = await untilAborted(asked, signal);
    } catch (error) {
      signal?.throwIfAborted();
      reject({ gate: 'provider', reason: errorMessage(error) }, [], null);
      // a missing key, model or provider name fails the same way every time: no further attempt
      if (error instanceof MorphError && CONFIG_ERRORS.has(error.code)) break;
      continue;
    }
    const code = extractCode(reply);
    if (code === null) {
      reject({ gate: 'reply', reason: 'The reply held no fenced code block.' }, [], null);
      continue;
    }
    const candidate = baseFiles.map((f) => (f.path === component.path ? { ...f, contents: code } : f));
    let failure: GateFailure | null;
    try {
      failure = await staticGates(candidate, target, project.root);
    } catch (error) {
      failure = { gate: 'compiler', reason: `the check could not run: ${errorMessage(error)}` };
    }
    await checkpoint(signal);
    if (failure) {
      reject(failure, failure.gate === 'typecheck' ? ['compiler'] : [], null);
      continue;
    }
    let score: number | null = null;
    try {
      const r = await runVerify(entry, forVerify(candidate));
      adopt(r);
      score = r.minMatch;
      failure = browserVerdict(r, target, states, steps, own.diagnostics);
    } catch (error) {
      signal?.throwIfAborted();
      failure = { gate: 'browser', reason: `the browser harness could not run: ${errorMessage(error)}` };
    }
    if (failure) {
      reject(failure, failure.gate === 'unmount' ? ['compiler', 'typecheck', 'browser'] : ['compiler', 'typecheck'], score);
      continue;
    }
    attempts.push({ iteration: i, accepted: true, failedGate: null, passed: [...ASSIST_GATES], score, reason: 'Passed every gate.' });
    const proof = `${plural(states.length, 'state')}${steps.length ? ` and ${plural(steps.length, 'step')}` : ''}`;
    const typecheck = target === 'angular' ? "the Angular compiler in strict mode (ngtsc, strictTemplates)" : `the ${target} compiler, the strict type check`;
    const assisted: Diagnostic = {
      code: 'assisted',
      severity: 'warning',
      message: `${component.path} was written by a model (assisted mode, attempt ${i}), not by the compiler. It passed every gate: ${typecheck}, the browser harness against the React original (${proof}, lowest match ${((score ?? 0) * 100).toFixed(2)}%, at least ${ASSIST_MATCH * 100}% needed) and the unmount check. Only those states and steps were compared; review the file as you would any hand-written code.${blocking ? ` The compiler refused it because: ${own.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join(' ')}` : ''}`,
      file: compiled.file,
      target,
    };
    // the compiler's errors were about the code the model replaced, which every gate now checked: they go with it, and
    // the warning repeats them; so do the type check's findings, which the gate ran again on the result and found none.
    // Its other warnings stay: some may be about the replaced file, but a warning kept errs on the side of caution
    const diagnostics = [assisted, ...own.diagnostics.filter((d) => d.severity !== 'error' && d.code !== 'type-error')];
    const result: TargetResult = { target, status: 'assisted', files: candidate, diagnostics, validated: true };
    return { file: compiled.file, target, triggered: true, accepted: true, status: 'assisted', initialScore, finalScore: score, attempts, files: candidate, diagnostics, result };
  }
  return base(true, attempts, initialScore);
}
