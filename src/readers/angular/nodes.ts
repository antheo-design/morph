import {
  TmplAstBoundAttribute,
  TmplAstBoundEvent,
  TmplAstBoundText,
  TmplAstContent,
  TmplAstElement,
  TmplAstForLoopBlock,
  TmplAstForLoopBlockEmpty,
  TmplAstIfBlock,
  TmplAstIfBlockBranch,
  TmplAstLetDeclaration,
  TmplAstReference,
  TmplAstSwitchBlock,
  TmplAstSwitchBlockCase,
  TmplAstSwitchBlockCaseGroup,
  TmplAstTemplate,
  TmplAstText,
  TmplAstTextAttribute,
  TmplAstVariable,
  type AST,
} from '@angular/compiler';
import type { At } from '../../form/types.js';

/** A node of a template, as Angular's own parser gives it. */
export type NgNode = InstanceType<(typeof KINDS)[number][1]>;

/** The kinds this reader knows, by the word a person has for each. Anything else of a template is reported whole. */
const KINDS = [
  ['element', TmplAstElement],
  ['ng-template', TmplAstTemplate],
  ['ng-content', TmplAstContent],
  ['text', TmplAstText],
  ['shown value', TmplAstBoundText],
  ['attribute', TmplAstTextAttribute],
  ['binding', TmplAstBoundAttribute],
  ['listener', TmplAstBoundEvent],
  ['template reference', TmplAstReference],
  ['template variable', TmplAstVariable],
  ['@let', TmplAstLetDeclaration],
  ['@if', TmplAstIfBlock],
  ['branch of @if', TmplAstIfBlockBranch],
  ['@for', TmplAstForLoopBlock],
  ['@empty', TmplAstForLoopBlockEmpty],
  ['@switch', TmplAstSwitchBlock],
  ['group of @case', TmplAstSwitchBlockCaseGroup],
  ['@case', TmplAstSwitchBlockCase],
] as const;

export function kindOf(node: object): (typeof KINDS)[number][0] | null {
  return KINDS.find(([, made]) => node instanceof made)?.[0] ?? null;
}

/** What stands on a tag: `class="a"`, `[disabled]="busy()"`, `(click)="save()"`. */
export type Given = TmplAstTextAttribute | TmplAstBoundAttribute | TmplAstBoundEvent;

/** How a binding is written, as the compiler counts it: `[x]`, `[attr.x]`, `[class.x]`, `[style.x]`, `[(x)]`. */
export const BINDING = { property: 0, attribute: 1, class: 2, style: 3, twoWay: 5 } as const;
export const EVENT = { regular: 0, twoWay: 2 } as const;

/** Which piece of the source a template expression is, without the wrapper that holds its text. */
export function innerOf(value: AST): AST {
  return 'ast' in value ? (value.ast as AST) : value;
}

/** What is inside a node of the template: its parts, in the order they are written. */
export function partsOf(node: NgNode): object[] {
  const inside = (...lists: (object | null | undefined | readonly object[])[]): object[] => lists.flatMap((x) => (Array.isArray(x) ? (x as object[]) : x ? [x as object] : []));
  if (node instanceof TmplAstElement) return inside(node.attributes, node.inputs, node.outputs, node.directives, node.references, node.children);
  if (node instanceof TmplAstTemplate) return inside(node.attributes, node.inputs, node.outputs, node.directives, node.templateAttrs, node.references, node.variables, node.children);
  if (node instanceof TmplAstContent) return inside(node.attributes, node.children);
  if (node instanceof TmplAstIfBlock) return inside(node.branches);
  if (node instanceof TmplAstIfBlockBranch) return inside(node.expressionAlias, node.children);
  if (node instanceof TmplAstForLoopBlock) return inside(node.item, ownVariables(node), node.children, node.empty);
  if (node instanceof TmplAstForLoopBlockEmpty) return inside(node.children);
  if (node instanceof TmplAstSwitchBlock) return inside(node.groups, node.unknownBlocks, node.exhaustiveCheck);
  if (node instanceof TmplAstSwitchBlockCaseGroup) return inside(node.cases, node.children);
  return [];
}

/** `let i = $index`: the names a list is asked for. `$index` itself is always there and written nowhere. */
export function ownVariables(node: TmplAstForLoopBlock): TmplAstVariable[] {
  return node.contextVariables.filter((v) => v.name !== v.value);
}

/** The expressions that stand in a node itself. */
export function codeOf(node: NgNode): AST[] {
  if (node instanceof TmplAstBoundText || node instanceof TmplAstBoundAttribute || node instanceof TmplAstLetDeclaration) return [node.value];
  if (node instanceof TmplAstBoundEvent) return [node.handler];
  if (node instanceof TmplAstForLoopBlock) return [node.expression, ...(node.trackBy ? [node.trackBy] : [])];
  if (node instanceof TmplAstIfBlockBranch || node instanceof TmplAstSwitchBlockCase) return node.expression ? [node.expression] : [];
  if (node instanceof TmplAstSwitchBlock) return [node.expression];
  return [];
}

export function spanOf(node: NgNode): { start: number; end: number } {
  return { start: node.sourceSpan.start.offset, end: node.sourceSpan.end.offset };
}

/** Finds lines and columns in one text, which has the templates that stand in files of their own behind the script. */
export class Lines {
  private readonly starts: number[] = [0];

  constructor(
    readonly code: string,
    /** where each further file starts in the text, and its name; in the order they stand there */
    readonly others: readonly { from: number; file: string }[] = [],
  ) {
    for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) this.starts.push(i + 1);
  }

  private otherAt(offset: number): { from: number; file: string } | undefined {
    return this.others.findLast((o) => offset >= o.from);
  }

  point(offset: number): { line: number; column: number; index: number } {
    const row = this.row(offset);
    const other = this.otherAt(offset);
    return { line: row + 1 - (other ? this.row(other.from) : 0), column: offset - this.starts[row]!, index: offset };
  }

  private row(offset: number): number {
    let [low, high] = [0, this.starts.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.starts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  fileAt(offset: number, file: string): string {
    return this.otherAt(offset)?.file ?? file;
  }

  at({ start, end }: { start: number; end: number }, file: string): At {
    const [from, to] = [this.point(start), this.point(end)];
    return { file: this.fileAt(start, file), line: from.line, column: from.column, endLine: to.line, endColumn: to.column };
  }

  whole(file: string): At {
    return this.at({ start: 0, end: this.others[0] ? this.others[0].from - 1 : this.code.length }, file);
  }
}
