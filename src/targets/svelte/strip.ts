import { transformSync } from 'esbuild';

/** TypeScript to JavaScript for a `.svelte.ts` rune module (svelte/compiler's compileModule takes JavaScript). */
export function transformTsForSvelte(code: string, file: string): string {
  return transformSync(code, { loader: 'ts', sourcefile: file, format: 'esm', target: 'es2022' }).code;
}
