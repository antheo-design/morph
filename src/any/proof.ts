import type { Obligation, ProofReport } from '../form/proof-types.js';
import type { FormReader, FormSource, FormUnit } from '../form/types.js';
import { prove } from '../proof/index.js';
import { readerOf } from '../readers/index.js';
import type { Diagnostic, EmittedFile } from '../types.js';
import { errorMessage } from '../utils/errors.js';

/** What Proof says of one result, compared with the original files: in each part `original` is the place there. */
export interface Compared {
  verdict: ProofReport['verdict'];
  components: { component: string; verdict: ProofReport['verdict']; parts: ComparedPart[]; outside: string[] }[];
}
export interface ComparedPart extends Omit<Obligation, 'react'> {
  original: Obligation['react'];
  /** the learned rule that wrote what stands there, when the part is not proved */
  rule?: string;
}

const CODE = /\.(?:vue|svelte|[cm]?[jt]sx?)$/;

/** Reads the files that were written and compares them with the original ones; null when nothing reads that framework yet. */
export async function compared(original: readonly FormUnit[], framework: FormSource, files: readonly EmittedFile[]): Promise<Compared | null> {
  const read = files.length ? await readerOf(framework) : null;
  if (!read) return null;
  try {
    return comparedWith(read, original, framework, files);
  } catch (error) {
    // a fault of the reader or the checker is no finding about the component, and nothing is proved by it either
    const reason = `The checker itself failed on these files (${errorMessage(error)}).`;
    const part: ComparedPart = { id: 'checker/files', about: 'module', what: 'the files can be compared', verdict: 'open', by: [], reason, original: null, output: null };
    return { verdict: 'open', components: [{ component: original.flatMap((u) => u.components.map((c) => c.name)).at(-1) ?? 'the file', verdict: 'open', parts: [part], outside: [] }] };
  }
}

function comparedWith(read: FormReader, original: readonly FormUnit[], framework: FormSource, files: readonly EmittedFile[]): Compared {
  const all = new Map(files.map((f) => [f.path, f.contents]));
  // the helper files Morph writes beside a component are not the component's code
  const written = files.filter((f) => CODE.test(f.path) && !/(?:^|\/)morph-native\//.test(f.path)).map((f) => read({ file: f.path, code: f.contents, files: all }));
  // Proof takes a React side and another. When React is what was written, the original is the other
  const turned = framework === 'react';
  const reports = turned ? prove(written, original) : prove(original, written);
  const components = reports.map(({ component, verdict, obligations, outside }) => ({
    component,
    verdict,
    parts: obligations.map(({ react, output, ...part }) => ({ ...part, original: turned ? output : react, output: turned ? react : output })),
    outside,
  }));
  const some = (v: ProofReport['verdict']): boolean => components.some((c) => c.verdict === v);
  return { verdict: some('differs') ? 'differs' : some('open') || !components.length ? 'open' : 'proved', components };
}

/** A part that is not the same is a warning like any other; what could not be decided is a note, never silence. */
export function toDiagnostics(proof: Compared): Diagnostic[] {
  return proof.components.flatMap(({ component, parts }) =>
    parts.flatMap((p): Diagnostic[] => {
      if (p.verdict === 'proved') return [];
      const differs = p.verdict === 'differs';
      return [{ code: differs ? 'proof-differs' : 'proof-open', severity: differs ? 'warning' : 'info', message: `${component}: ${differs ? 'not so' : 'not decided'}: ${p.what}.${p.reason ? ` ${p.reason}` : ''}`, ...(p.original ? { file: p.original.file, line: p.original.line } : {}) }];
    }),
  );
}
