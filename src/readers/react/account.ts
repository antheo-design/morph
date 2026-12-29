import * as t from '@babel/types';
import { childrenOf, isTypeOnly, unwrap } from '../../form/scope.js';
import type { FormUnit } from '../../form/types.js';

/**
 * The reader's proof to itself that nothing was dropped. Every syntax node of the file is listed first. A node counts as
 * read when it is in the form (found there by its place in the source, so copies count and look-alikes do not), or when the
 * code that turned it into something else said so with `took`. `took` covers that one node, never what is below it: a reader
 * that forgets an attribute leaves the attribute on the list. What is on the list at the end becomes `unread` (file.ts).
 *
 * Types are not listed: they are gone when the code runs.
 */
export class Account {
  private readonly all = new Map<string, t.Node>();
  private readonly read = new Set<string>();
  private readonly program: t.Program;

  constructor(file: t.File) {
    this.program = file.program;
    const list = (node: t.Node): void => {
      if (isTypeOnly(node)) return;
      // `x as T`, `x!`: the value inside is what runs
      const id = unwrap(node) === node ? placeId(node) : null;
      if (id) this.all.set(id, node);
      childrenOf(node).forEach(list);
    };
    childrenOf(file.program).forEach(list);
  }

  /** These nodes became something in the form that is not code: an attribute, a step, a branch. */
  took(...nodes: (t.Node | null | undefined)[]): void {
    for (const node of nodes) {
      const id = node && placeId(node);
      if (id) this.read.add(id);
    }
  }

  /** A whole piece of code that is left out by a rule of the form, and says nothing about what the component does. */
  leftOut(node: t.Node | null | undefined): void {
    if (!node) return;
    this.took(node);
    childrenOf(node).forEach((child) => this.leftOut(child));
  }

  /** Marks everything the form holds. */
  holds(unit: FormUnit): void {
    const visit = (value: unknown): void => {
      if (!value || typeof value !== 'object') return;
      if (value instanceof Map) return;
      if (Array.isArray(value)) return value.forEach(visit);
      if ('type' in value && typeof value.type === 'string' && value.type in t.VISITOR_KEYS) this.took(value as t.Node);
      for (const [key, inner] of Object.entries(value)) if (key !== 'loc' && !key.endsWith('Comments')) visit(inner);
    };
    visit([unit.module, unit.types, unit.contexts, unit.components, unit.hooks]);
  }

  /** The nodes nobody read, outermost first and without what is inside them. `covered` says which places are already unread. */
  missing(covered: (node: t.Node) => boolean): t.Node[] {
    const out: t.Node[] = [];
    const visit = (node: t.Node): void => {
      if (isTypeOnly(node) || covered(node)) return;
      const id = placeId(node);
      if (id && this.all.has(id) && !this.read.has(id)) out.push(node);
      else childrenOf(node).forEach(visit);
    };
    childrenOf(this.program).forEach(visit);
    return out;
  }

  get size(): number {
    return this.all.size;
  }
}

/** The same for a node and every copy of it. A node made while reading has none. */
function placeId(node: t.Node): string | null {
  return node.loc ? `${node.type}:${node.loc.start.index}:${node.loc.end.index}` : null;
}
