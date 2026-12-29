import * as t from '@babel/types';
import { atOf } from '../at.js';
import { childrenOf, isTypeOnly } from '../scope.js';
import type { At, FormUnit, Unread } from '../types.js';

/** What the account has to know of the nodes a framework's own parser gives for its templates. */
export interface TemplateSyntax<M extends object> {
  /** the framework by name, for messages, and the start of every code of its reader */
  framework: string;
  prefix: string;
  is(node: t.Node | M): node is M;
  at(node: M, file: string): At;
  span(node: M): { start: number; end: number };
  /** its kind, so that two nodes at one place are told apart */
  kind(node: M): string | number;
  /** whether it is a part of the page, which the form's view has by its place (an element, a text, a value) */
  isPart(node: M): boolean;
  /** what a person calls it */
  say(node: M): string;
}

/** The part of the account that code needs, whatever the template around it is made of. */
export interface CodeReport {
  readonly framework: string;
  code(name: string): string;
  at(node: t.Node): At;
  lose(code: string, message: string, where: At | t.Node): void;
  loseAll(code: string, message: string, node: t.Node): void;
  trust(code: string, message: string, where: At | t.Node): void;
  took(...nodes: (t.Node | null | undefined)[]): void;
  leftOut(node: t.Node | null | undefined): void;
  list(node: t.Node): void;
  isLost(node: t.Node): boolean;
}

/**
 * What a reader could not read, what it took on trust, and the account that keeps it honest. Every syntax node of the
 * file, in its scripts and in its template, is listed before reading starts. A node counts as read when it is in the
 * finished form (found by its place in the file, so a copy counts and a look-alike does not) or when the code that turned
 * it into something else said so with `took`. `took` covers that one node, never what is below it. An element, a text and a
 * value shown are found in the form's view the same way, so markup that was read and then forgotten is noticed too. Whatever
 * is left on the list at the end was dropped by mistake or never known, and is reported as unread.
 *
 * Types are not listed: they are gone when the code runs.
 */
export class SourceReport<M extends object> implements CodeReport {
  readonly unread: Unread[] = [];
  readonly trusted: Unread[] = [];
  private readonly all = new Map<string, t.Node | M>();
  private readonly read = new Set<string>();
  /** names that stand for a whole framework (`import * as Vue`): `Vue.ref` is one name, read or not as a whole */
  readonly spaces = new Set<string>();

  constructor(
    readonly file: string,
    private readonly template: TemplateSyntax<M>,
  ) {}

  /** The framework this file is written for, for messages. */
  get framework(): string {
    return this.template.framework;
  }

  /** A code of the parts every reader of live code shares: `shared-change` is `vue-shared-change` for Vue. */
  code(name: string): string {
    return `${this.template.prefix}-${name}`;
  }

  at(node: t.Node | M): At {
    return this.template.is(node) ? this.template.at(node, this.file) : atOf(node, this.file);
  }

  lose(code: string, message: string, where: At | t.Node | M): void {
    const at = 'file' in where ? where : this.at(where);
    if (!holds(this.unread, code, at)) this.unread.push({ code, message, at });
  }

  /** Something true of ordinary code that nothing in the files shows. */
  trust(code: string, message: string, where: At | t.Node | M): void {
    const at = 'file' in where ? where : this.at(where);
    if (!holds(this.trusted, code, at)) this.trusted.push({ code, message, at });
  }

  /** Puts code on the list, with everything inside it. */
  list(node: t.Node): void {
    if (isTypeOnly(node)) return;
    const id = this.placeId(node);
    if (id) this.all.set(id, node);
    childrenOf(node).forEach((child) => this.list(child));
  }

  /** Puts one node of the template on the list. */
  listMarkup(node: M): void {
    this.all.set(this.placeId(node)!, node);
  }

  /** These nodes became something in the form that is not code: a step, an attribute, a branch. */
  took(...nodes: (t.Node | M | null | undefined)[]): void {
    for (const node of nodes) {
      const id = node && this.placeId(node);
      if (id) this.read.add(id);
    }
  }

