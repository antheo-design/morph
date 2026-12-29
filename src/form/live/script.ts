import { parse as babelParse, parseExpression, type ParserOptions } from '@babel/parser';
import * as t from '@babel/types';
import type { At } from '../types.js';
import type { CodeReport } from './report.js';

/** Where a piece of code starts in its file. Columns count from 1. */
export interface Start {
  offset: number;
  line: number;
  column: number;
}

/** A script's statements, listed in the account; empty (and reported) when it does not parse. */
export function parseStatements(code: string, language: string, start: Start, report: CodeReport, at: At): t.Statement[] {
  try {
    const file = babelParse(code, { ...options(language, start), sourceType: 'module' });
    for (const directive of file.program.directives) report.lose(report.code('directive'), `'${directive.value.value}' at the top of a script is not read.`, directive);
    file.program.body.forEach((s) => report.list(s));
    return file.program.body;
  } catch (error) {
    report.lose(report.code('syntax'), `The script does not parse: ${message(error)}.`, at);
    return [];
  }
}

// Vue and Svelte parse the code of a template as a plain script, where `static` is a name like any other (a prop of many libraries)

/** One expression of a template. */
export function parseTemplateExpression(code: string, typescript: boolean, start: Start): t.Expression {
  return parseExpression(code, { ...options(typescript ? 'ts' : 'js', start), sourceType: 'script' });
}

/** A pattern of a template: the names a list or a slot gives. Read as the parameters of a function, which is what they are. */
export function parseTemplatePattern(code: string, typescript: boolean, start: Start): t.Function['params'] {
  const wrapped = parseExpression(`(${code})=>{}`, { ...options(typescript ? 'ts' : 'js', { ...start, offset: Math.max(0, start.offset - 1), column: Math.max(1, start.column - 1) }), sourceType: 'script' });
  return t.isArrowFunctionExpression(wrapped) ? wrapped.params : [];
}

/** The statements of an inline handler (`a(); b()`). */
export function parseTemplateStatements(code: string, typescript: boolean, start: Start): t.Statement[] {
  return babelParse(code, { ...options(typescript ? 'ts' : 'js', start), sourceType: 'script' }).program.body;
}

function options(language: string, start: Start): ParserOptions {
  const typescript = language === 'ts' || language === 'tsx';
  return {
    startLine: start.line,
    startColumn: start.column - 1,
    // Babel takes a start index only together with a start line
    startIndex: start.offset,
    allowAwaitOutsideFunction: true,
    plugins: [...(typescript ? (['typescript'] as const) : []), ...(language.endsWith('x') ? (['jsx'] as const) : [])],
  };
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
}
