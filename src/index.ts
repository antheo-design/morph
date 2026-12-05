/**
 * @antheo/morph: compile animated React UI components to Vue 3, Svelte 5 and React Native, and verify the web output
 * against the React original, pixel by pixel, in a sandboxed headless Chromium. Everything here works offline.
 */
import { resolve } from 'node:path';
import type { AnalyzeResult, BatchOptions, BatchReport, CompileOptions, CompileResult, ProjectOptions, VerifyOptions, VerifyResult } from './types.js';
import { makeProject } from './analyzer/deps.js';
import { buildAnalysis } from './analyzer/manifest.js';
import { buildGraph, compileFile } from './pipeline.js';
import { runBatch } from './batch.js';
import { runVerify } from './verify/runner.js';
import { runRepair, type AssistOptions, type RepairOptions, type RepairResult } from './ai/repair.js';
import { runGate, type GateOptions, type GateResult } from './gate.js';
import { addFromRegistry as runAdd, type AddOptions, type AddResult } from './registry/add.js';
import { publishFolder, type PublishOptions, type PublishResult } from './registry/publish.js';

export type * from './types.js';
export type { AssistGate, AssistOptions, AssistRequest, AssistStop, AssistWriter, RepairAttempt, RepairOptions, RepairResult } from './ai/repair.js';
export { TARGETS } from './types.js';
export { readFolderList } from './batch.js';
export { glslToSksl } from './targets/react-native/skia.js';
export { cleanup } from './utils/cleanup.js';

/** What a component file is made of: components, props, hooks, imports, web features and every finding. */
export async function analyze(file: string, options: ProjectOptions = {}): Promise<AnalyzeResult> {
  const entry = resolve(file);
  const project = makeProject(entry, options);
  const { nodes, diagnostics } = buildGraph(entry, project);
  return buildAnalysis(entry, nodes, project, diagnostics);
}

/** Compiles a component file (and the local files it imports) to Vue 3, Svelte 5 and React Native. */
export async function compile(file: string, options: CompileOptions = {}): Promise<CompileResult> {
  return compileFile(file, options);
}

/**
 * Compiles every component under a folder and returns an honest clean / partial / unsupported scorecard. With `assist`
 * (assisted mode, opt-in), each refused web target is offered to the model and counted `assisted` only if it passes
 * every gate.
 */
export async function batch(input: string, options: BatchOptions & { assist?: AssistOptions } = {}): Promise<BatchReport> {
  return runBatch(input, options);
}

/** Renders the React original and its Vue and Svelte output in a sandboxed Chromium and compares them pixel by pixel. */
export async function verify(file: string, options: VerifyOptions = {}): Promise<VerifyResult> {
  return runVerify(file, options);
}

/**
 * Assisted mode (opt-in): on blocking diagnostics (or, with `verify`, a browser match under 99%), a model rewrites the
 * file, at most 3 times; a result is accepted only if it passes every gate (compiler, strict type check, browser harness
 * against React, unmount check) and then has status `assisted`. Otherwise the compiler's output comes back unchanged.
 */
export async function repair(file: string, options: RepairOptions): Promise<RepairResult> {
  return runRepair(file, options);
}

// the four gates on a hand- or agent-written candidate
export type { GateCheck, GateOptions, GateResult, GateScore, GateStatus } from './gate.js';
export type { CliProviderName, HttpProviderName, ProviderName, ProviderOptions } from './ai/provider.js';

/**
 * Runs the four gates assisted mode holds a model-written file to, on candidate files a person or an agent wrote for one
 * web target: the target's real compiler (and no `not converted` mark), the strict type check, the browser harness
 * against the React original (99% in every state and step, no DOM fact that differs, no page error) and the unmount
 * check. `passed` only when all four pass; otherwise `failedGate` and `reason` name the first that failed.
 */
export async function gate(sourceFile: string, candidateFiles: string | readonly string[], options: GateOptions): Promise<GateResult> {
  return runGate(sourceFile, typeof candidateFiles === 'string' ? [candidateFiles] : candidateFiles, options);
}

// a shadcn-format registry item into a Vue, Svelte or Angular project
export type { AddEntry, AddOptions, AddResult } from './registry/add.js';
export type { RegistryFile, RegistryItem } from './registry/item.js';

/**
 * Converts a shadcn-format registry item (an https URL, fetched through the SSRF guard, or a local .json file) and the
 * items it depends on into the project in `options.projectDir` (default: the working directory). The `npm install`
 * line it returns is never run. See the README, "Add".
 */
export async function addFromRegistry(input: string, options: AddOptions = {}): Promise<AddResult> {
  return runAdd(input, options);
}

// a folder of React components as shadcn-format registries for Vue, Svelte and Angular, with a scorecard
export type { ComponentCard, PublishOptions, PublishResult, PublishedRegistry, Scorecard, TargetCard, TargetTotals, VerifyCard } from './registry/publish.js';

/**
 * Publishes a folder of React components: runs `batch`, then writes `<out>/<target>/registry.json` and one registry item
 * per converted component for each of Vue, Svelte and Angular, plus `<out>/SCORECARD.md` and `<out>/scorecard.json`
 * (with `verify`, each clean component's lowest browser match and leak status). See the README, "Publish".
 */
export async function publish(folder: string, options: PublishOptions): Promise<PublishResult> {
  return publishFolder(folder, options);
}
