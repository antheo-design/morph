/**
 * typecheck/index.ts for the browser build. The type-check reads vue, svelte and lucide typings from node_modules, which
 * a browser does not have, so the playground reports compiler checks only; the CLI runs the type-check.
 */
import type { EmittedFile } from '../../types.js';

export interface TypeProblem {
  path: string;
  line: number | null;
  message: string;
}

export async function typecheckWeb(_files: EmittedFile[], _target: 'vue' | 'svelte'): Promise<TypeProblem[]> {
  return [];
}
