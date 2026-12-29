import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { ProofReport } from '../form/proof-types.js';
import type { At, FormReader } from '../form/types.js';
import { compileFile } from '../pipeline.js';
import type { CompileOptions, Status } from '../types.js';
import { MorphError } from '../utils/errors.js';
import { type Files, filesIn, filesOf, reactFiles, readAll } from './files.js';
import { prove } from './prove.js';

/**
 * The frameworks whose files a reader can put in the neutral form, each loaded only when it is asked for. `together`: the
 * components of a React file stay in one file, which has its name, where the others give each one a file.
 */
const READERS = {
  vue: { name: 'Vue', ending: '.vue', load: async (): Promise<FormReader> => (await import('../readers/vue/index.js')).readVue, together: false },
  svelte: { name: 'Svelte', ending: '.svelte', load: async (): Promise<FormReader> => (await import('../readers/svelte/index.js')).readSvelte, together: false },
  angular: { name: 'Angular', ending: '.ts', load: async (): Promise<FormReader> => (await import('../readers/angular/index.js')).readAngular, together: true },
};

export type ProofTarget = keyof typeof READERS;
export const PROOF_TARGETS = Object.keys(READERS) as ProofTarget[];
export const targetName = (target: ProofTarget): string => READERS[target].name;

export interface ProveFileOptions {
  /**
   * a folder with the converted files, as `convert --out` writes it: the files of the target are looked for in the folder
   * of its name (`<output>/vue`), and in the folder itself when it has none. Without it the file is converted now and
   * nothing is written.
   */
  output?: string;
  /** how to convert, and where the project of the React file begins */
  compile?: Omit<CompileOptions, 'targets' | 'validate' | 'typecheck' | 'bridge'>;
}

export interface FileProof {
  /** the React file, from the root of its project */
  file: string;
  target: ProofTarget;
  /** `proved` only when there is a report and every one of them is proved */
  verdict: ProofReport['verdict'];
  /** why there is nothing to prove; null when there is */
  problem: string | null;
  /** the components and hooks of the file, in the order it has them */
  reports: ProofReport[];
  /** those of the project's files it uses. What they do counts for the verdict through the rows `uses/…` of the reports above */
  used: ProofReport[];
  /** what the compiler said of its conversion; null for a folder */
  conversion: Status | null;
  /** how long each part took, in milliseconds */
  ms: { convert: number; read: number; prove: number };
}

const worst = (reports: readonly ProofReport[]): ProofReport['verdict'] => (reports.some((r) => r.verdict === 'differs') ? 'differs' : reports.length && reports.every((r) => r.verdict === 'proved') ? 'proved' : 'open');
const before = (a: At, b: At): number => a.line - b.line || a.column - b.column;

/**
 * Proves the converted files of one React file against it. The file is converted in memory, or its converted files are
 * taken from a folder, whoever wrote them. What keeps it from being looked at at all (no component in it, a conversion
 * that was refused, no such file in the folder) is an answer too, and never `proved`.
 *
 * Throws a `MorphError` for a file or folder that is not there and for a target no reader knows.
 */
export async function proveFile(file: string, target: ProofTarget, options: ProveFileOptions = {}): Promise<FileProof> {
  if (!Object.hasOwn(READERS, target)) throw new MorphError('proof-target', `There is no proof for the target ${String(target)}. It is there for ${new Intl.ListFormat('en').format(PROOF_TARGETS)}.`);
  const { name, ending, load, together } = READERS[target];
  const clock = stopwatch();

  const source = reactFiles(file, options.compile, target);
  const { readReact } = await import('../readers/react/index.js');
  const read = await load();
  clock('read');
  const react = readAll(readReact, source.files).map(source.resolveAliases);
  const own = react.find((u) => u.file === source.entry);
  const places = new Map([...(own?.components ?? []), ...(own?.hooks ?? [])].map((o) => [o.name, o.at]));
  clock('read');

  const answer = (reports: ProofReport[], problem: string | null, conversion: Status | null = null): FileProof => {
    const mine = reports.filter((r) => places.has(r.component)).sort((a, b) => before(places.get(a.component)!, places.get(b.component)!));
    return { file: source.entry, target, verdict: problem ? 'open' : worst(mine), problem, reports: mine, used: reports.filter((r) => !places.has(r.component)), conversion, ms: clock.ms };
  };
  if (!places.size) return answer([], `${source.entry} declares no component and no hook${own?.unread.length ? ` that could be read: ${own.unread[0]!.message}` : '.'}`);

  let files: Files;
  let conversion: Status | null = null;
  if (options.output === undefined) {
    const made = (await compileFile(file, { ...options.compile, targets: [target], validate: false })).targets[0]!;
    conversion = made.status;
    files = new Map(made.files.filter((f) => f.kind !== 'report').map((f) => [f.path, f.contents]));
    clock('convert');
    if (conversion === 'unsupported') {
      const why = made.diagnostics.find((d) => d.severity === 'error');
      return answer([], `Morph does not convert this file to ${name}${why ? `: ${why.message}` : '.'}`, conversion);
    }
  } else {
    const folder = existsSync(join(options.output, target)) ? join(options.output, target) : options.output;
    const names = [...places.keys(), ...(together ? [basename(source.entry).replace(/\.\w+$/, '')] : [])];
    files = filesOf(names, filesIn(folder), ending);
    if (!files.size) return answer([], `${folder} has no ${name} file for ${names.join(' or ')}.`);
    // a file with several components in it is one of them only when it declares one: `lib/tabs.ts` may hold a function
    const declares = (code: string): boolean => [...places.keys()].some((n) => new RegExp(`\\b(?:class|function|const) ${n.replaceAll('$', '\\$')}\\b`).test(code));
    const holds = [...files].filter(([f, code]) => f.endsWith(ending) && (together ? declares(code) : places.has(basename(f, ending)))).map(([f]) => basename(f));
    const twice = holds.find((f, i) => holds.indexOf(f) !== i);
    if (twice) return answer([], `${folder} has more than one ${twice}. Give the folder of one conversion.`);
  }

  const output = readAll(read, files, ending);
  clock('read');
  const reports = prove(react, output);
  clock('prove');
  return answer(reports, null, conversion);
}

/** Adds the time since the last call to one of the parts. */
function stopwatch(): ((part: keyof FileProof['ms']) => void) & { ms: FileProof['ms'] } {
  let last = performance.now();
  const ms = { convert: 0, read: 0, prove: 0 };
  return Object.assign(
    (part: keyof FileProof['ms']): void => {
      const now = performance.now();
      ms[part] += now - last;
      last = now;
    },
    { ms },
  );
}
