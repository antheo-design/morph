import * as t from '@babel/types';
import type { At, FormNode, FormStep } from '../form/types.js';
import { asMarkup, LATEST, WRITE } from '../form/names.js';

/** The expression under type annotations and brackets, which do nothing when the code runs. */
export function bare(node: t.Node): t.Node {
  while (
    t.isTSAsExpression(node) ||
    t.isTSNonNullExpression(node) ||
    t.isTSSatisfiesExpression(node) ||
    t.isTSTypeAssertion(node) ||
    t.isTSInstantiationExpression(node) ||
    t.isParenthesizedExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

/** A node's children that run: types are left out. Markup held by code counts with all the code in it. */
export function childrenOf(node: t.Node): t.Node[] {
  const out: t.Node[] = [];
  const markup = asMarkup(node);
  if (markup) {
    eachViewCode(markup, (code) => void out.push(code));
    return out;
  }
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    if (key === 'typeAnnotation' || key === 'typeParameters' || key === 'returnType' || key === 'typeArguments') continue;
    const child = (node as unknown as Record<string, unknown>)[key];
    for (const c of Array.isArray(child) ? child : [child]) if (c && typeof (c as t.Node).type === 'string') out.push(c as t.Node);
  }
  return out;
}

/** Visits a node and everything in it that runs; `enter` may return false to stay out of it. */
export function walk(node: t.Node, enter: (node: t.Node, parent: t.Node | null) => boolean | void, parent: t.Node | null = null): void {
  if (t.isTSType(node) || t.isTSTypeAnnotation(node)) return;
  if (enter(node, parent) === false) return;
  for (const c of childrenOf(node)) walk(c, enter, node);
}

/** Every name and member this node itself writes to: an assignment (a pattern has several), `++` and `delete`. */
export function writtenBy(node: t.Node): t.Node[] {
  if (t.isUpdateExpression(node) || t.isUnaryExpression(node, { operator: 'delete' })) return [bare(node.argument)];
  if (!t.isAssignmentExpression(node)) return t.isForXStatement(node) && !t.isVariableDeclaration(node.left) ? targetsOf(node.left) : [];
  return targetsOf(node.left);
}

function targetsOf(node: t.Node): t.Node[] {
  const at = bare(node);
  if (t.isObjectPattern(at)) return at.properties.flatMap((p) => targetsOf(t.isRestElement(p) ? p.argument : p.value));
  if (t.isArrayPattern(at)) return at.elements.flatMap((e) => (e ? targetsOf(e) : []));
  if (t.isAssignmentPattern(at)) return targetsOf(at.left);
  return [t.isRestElement(at) ? bare(at.argument) : at];
}

/** Whether an identifier is a use of the name, not a member's name, a key or a parameter. */
export function isUse(node: t.Identifier, parent: t.Node | null): boolean {
  if (!parent) return true;
  if (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) return parent.object === node || parent.computed;
  if (t.isObjectProperty(parent)) return parent.value === node || parent.computed;
  if (t.isObjectMethod(parent)) return parent.computed && parent.key === node;
  if (t.isLabeledStatement(parent) || t.isBreakStatement(parent) || t.isContinueStatement(parent)) return false;
  return true;
}

export const isWriteCall = (node: t.Node): node is t.CallExpression => t.isCallExpression(node) && t.isIdentifier(node.callee, { name: WRITE });
export const isLatestCall = (node: t.Node): node is t.CallExpression => t.isCallExpression(node) && t.isIdentifier(node.callee, { name: LATEST });

/** The code a step holds, in the order it runs. */
export function codeOf(step: FormStep): t.Node[] {
  switch (step.kind) {
    case 'cell':
    case 'box':
      return step.init ? [step.init] : [];
    case 'reducer':
      return [step.reduce, step.init];
    case 'derived':
    case 'taken':
    case 'provide':
      return [step.value];
    case 'function':
      return [step.node];
    case 'effect':
      return Array.isArray(step.deps) ? [...step.deps, step.body] : [step.body];
    case 'hook':
      return [step.call];
    case 'expose':
      return [step.members];
    case 'run':
      return step.statements;
    case 'element':
    case 'id':
    case 'context':
      return [];
  }
}

/** What a piece of code in the view is for. */
export type ViewUse =
  | { kind: 'attr' | 'motion'; node: FormNode; name: string }
  | { kind: 'event'; node: FormNode; name: string }
  | { kind: 'ref' | 'text' | 'test' | 'list' | 'key' | 'argument' | 'portal' | 'html' | 'pick' | 'local'; node: FormNode; name: '' };

/** Visits every piece of code in a view. */
export function eachViewCode(nodes: readonly FormNode[], visit: (code: t.Expression, use: ViewUse) => void): void {
  for (const node of nodes) {
    const one = (code: t.Expression | true | null | undefined, kind: Exclude<ViewUse['kind'], 'attr' | 'motion' | 'event'>): void => {
      if (code && code !== true) visit(code, { kind, node, name: '' });
    };
    const attrs = (list: readonly { name: string; value: t.Expression | true }[], kind: 'attr' | 'motion'): void => {
      for (const a of list) if (a.value !== true) visit(a.value, { kind, node, name: a.name });
    };
    switch (node.kind) {
      case 'element':
        attrs(node.attrs, 'attr');
        if (node.motion) attrs(node.motion.props, 'motion');
        for (const e of node.events) visit(e.handler, { kind: 'event', node, name: e.name });
        one(node.ref, 'ref');
        eachViewCode(node.children, visit);
        break;
      case 'component':
        one(node.picks, 'pick');
        attrs(node.props, 'attr');
        if (node.motion) attrs(node.motion.props, 'motion');
        for (const e of node.events) visit(e.handler, { kind: 'event', node, name: e.name });
        one(node.ref, 'ref');
        for (const s of node.slots) eachViewCode(s.children, visit);
        break;
      case 'text':
        break;
      case 'value':
        one(node.expr, 'text');
        break;
      case 'when':
        for (const b of node.branches) {
          one(b.test, 'test');
          eachViewCode(b.children, visit);
        }
        break;
      case 'each':
        one(node.list, 'list');
        for (const l of node.locals) for (const d of l.declarations) one(d.init, 'local');
        one(node.key, 'key');
        eachViewCode(node.children, visit);
        break;
      case 'slot':
        for (const a of node.args) one(a, 'argument');
        eachViewCode(node.fallback, visit);
        break;
      case 'group':
        for (const l of node.locals ?? []) for (const d of l.declarations) one(d.init, 'local');
        eachViewCode(node.children, visit);
        break;
      case 'keyed':
        one(node.key, 'key');
        eachViewCode(node.children, visit);
        break;
      case 'presence':
        attrs(node.attrs, 'attr');
        eachViewCode(node.children, visit);
        break;
      case 'portal':
        one(node.to, 'portal');
        eachViewCode(node.children, visit);
        break;
      case 'html':
        one(node.value, 'html');
        break;
    }
  }
}

/** The place of a node, when its reader kept one; the place of what it is part of otherwise. */
export function placeOf(node: t.Node | null | undefined, inside: At | null): At | null {
  const loc = node?.loc;
  if (!loc) return inside;
  const file = loc.filename || inside?.file || '';
  return { file, line: loc.start.line, column: loc.start.column, endLine: loc.end.line, endColumn: loc.end.column };
}