  /** A whole piece of code that says nothing about what the component does, or that is reported in one message. */
  leftOut(node: t.Node | null | undefined): void {
    if (!node) return;
    this.took(node);
    childrenOf(node).forEach((child) => this.leftOut(child));
  }

  /** How much syntax the file held. */
  get size(): number {
    return this.all.size;
  }

  /** Whether this piece was reported as a whole already. */
  isLost(node: t.Node | M): boolean {
    const { start, end } = this.span(node);
    return end > 0 && this.lost.some((l) => l.start <= start && end <= l.end);
  }

  /** Marks what the form holds, and reports everything that is left. */
  close(unit: FormUnit): void {
    const seen = new Set<object>();
    const shown = new Set<string>();
    const visit = (value: unknown): void => {
      if (!value || typeof value !== 'object' || value instanceof Map || seen.has(value)) return;
      seen.add(value);
      if (Array.isArray(value)) return value.forEach(visit);
      if ('type' in value && typeof value.type === 'string' && value.type in t.VISITOR_KEYS) this.took(value as t.Node);
      else if ('kind' in value && 'at' in value) shown.add(atKey(value.at as At));
      for (const [key, inner] of Object.entries(value)) if (key !== 'loc' && !key.endsWith('Comments')) visit(inner);
    };
    visit([unit.module, unit.types, unit.contexts, unit.components, unit.hooks]);

    for (const [id, node] of this.all) {
      if (!this.template.is(node) && t.isMemberExpression(node) && this.read.has(id) && t.isIdentifier(node.object) && this.spaces.has(node.object.name)) this.took(node.object, node.property);
    }
    const inView = (node: t.Node | M): boolean => this.template.is(node) && this.template.isPart(node) && shown.has(atKey(this.at(node)));
    const missing = [...this.all].filter(([id, node]) => !this.read.has(id) && !inView(node) && !this.isLost(node)).map(([, node]) => node);
    // the outermost only: what is inside a node that was not read is part of the same gap
    missing.sort((a, b) => this.span(a).start - this.span(b).start || this.span(b).end - this.span(a).end);
    let end = -1;
    for (const node of missing) {
      if (this.span(node).end <= end) continue;
      end = this.span(node).end;
      this.lose(this.code('not-read'), `The ${this.framework} reader has no reading for this ${this.template.is(node) ? this.template.say(node) : codeName(node)}.`, node);
    }
    this.unread.sort((a, b) => a.at.line - b.at.line || a.at.column - b.at.column);
  }

  private readonly lost: { start: number; end: number }[] = [];

  /** Reports a piece of syntax and everything inside it in one message, so the account does not repeat it. */
  loseAll(code: string, message: string, node: t.Node | M): void {
    this.lose(code, message, node);
    this.lost.push(this.span(node));
  }

  private span(node: t.Node | M): { start: number; end: number } {
    return this.template.is(node) ? this.template.span(node) : { start: node.loc?.start.index ?? 0, end: node.loc?.end.index ?? 0 };
  }

  /** The same for a node and every copy of it. A node made while reading has none. */
  private placeId(node: t.Node | M): string | null {
    if (this.template.is(node)) return `${this.template.prefix} ${this.template.kind(node)} ${this.template.span(node).start} ${this.template.span(node).end}`;
    return node.loc ? `${node.type} ${node.loc.start.index} ${node.loc.end.index}` : null;
  }
}

function holds(list: Unread[], code: string, at: At): boolean {
  return list.some((u) => u.code === code && u.at.line === at.line && u.at.column === at.column);
}

function atKey(at: At): string {
  return `${at.line}:${at.column} ${at.endLine}:${at.endColumn}`;
}

/** `CallExpression` as a reader of the message knows it: `call expression`. */
function codeName(node: t.Node): string {
  return node.type.replace(/^TS/, '').replace(/\B([A-Z])/g, ' $1').toLowerCase();
}
