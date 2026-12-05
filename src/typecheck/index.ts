import { join } from 'node:path';
import type { EmittedFile } from '../types.js';
import { MORPH_ROOT } from './host.js';
import { typecheckSvelte } from './svelte.js';
import { typecheckVue } from './vue.js';

/** One TypeScript error: the emitted file's path (as given), its 1-based line when it has one, and `TS<code>: text`. */
export interface TypeProblem {
  path: string;
  line: number | null;
  message: string;
}

/**
 * Type-checks one compile's emitted Vue 3 or Svelte 5 files together, strict, offline: what vue-tsc or svelte-check
 * would report. Components (.vue, .svelte), modules (.ts, .svelte.ts) and stylesheets go in as one project in a
 * virtual folder inside the package, so `vue`, `svelte`, `motion-v`, `motion`, `@lucide/vue` and `@lucide/svelte`
 * resolve from its node_modules. With `projectRoot` (the compiled project, whose root the emitted paths are relative
 * to), every other package resolves from that project's node_modules first, as its own code does.
 * Returns every error, mapped back to the emitted file and line.
 */
export async function typecheckWeb(files: EmittedFile[], target: 'vue' | 'svelte', projectRoot: string | null = null): Promise<TypeProblem[]> {
  const root = join(MORPH_ROOT, '.typecheck-virtual', Math.random().toString(36).slice(2));
  const code = files.filter((f) => f.kind !== 'report');
  return target === 'vue' ? typecheckVue(code, root, projectRoot) : typecheckSvelte(code, root, projectRoot);
}
