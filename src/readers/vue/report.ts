import type { AttributeNode, DirectiveNode, TemplateChildNode } from '@vue/compiler-dom';
import type * as t from '@babel/types';
import { SourceReport, type TemplateSyntax } from '../../form/live/report.js';
import type { At } from '../../form/types.js';

/** A node of a Vue template, as the Vue parser gives it. */
export type VueNode = TemplateChildNode | AttributeNode | DirectiveNode;

const TEMPLATE: TemplateSyntax<VueNode> = {
  framework: 'Vue',
  prefix: 'vue',
  is: isVue,
  at: vueAt,
  span: (node) => ({ start: node.loc.start.offset, end: node.loc.end.offset }),
  kind: (node) => node.type,
  isPart: (node) => node.type !== 6 && node.type !== 7,
  say: markupName,
};

/** What was not read of one Vue file, and the account of its syntax (src/form/live/report.ts). */
export class Report extends SourceReport<VueNode> {
  constructor(file: string) {
    super(file, TEMPLATE);
  }
}

/** Vue's own node types are numbers, Babel's are words. */
export function isVue(node: t.Node | VueNode): node is VueNode {
  return typeof node.type === 'number';
}

export function vueAt(node: { loc: VueNode['loc'] }, file: string): At {
  const { start, end } = node.loc;
  return { file, line: start.line, column: start.column - 1, endLine: end.line, endColumn: end.column - 1 };
}

function markupName(node: VueNode): string {
  switch (node.type) {
    case 1:
      return `<${node.tag}>`;
    case 6:
      return `attribute (${node.name})`;
    case 7:
      return `directive (${node.rawName ?? `v-${node.name}`})`;
    default:
      return 'piece of template';
  }
}
