import type { Diagnostic, EmittedFile } from '../../types.js';
import type { GraphNode } from '../../pipeline.js';
import { emitNative, type EmitNativeInput } from './emit.js';
import { chooseWebParts, partDiagnostics, type WebPartPlan } from './web/index.js';

export interface LadderInput extends Omit<EmitNativeInput, 'diagnostics' | 'web'> {
  /** what is done to the files before they are checked: their final layout */
  finish: (files: EmittedFile[]) => Promise<EmittedFile[]>;
  /** the checks of the output; none when the conversion was asked not to check */
  check: ((files: EmittedFile[]) => Diagnostic[]) | null;
}

export interface LadderResult {
  files: EmittedFile[];
  packages: Map<string, string>;
  /** what the writer said */
  diagnostics: Diagnostic[];
  /** what the checks said */
  validation: Diagnostic[];
}

/** Every round moves at least one more file into a web view, so this is never reached by a graph of ordinary depth. */
const ROUNDS = 6;

/**
 * Writes the conversion natively, and what cannot be native in a web view: a file with an error (from the writer or from
 * the checks of what it wrote) is written again as a part that runs in one, labelled, with the reason. When that cannot
 * be done either, or web views are not wanted, the native output stands, with its errors.
 */
export async function emitDownTheLadder({ finish, check, ...input }: LadderInput): Promise<LadderResult> {
  const cannot = new Map<string, string>();
  let web: WebPartPlan[] = [];
  let native: LadderResult | null = null;
  const stay = (why: string): LadderResult => {
    const result = native ?? { files: [], packages: new Map(), diagnostics: [], validation: [] };
    const entry = input.nodes.at(-1);
    return { ...result, diagnostics: [...result.diagnostics, { code: 'no-web-view', severity: 'info', message: `It cannot run in a web view either: ${why}.`, target: 'react-native', ...(entry ? { file: entry.rel } : {}) }] };
  };
  for (let round = 0; round < ROUNDS; round++) {
    const diagnostics: Diagnostic[] = [];
    const made = await emitNative({ ...input, diagnostics, web });
    const files = await finish(made.files);
    const result: LadderResult = { files, packages: made.packages, diagnostics: [...diagnostics, ...web.flatMap(partDiagnostics)], validation: check?.(files) ?? [] };
    native ??= result;
    const errors = [...diagnostics, ...result.validation].filter((d) => d.severity === 'error');
    if (!errors.length || input.project.nativeOnly) return result;

    const before = cannot.size;
    for (const error of errors) {
      const node = fileOf(error, input.nodes);
      if (!node) return stay(`${error.message.replace(/\.$/, '')} (in a file that is not of the source)`);
      if (!cannot.has(node.file)) cannot.set(node.file, reasonOf(error));
    }
    if (cannot.size === before) return stay('what is wrong is still wrong there');
    const choice = chooseWebParts(input, cannot);
    if ('refused' in choice) return stay(choice.refused);
    web = [...choice.parts.values()];
  }
  return stay('too many of its files cannot be native');
}

/** The file of the source an error is about: errors of the writer name it, errors of the checks name what was written from it. */
function fileOf(error: Diagnostic, nodes: readonly GraphNode[]): GraphNode | null {
  const bare = (path: string): string => path.replace(/\.(tsx|ts|jsx|js|mts|mjs)$/, '');
  return nodes.find((n) => n.rel === error.file) ?? nodes.find((n) => !n.css && !n.data && bare(n.rel) === bare(error.file ?? '')) ?? null;
}

/** The message without the place the checks put before it (`card.tsx: line 12: …`). */
const reasonOf = (error: Diagnostic): string => error.message.replace(/^\S+: (?:line \d+: )?(?=\S)/, (place) => (error.file && place.startsWith(error.file) ? '' : place));
