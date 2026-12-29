import type { AST } from 'svelte/compiler';
import type { At } from '../../form/types.js';

/** A node of a Svelte template, as Svelte's own parser gives it (`modern: true`). Its code is ESTree and only its place is used. */
export interface SvelteNode {
  type: string;
  start: number;
  end: number;
}

export type Fragment = AST.Fragment;
export type Part = AST.Fragment['nodes'][number];
export type Tag = AST.ElementLike;
export type Given = Tag['attributes'][number];
export type Attribute = AST.Attribute;
/** A piece of code of the template: Babel reads it again from the text at this place. */
export interface Code {
  start: number;
  end: number;
}

/** A place in Svelte's tree is a number; the form counts lines from 1 and columns from 0. */
export class Lines {
  private readonly starts: number[] = [0];

  constructor(private readonly code: string) {
    for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) this.starts.push(i + 1);
  }

  /** Columns count from 0. */
  place(offset: number): { line: number; column: number } {
    let [low, high] = [0, this.starts.length - 1];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.starts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - this.starts[low]! };
  }

  at(node: Code, file: string): At {
    const [start, end] = [this.place(node.start), this.place(node.end)];
    return { file, line: start.line, column: start.column, endLine: end.line, endColumn: end.column };
  }

  whole(file: string): At {
    return this.at({ start: 0, end: this.code.length }, file);
  }
}

/** The fragments and tags inside a node of the template, in the order they are written. */
export function innerParts(node: Part | Tag): Fragment[] {
  switch (node.type) {
    case 'IfBlock':
      return [node.consequent, ...(node.alternate ? [node.alternate] : [])];
    case 'EachBlock':
      return [node.body, ...(node.fallback ? [node.fallback] : [])];
    case 'AwaitBlock':
      return [node.pending, node.then, node.catch].filter((x): x is Fragment => !!x);
    case 'KeyBlock':
      return [node.fragment];
    case 'SnippetBlock':
      return [node.body];
    default:
      return 'fragment' in node && node.fragment ? [node.fragment] : [];
  }
}

export function isTag(node: { type: string }): node is Tag {
  return 'attributes' in node && 'name' in node;
}
