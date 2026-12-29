import type * as t from '@babel/types';
import { generate } from '../analyzer/parse.js';

export interface Change {
  start: number;
  end: number;
  text: string;
}

/** Text with changes made to it that keep every line where it was. */
export function changed(code: string, changes: readonly Change[]): string {
  let out = code;
  for (const { start, end, text } of [...changes].sort((a, b) => b.start - a.start || b.end - a.end)) {
    const lines = (part: string): number => part.split('\n').length - 1;
    out = out.slice(0, start) + text + '\n'.repeat(Math.max(0, lines(code.slice(start, end)) - lines(text))) + out.slice(end);
  }
  return out;
}

/** The text of a part of the source on one line, without its comments. */
export const inOneLine = (node: t.Node): string => generate(node, { compact: false, comments: false, jsescOption: { minimal: true } }).code.replace(/\s*\n\s*/g, ' ');
