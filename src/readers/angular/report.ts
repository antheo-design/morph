import * as t from '@babel/types';
import { SourceReport, type TemplateSyntax } from '../../form/live/report.js';
import type { At } from '../../form/types.js';
import { kindOf, spanOf, type Lines, type NgNode } from './nodes.js';

/** Nodes that stand on the page; the form's view has them by their place. */
const PARTS = new Set(['element', 'ng-template', 'ng-content', 'text', 'shown value', '@if', '@for', '@switch']);

function syntaxOf(lines: Lines): TemplateSyntax<NgNode> {
  return {
    framework: 'Angular',
    prefix: 'angular',
    is: (node): node is NgNode => kindOf(node) !== null,
    at: (node, file) => lines.at(spanOf(node), file),
    span: spanOf,
    kind: (node) => `${kindOf(node)}${'name' in node && node.name !== null ? ` ${node.name}` : ''}`,
    isPart: (node) => PARTS.has(kindOf(node)!),
    say: (node) => {
      const kind = kindOf(node)!;
      return kind === 'element' && 'name' in node ? `<${node.name}>` : 'name' in node && kind !== 'ng-content' && node.name !== null ? `${kind} (${node.name})` : kind;
    },
  };
}

/** What was not read of one Angular file and its template, and the account of their syntax (src/form/live/report.ts). */
export class Report extends SourceReport<NgNode> {
  constructor(
    file: string,
    readonly lines: Lines,
  ) {
    super(file, syntaxOf(lines));
  }

  /** Code of a template that has a file of its own stands in that file. */
  override at(node: t.Node | NgNode): At {
    const at = super.at(node);
    const start = 'loc' in node ? node.loc?.start.index : undefined;
    return start === undefined ? at : { ...at, file: this.lines.fileAt(start, at.file) };
  }
}
