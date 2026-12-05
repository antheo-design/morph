import { parse as babelParse } from '@babel/parser';
import babelTraverse from '@babel/traverse';
import babelGenerate from '@babel/generator';
import type * as t from '@babel/types';
import { assertSourceSize } from '../utils/fs-safe.js';
import { MorphError } from '../utils/errors.js';

// Babel ships CommonJS: under Node ESM the default import is the module object, whose `default` is the function.
export const traverse = babelTraverse.default;
export const generate = babelGenerate.default;

/** Parses TypeScript (and JSX for .tsx/.jsx) into a Babel AST; refuses inputs over 512 KB. */
export function parseSource(code: string, file: string): t.File {
  assertSourceSize(code, file);
  const jsx = /\.(tsx|jsx)$/.test(file);
  try {
    return babelParse(code, {
      sourceType: 'module',
      sourceFilename: file,
      plugins: jsx ? ['typescript', 'jsx'] : ['typescript'],
      errorRecovery: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new MorphError('parse-error', `${file}: ${message}`);
  }
}

/** Generates code for one node (no formatting beyond Babel's own). */
export function print(node: t.Node): string {
  return generate(node, { jsescOption: { minimal: true }, retainLines: false }).code;
}
