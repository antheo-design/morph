import { parse, parseExpression } from '@babel/parser';
import type * as t from '@babel/types';
import type { FormNode } from '../../src/form/types.js';

const PLUGINS: ['typescript', 'jsx'] = ['typescript', 'jsx'];

/** One expression as a Babel node. */
export const expr = (code: string): t.Expression => parseExpression(code, { plugins: PLUGINS });

/** A few statements, as the program they make. */
export const program = (code: string): t.Program => parse(code, { plugins: PLUGINS, sourceType: 'module', allowReturnOutsideFunction: true, allowUndeclaredExports: true }).program;

export const statement = (code: string): t.Statement => program(code).body[0]!;

const AT = { file: 'x.tsx', line: 1, column: 0, endLine: 1, endColumn: 0 };

/** Nodes of a view, written short. */
export const text = (value: string): FormNode => ({ kind: 'text', value, at: AT });
export const value = (code: string): FormNode => ({ kind: 'value', expr: expr(code), at: AT });
export const element = (tag: string, children: FormNode[] = [], more: Partial<Extract<FormNode, { kind: 'element' }>> = {}): Extract<FormNode, { kind: 'element' }> => ({
  kind: 'element',
  tag,
  attrs: [],
  events: [],
  ref: null,
  motion: null,
  children,
  at: AT,
  ...more,
});
export const each = (list: string, item: string | null, index: string | null, children: FormNode[], key: string | null = null): Extract<FormNode, { kind: 'each' }> => ({
  kind: 'each',
  list: expr(list),
  item: item === null ? null : ((expr(`(${item}) => 0`) as t.ArrowFunctionExpression).params[0] as t.LVal),
  index,
  key: key === null ? null : expr(key),
  locals: [],
  children,
  at: AT,
});
export const at = AT;
