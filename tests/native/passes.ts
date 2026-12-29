import { resolve } from 'node:path';
import { makeProject } from '../../src/analyzer/deps.js';
import { TypeOracle } from '../../src/ir/oracle.js';
import { buildGraph, lowerGraph } from '../../src/pipeline.js';
import { emitNative, type EmitNativeResult } from '../../src/targets/native/emit.js';
import type { NativePass } from '../../src/targets/native/plan.js';
import type { Diagnostic } from '../../src/types.js';
import { tempProject } from '../helpers.js';

export interface Passed extends EmitNativeResult {
  diagnostics: Diagnostic[];
  /** the contents of an output file, empty when there is none */
  text: (path: string) => string;
}

/** Converts files with some of the native passes, to look at the work of those alone. The first file is the entry. */
export async function throughPasses(files: Record<string, string>, passes: readonly NativePass[]): Promise<Passed> {
  const dir = tempProject(files);
  try {
    const entry = resolve(dir.file(Object.keys(files)[0] ?? ''));
    const project = makeProject(entry, {});
    const { nodes } = buildGraph(entry, project);
    const diagnostics: Diagnostic[] = [];
    const modules = lowerGraph(nodes, project, 'react-native');
    const result = await emitNative({ nodes, modules, project, oracle: new TypeOracle(project, nodes.map((n) => n.file)), diagnostics, passes });
    return { ...result, diagnostics, text: (path) => result.files.find((f) => f.path === path)?.contents ?? '' };
  } finally {
    dir.remove();
  }
}
