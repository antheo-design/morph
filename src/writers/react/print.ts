import generateModule from '@babel/generator';
import * as t from '@babel/types';
import prettier from 'prettier';

const generate = generateModule.default;
const WIDTH = 120;

/** Stand for line breaks until the code is text: Babel's generator prints none where the source had them. */
const GAP = 'gap';
const BREAK = 'break';

/** One node as TypeScript. How it is laid out is prettier's matter, which breaks an object that comes broken, so nothing is. */
export function printed(node: t.Node): string {
  t.traverseFast(node, (n) => {
    if (t.isBlockStatement(n) || t.isTSInterfaceBody(n) || t.isClassBody(n)) keepLines(n.body);
    if (t.isTSTypeLiteral(n)) keepLines(n.members);
    if (t.isObjectExpression(n)) keepLines(n.properties);
    if (t.isSwitchStatement(n)) keepLines(n.cases);
    if (n.leadingComments) n.leadingComments = onLinesOfTheirOwn(n.leadingComments, n);
  });
  return generate(node, { concise: true, jsescOption: { minimal: true, quotes: 'single' } })
    .code.replaceAll(`/*${GAP}*/`, '\n\n')
    .replaceAll(`/*${BREAK}*/`, '\n');
}

/** An empty line somebody left between two statements groups them, so it stays, and a comment above one stays above it. */
function keepLines(nodes: readonly t.Node[]): void {
  nodes.forEach((n, i) => {
    const comments = n.leadingComments ?? [];
    const start = comments[0]?.loc?.start.line ?? n.loc?.start.line;
    const end = nodes[i - 1]?.loc?.end.line;
    if (start === undefined || end === undefined || start === end || comments.some((c) => c.value === GAP)) return;
    if (start - end > 1) n.leadingComments = [mark(GAP), ...comments];
    else if (comments.length) n.leadingComments = [mark(BREAK), ...comments];
  });
}

/** Comments with a line break after each one that had one. */
function onLinesOfTheirOwn(comments: readonly t.Comment[], node: t.Node): t.Comment[] {
  return comments.flatMap((c, i) => {
    if (comments[i + 1]?.value === BREAK) return [c];
    const next = comments[i + 1]?.loc ?? node.loc;
    return c.type === 'CommentBlock' && c.loc && next && next.start.line > c.loc.end.line ? [c, mark(BREAK)] : [c];
  });
}

const mark = (value: string): t.CommentBlock => ({ type: 'CommentBlock', value });

/** The same settings as the compiler's other output (pipeline.ts). */
export function formatted(code: string): Promise<string> {
  return prettier.format(code, { parser: 'babel-ts', singleQuote: true, printWidth: WIDTH, trailingComma: 'all' });
}

export interface Line {
  text: string;
  /** what sort of statement it is: another sort gets a blank line in between */
  sort: string;
}

/** Statements with a blank line around everything that will be longer than a line, and between different sorts. */
export function spaced(lines: readonly Line[]): string {
  const long = (l: Line): boolean => l.text.length > WIDTH - 4 || l.text.includes('\n');
  return lines.map((l, i) => `${i === 0 ? '' : lines[i - 1]!.sort !== l.sort || long(lines[i - 1]!) || long(l) ? '\n\n' : '\n'}${l.text}`).join('');
}
