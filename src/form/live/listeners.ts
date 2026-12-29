import * as t from '@babel/types';
import { allNames, freshName } from '../rename.js';
import type { FormEvent } from '../types.js';
import { isFunc } from './tree.js';

/** Vue and Svelte call every listener of an event, in the order they are written; a component of the form has one prop for them. */
export function together(events: FormEvent[], taken: Iterable<string>): FormEvent[] {
  const out: FormEvent[] = [];
  const written = [...events].sort((a, b) => a.at.line - b.at.line || a.at.column - b.at.column);
  for (const e of written) {
    const same = written.filter((x) => x.name === e.name && x.capture === e.capture);
    if (same[0] !== e) continue;
    if (same.length === 1 || same.some((x) => x.first.length)) {
      out.push(...same);
      continue;
    }
    const values = freshName('values', new Set([...taken, ...allNames(...same.map((x) => x.handler))]));
    const calls = same.map((x) => t.expressionStatement((isFunc(x.handler) ? t.callExpression : optionalCall)(x.handler, [t.spreadElement(t.identifier(values))])));
    out.push({ ...e, handler: t.arrowFunctionExpression([t.restElement(t.identifier(values))], t.blockStatement(calls)) });
  }
  return out;
}

const optionalCall = (callee: t.Expression, args: t.SpreadElement[]): t.Expression => t.optionalCallExpression(callee, args, true);
