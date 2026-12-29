import { parseSfc } from '../../utils/vue-sfc.js';

/**
 * Whether the formatter put white space between a word and the tag beside it, or took it away. It does so beside a tag
 * whose CSS default is a block (`<li>a</li>end`), where a browser shows no difference as long as nothing gives the
 * element another display. React's page has no such space, and a class may well make it a flex row or an inline part.
 */
export function movedSpaces(written: string, formatted: string): boolean {
  const [a, b] = [wordsBeside(written), wordsBeside(formatted)];
  return a !== null && b !== null && a !== b;
}

type Part = { type: number; tag?: string; content?: unknown; children?: unknown; props?: readonly { type: number; name: string }[] };
const TEXT = 2;
const INTERPOLATION = 5;
const DIRECTIVE = 7;
const isSpace = (content: unknown): boolean => typeof content === 'string' && !content.trim();
const isElse = (part: Part | undefined): boolean => !!part?.props?.some((p) => p.type === DIRECTIVE && /^else/.test(p.name));

/** Every word that has something beside it, with whether a space is between the two; null when the file is not read. */
function wordsBeside(source: string): string | null {
  const root = parseSfc(source, {}).descriptor.template?.ast;
  if (!root) return null;
  const out: string[] = [];
  const visit = (all: readonly Part[]): void => {
    // (Vue takes no notice of what is between a `v-if` and its `v-else`)
    const parts = all.filter((part, i) => !(part.type === TEXT && isSpace(part.content) && isElse(all[i + 1])));
    parts.forEach((part, i) => {
      if (part.type === TEXT && typeof part.content === 'string') {
        const [before, after] = [parts[i - 1], parts[i + 1]];
        out.push(`${before ? /^\s/.test(part.content) : ''}${part.content.trim().replace(/\s+/g, ' ')}${after ? /\s$/.test(part.content) : ''}`);
      } else if (part.type === INTERPOLATION) out.push('{}');
      else out.push(`<${part.tag ?? ''}>`);
      if (Array.isArray(part.children)) visit(part.children as Part[]);
    });
    out.push('/');
  };
  visit(root.children as Part[]);
  return out.join('\n');
}
