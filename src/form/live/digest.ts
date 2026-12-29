import { createHash } from 'node:crypto';
import { parse, type ParserOptions } from '@babel/parser';
import type * as t from '@babel/types';

/**
 * A short name for a piece of TypeScript that is the same exactly when its words are: comments, spaces, the kind of
 * quotes, semicolons and commas at the end of a list do not count, since a formatter changes those. Empty for code that
 * does not parse.
 */
export function digest(code: string): string {
  const words = wordsOf(code);
  return words ? createHash('sha256').update(JSON.stringify(words)).digest('hex').slice(0, 24) : '';
}

const OPTIONS: ParserOptions = { sourceType: 'module', plugins: ['typescript', 'decorators-legacy'], tokens: true };

interface Token {
  type?: string | { label: string };
  value?: unknown;
}

function wordsOf(code: string): string[] | null {
  let tokens: Token[];
  try {
    tokens = (parse(code, OPTIONS) as t.File & { tokens?: Token[] | null }).tokens ?? [];
  } catch {
    return null;
  }
  const words = tokens.flatMap((token): string[] => {
    if (typeof token.type !== 'object') return [];
    const { label } = token.type;
    if (label === ';') return [];
    const { value } = token;
    return [value === undefined || value === null || typeof value === 'object' ? `${label} ${value ? JSON.stringify(value) : ''}` : `${label} ${String(value)}`];
  });
  return words.filter((word, i) => !(word.startsWith(', ') && /^[)\]}] /.test(words[i + 1] ?? '')));
}
