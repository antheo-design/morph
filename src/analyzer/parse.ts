import { parse as babelParse } from '@babel/parser';
import babelTraverse from '@babel/traverse';
import babelGenerate from '@babel/generator';
import * as t from '@babel/types';
import { assertSourceSize } from '../utils/fs-safe.js';
import { errorMessage, ParseError } from '../utils/errors.js';

// Babel ships CommonJS: under Node ESM the default import is the module object, whose `default` is the function.
export const traverse = babelTraverse.default;
export const generate = babelGenerate.default;

/** Parses TypeScript, and JSX in every file but one of plain TypeScript, into a Babel AST; refuses inputs over 512 KB. */
export function parseSource(code: string, file: string): t.File {
  assertSourceSize(code, file);
  // (Create React App and many others write components in .js files)
  const jsx = /\.(?:tsx|[mc]?jsx?)$/.test(file);
  try {
    return babelParse(code, {
      sourceType: 'module',
      sourceFilename: file,
      plugins: jsx ? ['typescript', 'jsx'] : ['typescript'],
      errorRecovery: false,
    });
  } catch (error) {
    throw unreadable(error, file);
  }
}

/** What Babel says of code it cannot read, with the place as an editor shows it. */
function unreadable(error: unknown, file: string): ParseError {
  const said = errorMessage(error).replace(/ \(\d+:\d+\)$/, '');
  const loc = error instanceof Error && 'loc' in error ? (error.loc as { line: number; column: number } | undefined) : undefined;
  return new ParseError(said, file, loc ? { line: loc.line, column: loc.column + 1 } : null);
}

/** Generates code for one node (no formatting beyond Babel's own). */
export function print(node: t.Node): string {
  forgetAttributeText(node);
  return generate(node, { jsescOption: { minimal: true }, retainLines: false }).code;
}

/**
 * A text that was an attribute's (`title="a &amp; b"`, or one over several lines) and stands in code now: Babel would
 * print it as it was written there, which means something else in code or does not parse.
 */
export function forgetAttributeText(node: t.Node): void {
  const inAttributes = new Set<t.Node>();
  t.traverseFast(node, (n) => {
    if (t.isJSXAttribute(n) && n.value) inAttributes.add(n.value);
    if (!t.isStringLiteral(n) || inAttributes.has(n)) return;
    const raw = n.extra?.raw;
    if (typeof raw === 'string' && !raw.includes('\\') && (raw.includes('\n') || raw.slice(1, -1) !== n.value)) n.extra = undefined;
  });
}
