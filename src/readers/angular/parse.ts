import { parseTemplate, TmplAstForLoopBlock, TmplAstIfBlockBranch, TmplAstLetDeclaration, TmplAstTemplate, type AST } from '@angular/compiler';
import { parse as babelParse } from '@babel/parser';
import * as t from '@babel/types';
import { keyOf } from '../../form/live/tree.js';
import { unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import { Expressions, THIS } from './expressions.js';
import { codeOf, innerOf, kindOf, partsOf, spanOf, type Lines, type NgNode } from './nodes.js';
import type { AngularNames } from './names.js';
import type { Report } from './report.js';

/** The statements of a script with decorators in it. Throws where it does not parse. */
export function parseScript(code: string, file: string): t.Statement[] {
  const typescript = !/\.[mc]?jsx?$/.test(file);
  const { program } = babelParse(code, { sourceType: 'module', allowAwaitOutsideFunction: true, plugins: [...(typescript ? (['typescript'] as const) : []), 'decorators-legacy'] });
  program.body.forEach(withOwnThis);
  return program.body;
}

/**
 * Gives `this` of a class the name `this`, so that a member is looked up like any other name (code.ts). A function that is
 * no arrow has a `this` of its own, and that one is left as it is.
 */
function withOwnThis(statement: t.Statement): void {
  const visit = (node: t.Node, own: boolean): void => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value = (node as unknown as Record<string, unknown>)[key];
      const inside = (child: t.Node): boolean => own && !t.isFunctionDeclaration(child) && !t.isFunctionExpression(child) && !t.isObjectMethod(child) && !t.isClass(child);
      const replaced = (child: t.Node): t.Node => {
        if (!own || !t.isThisExpression(child)) return child;
        const name = t.identifier(THIS);
        Object.assign(name, { loc: child.loc, start: child.start, end: child.end });
        return name;
      };
      if (Array.isArray(value)) (value as (t.Node | null)[]).forEach((child, i) => child && ((value[i] = replaced(child)), visit(value[i] as t.Node, inside(child))));
      else if (value && typeof value === 'object') {
        const next = replaced(value as t.Node);
        (node as unknown as Record<string, unknown>)[key] = next;
        visit(next, inside(next));
      }
    }
  };
  t.traverseFast(statement, (n) => {
    if (t.isClassBody(n)) for (const member of n.body) if (!('static' in member) || !member.static) visit(member, true);
  });
}

export type ClassKind = 'Component' | 'Directive' | 'Injectable' | 'Pipe';

/** A class with one of Angular's decorators, and what the decorator says. */
export interface AngularClass {
  name: string;
  kind: ClassKind;
  node: t.ClassDeclaration;
  decorator: t.Decorator;
  /** the object the decorator is given, and its members by name */
  object: t.ObjectExpression | null;
  meta: ReadonlyMap<string, t.Expression>;
}

/** The class a statement declares, when a decorator of Angular stands on it. */
export function angularClass(s: t.Statement, names: AngularNames): AngularClass | null {
  const inner = (t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s)) && s.declaration ? s.declaration : s;
  if (!t.isClassDeclaration(inner)) return null;
  for (const decorator of inner.decorators ?? []) {
    const call = decorator.expression;
    const kind = t.isCallExpression(call) ? names.api(call.callee) : null;
    if (!t.isCallExpression(call) || (kind !== 'Component' && kind !== 'Directive' && kind !== 'Injectable' && kind !== 'Pipe')) continue;
    const given = t.isExpression(call.arguments[0]) ? unwrap(call.arguments[0]) : null;
    const object = t.isObjectExpression(given) ? given : null;
    const meta = new Map((object?.properties ?? []).flatMap((p): [string, t.Expression][] => (t.isObjectProperty(p) && keyOf(p) !== null && t.isExpression(p.value) ? [[keyOf(p)!, unwrap(p.value)]] : [])));
    return { name: inner.id?.name ?? 'Component', kind, node: inner, decorator, object, meta };
  }
  return null;
}

/** The text a literal of the decorator holds; null for one that is put together while the code runs. */
export function textOf(node: t.Expression | undefined): string | null {
  if (t.isStringLiteral(node)) return node.value;
  return t.isTemplateLiteral(node) && !node.expressions.length ? (node.quasis[0]?.value.cooked ?? null) : null;
}

/** The texts of a list of the decorator, or of a single one. */
export function textsOf(node: t.Expression | undefined): (string | null)[] {
  if (!node) return [];
  return t.isArrayExpression(node) ? node.elements.map((e) => (t.isExpression(e) ? textOf(unwrap(e)) : null)) : [textOf(node)];
}

export interface Template {
  /** the nodes at the top, in Angular's own words */
  nodes: object[];
  code: TemplateCode;
}

/** Where a template stands: in the script, between the quotes of its literal, or in a file of its own. */
export interface TemplatePlace {
  start: number;
  end: number;
  /** whether `\n` in it is an escape of the script */
  escaped: boolean;
}

/**
 * Parses a template with the parser of Angular's own compiler, which is all that is used of the compiler. The parser also
 * applies the whitespace rule of Angular: runs of spaces become one, text that is only spaces with a line break is gone, and
 * `&ngsp;` is a space that stays.
 */
