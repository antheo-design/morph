import * as t from '@babel/types';
import { SourceReport, type TemplateSyntax } from '../../form/live/report.js';
import { isTag, Lines, type SvelteNode } from './nodes.js';

/** Nodes that stand on the page; the form's view has them by their place. */
const PARTS = new Set(['RegularElement', 'Component', 'SvelteComponent', 'SvelteElement', 'SvelteSelf', 'SlotElement', 'IfBlock', 'EachBlock', 'KeyBlock', 'AwaitBlock', 'HtmlTag', 'ExpressionTag', 'Text', 'RenderTag']);

function syntaxOf(lines: Lines): TemplateSyntax<SvelteNode> {
  return {
    framework: 'Svelte',
    prefix: 'svelte',
    is: (node): node is SvelteNode => !(node.type in t.VISITOR_KEYS),
    at: (node, file) => lines.at(node, file),
    span: (node) => ({ start: node.start, end: node.end }),
    kind: (node) => node.type,
    isPart: (node) => PARTS.has(node.type),
    say,
  };
}

/** What was not read of one Svelte file, and the account of its syntax (src/form/live/report.ts). */
export class Report extends SourceReport<SvelteNode> {
  readonly lines: Lines;

  constructor(file: string, code: string) {
    const lines = new Lines(code);
    super(file, syntaxOf(lines));
    this.lines = lines;
  }
}

function say(node: SvelteNode): string {
  const name = 'name' in node && typeof node.name === 'string' ? node.name : null;
  if (isTag(node)) return `<${node.name}>`;
  if (name !== null) return `${node.type.replace(/\B([A-Z])/g, ' $1').toLowerCase()} (${name})`;
  return node.type.replace(/(?:Block|Tag)$/, '').replace(/^/, '{').toLowerCase().replace(/$/, '}');
}
