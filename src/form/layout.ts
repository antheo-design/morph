import * as t from '@babel/types';

/** What a person gave their code beyond what it does: comments, and the empty lines that group statements. */

/**
 * Leaves the comments that still stand where they were meant to once code is taken apart and printed again: those above a
 * statement or a member, and the ones that are all a block holds. Babel hangs each one on the node before it and on the one
 * after it, which would print it twice.
 */
export function uncommented<N extends t.Node>(node: N): N {
  t.traverseFast(node, (n) => {
    if (n.trailingComments) n.trailingComments = null;
    if (n.innerComments && !(t.isBlockStatement(n) && n.body.length === 0)) n.innerComments = null;
    if (n.leadingComments && !t.isStatement(n) && !t.isTSPropertySignature(n) && !t.isObjectProperty(n) && !t.isObjectMethod(n)) n.leadingComments = null;
  });
  return node;
}

/** Stands for an empty line while Babel prints, which keeps none: a comment no source has. */
const GAP = '\uE001';

/** Code with its comments, and a mark where an empty line stood between two statements or members. */
export function withLayout<N extends t.Node>(node: N): N {
  t.traverseFast(uncommented(node), (n) => {
    if (t.isBlockStatement(n) || t.isTSInterfaceBody(n) || t.isClassBody(n)) markGaps(n.body);
    else if (t.isTSTypeLiteral(n)) markGaps(n.members);
    else if (t.isObjectExpression(n)) markGaps(n.properties);
    else if (t.isSwitchStatement(n)) markGaps(n.cases);
  });
  return node;
}

function markGaps(nodes: readonly t.Node[]): void {
  nodes.forEach((n, i) => {
    const start = (n.leadingComments?.[0] ?? n).loc?.start.line;
    const end = nodes[i - 1]?.loc?.end.line;
    if (start !== undefined && end !== undefined && start - end > 1) n.leadingComments = [{ type: 'CommentBlock', value: GAP }, ...(n.leadingComments ?? [])];
  });
}

/** The printed text with an empty line for every mark. */
export function layoutText(text: string): string {
  return text.replace(new RegExp(`^([ \\t]*)/\\*${GAP}\\*/(\\n?)`, 'gm'), (_, indent: string, ends: string) => (ends ? '\n' : `\n${indent}`));
}