export function parseTemplateAt(lines: Lines, { start, end, escaped }: TemplatePlace, keeps: boolean, expressions: Expressions, text = lines.code): { template: Template; errors: { message: string; at: number }[] } {
  const from = lines.point(start);
  const parsed = parseTemplate(text, '', {
    range: { startPos: start, startLine: from.line - 1, startCol: from.column, endPos: end },
    escapedString: escaped,
    preserveWhitespaces: keeps,
  });
  const errors = (parsed.errors ?? []).map((e) => ({ message: e.msg, at: e.span.start.offset }));
  return { template: { nodes: errors.length ? [] : parsed.nodes, code: new TemplateCode(expressions) }, errors };
}

/** The code of one template, read once for each place: what is written down and what is listed in the account are the same nodes. */
export class TemplateCode {
  private readonly known = new Map<AST, t.Expression | null>();
  private readonly steps = new Map<AST, t.Expression[] | null>();

  constructor(private readonly expressions: Expressions) {}

  /** One expression, to be copied before it is changed; null for one that JavaScript has no words for. */
  expression(value: AST): t.Expression | null {
    const n = innerOf(value);
    if (!this.known.has(n)) this.known.set(n, this.expressions.expression(n));
    return this.known.get(n)!;
  }

  /** What a listener does, step by step. */
  statements(value: AST): t.Expression[] | null {
    const n = innerOf(value);
    if (!this.steps.has(n)) this.steps.set(n, this.expressions.statements(n));
    return this.steps.get(n)!;
  }

  /** `Hello {{ name }}!`: the texts, and the values between them; null for a plain expression. */
  pieces(value: AST): { strings: string[]; values: AST[] } | null {
    return this.expressions.pieces(value);
  }
}

/** Every piece of code of a node, as Babel nodes; null where one has no reading. */
export function piecesOf(node: NgNode, code: TemplateCode): (t.Expression | null)[] {
  return codeOf(node).flatMap((value): (t.Expression | null)[] => {
    const parts = code.pieces(value);
    if (parts) return parts.values.map((v) => code.expression(v));
    if (kindOf(node) === 'listener') return code.statements(value) ?? [null];
    return [code.expression(value)];
  });
}

/** Puts every node of a template on the list of the account; a part of Angular this reader has no word for is reported whole. */
export function listTemplate(nodes: readonly object[], code: TemplateCode, report: Report): void {
  for (const node of nodes) {
    if (kindOf(node) === null) {
      const { sourceSpan } = node as { sourceSpan: { start: { offset: number }; end: { offset: number } } };
      const at = report.lines.at({ start: sourceSpan.start.offset, end: sourceSpan.end.offset }, report.file);
      report.lose('angular-block', `This part of the template (${node.constructor.name.replace(/^_?(?:TmplAst)?/, '')}) has no reading here.`, at);
      continue;
    }
    const known = node as NgNode;
    report.listMarkup(known);
    for (const piece of piecesOf(known, code)) if (piece) report.list(piece);
    listTemplate(partsOf(known), code, report);
  }
}

/** Every node of a template, those inside others too, with what stands around it. */
export function visitTemplate(nodes: readonly object[], visit: (node: NgNode, above: readonly NgNode[]) => void, above: readonly NgNode[] = []): void {
  for (const node of nodes) {
    if (kindOf(node) === null) continue;
    visit(node as NgNode, above);
    visitTemplate(partsOf(node as NgNode), visit, [node as NgNode, ...above]);
  }
}

/** The code of a template with the names declared around each piece of it: what counts as a use of a member of the class. */
export function templatePieces({ nodes, code }: Template): { node: t.Node; locals: ReadonlySet<string>; handler: boolean }[] {
  const out: { node: t.Node; locals: ReadonlySet<string>; handler: boolean }[] = [];
  const collect = (written: readonly object[], outer: ReadonlySet<string>): void => {
    const known = written.filter((n): n is NgNode => kindOf(n) !== null);
    const lets = known.flatMap((n) => (n instanceof TmplAstLetDeclaration ? [n.name] : []));
    const around = lets.length ? new Set([...outer, ...lets]) : outer;
    for (const n of known) {
      const inner = new Set(around);
      if (n instanceof TmplAstForLoopBlock) for (const v of [n.item, ...n.contextVariables]) inner.add(v.name);
      if (n instanceof TmplAstTemplate) for (const v of n.variables) inner.add(v.name);
      if (n instanceof TmplAstIfBlockBranch && n.expressionAlias) inner.add(n.expressionAlias.name);
      const handler = kindOf(n) === 'listener';
      const locals = handler ? new Set([...around, '$event']) : around;
      const tracked = n instanceof TmplAstForLoopBlock && n.trackBy ? code.expression(n.trackBy) : null;
      for (const piece of piecesOf(n, code)) if (piece) out.push({ node: piece, locals: piece === tracked ? inner : locals, handler });
      collect(partsOf(n), inner);
    }
  };
  collect(nodes, new Set());
  return out;
}

/** Whether something is thrown away where it stands: a script that calls itself through `this` in a nested function keeps its own. */
export function usesOwnThis(node: t.Node): boolean {
  let found = false;
  walkCode(node, { enter: (n) => void (t.isThisExpression(n) && (found = true)) });
  return found;
}

export { spanOf };
