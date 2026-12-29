import {
  ArrowFunction,
  Binary,
  BindingPipe,
  Call,
  Chain,
  Conditional,
  EmptyExpr,
  ImplicitReceiver,
  Interpolation,
  KeyedRead,
  LiteralArray,
  LiteralMap,
  LiteralPrimitive,
  NonNullAssert,
  ParenthesizedExpression,
  PrefixNot,
  PropertyRead,
  RegularExpressionLiteral,
  SafeCall,
  SafeKeyedRead,
  SafePropertyRead,
  SpreadElement,
  TaggedTemplateLiteral,
  TemplateLiteral,
  ThisReceiver,
  TypeofExpression,
  Unary,
  VoidExpression,
  type AST,
} from '@angular/compiler';
import * as t from '@babel/types';
import { innerOf, type Lines } from './nodes.js';

/** `this` of a class, as this reader writes it: a name no code can have (names.ts). */
export const THIS = 'this';

/**
 * The code of a template as Babel nodes, the only kind the form knows. Angular has a grammar of its own that is nearly
 * JavaScript's: a name is a member of the class, `a | date: 'short'` calls a pipe, and `a(); b()` is a list of steps. A
 * name stays a plain name here, and code.ts looks up what it means. A piece that has no node in JavaScript is null, and
 * whoever asked reports it.
 */
export class Expressions {
  constructor(
    private readonly lines: Lines,
    /** gives the name of the function a pipe is, or null for one that is not known */
    private readonly pipe: (name: string) => string | null,
  ) {}

  /** One expression; null for one that cannot be said in JavaScript. */
  expression(value: AST): t.Expression | null {
    const n = innerOf(value);
    if (n instanceof ParenthesizedExpression) {
      // brackets are no node of their own in Babel either; they end what a `?.` before them skips
      const inner = this.expression(n.expression);
      if (inner) inner.extra = { ...inner.extra, parenthesized: true };
      return inner;
    }
    const made = this.make(n);
    return made && this.placed(made, n);
  }

  /** What a listener does: the statements of `a(); b($event)`. */
  statements(value: AST): t.Expression[] | null {
    const n = innerOf(value);
    const all = n instanceof Chain ? n.expressions.map((e) => this.expression(e)) : n instanceof EmptyExpr ? [] : [this.expression(n)];
    return all.every((e): e is t.Expression => e !== null) ? all : null;
  }

  private placed<N extends t.Node>(node: N, { sourceSpan }: Pick<AST, 'sourceSpan'>): N {
    const [start, end] = [this.lines.point(sourceSpan.start), this.lines.point(sourceSpan.end)];
    node.loc = { start, end, filename: '', identifierName: undefined } as t.SourceLocation;
    node.start = sourceSpan.start;
    node.end = sourceSpan.end;
    return node;
  }

  private all(nodes: readonly AST[]): t.Expression[] | null {
    const made = nodes.map((n) => this.expression(n));
    return made.every((e): e is t.Expression => e !== null) ? made : null;
  }

  private arguments(nodes: readonly AST[]): (t.Expression | t.SpreadElement)[] | null {
    const made = nodes.map((n) => {
      if (!(n instanceof SpreadElement)) return this.expression(n);
      const inner = this.expression(n.expression);
      return inner && this.placed(t.spreadElement(inner), n);
    });
    return made.every((e): e is t.Expression | t.SpreadElement => e !== null) ? made : null;
  }

  /** The object a member is read from; null for a plain name, which is read from the class or the template. */
  private receiver(n: AST): t.Expression | null | 'none' {
    if (n instanceof ThisReceiver) return this.placed(t.identifier(THIS), n);
    if (n instanceof ImplicitReceiver) return 'none';
    return this.expression(n);
  }

  private make(n: AST): t.Expression | null {
    if (n instanceof LiteralPrimitive) return literal(n.value);
    if (n instanceof PropertyRead) {
      const from = this.receiver(n.receiver);
      if (from === 'none') return t.identifier(n.name);
      const name = this.placed(t.identifier(n.name), { sourceSpan: n.nameSpan });
      return from && member(from, name, false);
    }
    if (n instanceof SafePropertyRead) {
      const from = this.expression(n.receiver);
      return from && member(from, this.placed(t.identifier(n.name), { sourceSpan: n.nameSpan }), true);
    }
    if (n instanceof KeyedRead || n instanceof SafeKeyedRead) {
      const [from, key] = [this.expression(n.receiver), this.expression(n.key)];
      if (!from || !key) return null;
      const maybe = n instanceof SafeKeyedRead;
      return maybe || isChain(from) ? t.optionalMemberExpression(from, key, true, maybe) : t.memberExpression(from, key, true);
    }
    if (n instanceof Call || n instanceof SafeCall) {
      const [callee, args] = [this.expression(n.receiver), this.arguments(n.args)];
      if (!callee || !args) return null;
      const maybe = n instanceof SafeCall;
      return maybe || isChain(callee) ? t.optionalCallExpression(callee, args, maybe) : t.callExpression(callee, args);
    }
    if (n instanceof Unary) {
      const inner = this.expression(n.expr);
      return inner && t.unaryExpression(n.operator, inner);
    }
    if (n instanceof Binary) return this.binary(n);
    if (n instanceof Conditional) {
      const parts = this.all([n.condition, n.trueExp, n.falseExp]);
      return parts && t.conditionalExpression(parts[0]!, parts[1]!, parts[2]!);
    }
    if (n instanceof PrefixNot || n instanceof TypeofExpression || n instanceof VoidExpression) {
      const inner = this.expression(n.expression);
      return inner && t.unaryExpression(n instanceof PrefixNot ? '!' : n instanceof TypeofExpression ? 'typeof' : 'void', inner);
    }
    if (n instanceof NonNullAssert) {
      const inner = this.expression(n.expression);
      return inner && t.tsNonNullExpression(inner);
    }
    if (n instanceof LiteralArray) {
      const items = this.arguments(n.expressions);
      return items && t.arrayExpression(items);
    }
    if (n instanceof LiteralMap) return this.object(n);
    if (n instanceof TemplateLiteral) return this.template(n);
    if (n instanceof TaggedTemplateLiteral) {
      const [tag, text] = [this.expression(n.tag), this.template(n.template)];
      return tag && text && t.taggedTemplateExpression(tag, this.placed(text, n.template));
    }
    if (n instanceof RegularExpressionLiteral) return t.regExpLiteral(n.body, n.flags ?? '');
    if (n instanceof ArrowFunction) {
      const body = this.expression(n.body);
      return body && t.arrowFunctionExpression(n.parameters.map((p) => this.placed(t.identifier(p.name), p)), body);
    }
    if (n instanceof BindingPipe) return this.piped(n);
    return null;
  }

  private binary(n: Binary): t.Expression | null {
    const parts = this.all([n.left, n.right]);
    if (!parts) return null;
    const [left, right] = parts as [t.Expression, t.Expression];
    const { operation } = n;
    if (Binary.isAssignmentOperation(operation)) return t.isLVal(left) || t.isMemberExpression(left) ? t.assignmentExpression(operation, left as t.MemberExpression, right) : null;
    if (operation === '&&' || operation === '||' || operation === '??') return t.logicalExpression(operation, left, right);
    return t.binaryExpression(operation as t.BinaryExpression['operator'], left, right);
  }

  private object(n: LiteralMap): t.Expression | null {
    const members: (t.ObjectProperty | t.SpreadElement)[] = [];
    for (const [i, key] of n.keys.entries()) {
      const value = this.expression(n.values[i]!);
      if (!value) return null;
      if (key.kind === 'spread') members.push(this.placed(t.spreadElement(value), key));
      else {
        const name = this.placed(t.isValidIdentifier(key.key, false) && !key.quoted ? t.identifier(key.key) : t.stringLiteral(key.key), key);
        members.push(t.objectProperty(name, value, false, key.isShorthandInitialized === true));
      }
    }
    return t.objectExpression(members);
  }

  private template(n: TemplateLiteral): t.TemplateLiteral | null {
    const parts = this.all(n.expressions);
    return parts && t.templateLiteral(n.elements.map((e, i) => this.placed(quasi(e.text, i === n.elements.length - 1), e)), parts);
  }

  private piped(n: BindingPipe): t.Expression | null {
    const name = this.pipe(n.name);
    const parts = name === null ? null : this.all([n.exp, ...n.args]);
    return parts && t.callExpression(this.placed(t.identifier(name!), { sourceSpan: n.nameSpan }), parts);
  }

  /** The texts and values of `Hello {{ name }}!`; null for anything that is not text with values in it. */
  pieces(value: AST): { strings: string[]; values: AST[] } | null {
    const n = innerOf(value);
    return n instanceof Interpolation ? { strings: n.strings, values: n.expressions } : null;
  }
}

/** A piece of a template text as Babel has it. */
export function quasi(text: string, last: boolean): t.TemplateElement {
  return t.templateElement({ raw: text.replace(/[\\`]|\$\{/g, (c) => `\\${c}`), cooked: text }, last);
}

function literal(value: LiteralPrimitive['value']): t.Expression {
  if (value === null) return t.nullLiteral();
  if (value === undefined) return t.identifier('undefined');
  if (typeof value === 'string') return t.stringLiteral(value);
  return typeof value === 'number' ? t.numericLiteral(value) : t.booleanLiteral(value);
}

function member(from: t.Expression, name: t.Identifier, maybe: boolean): t.Expression {
  return maybe || isChain(from) ? t.optionalMemberExpression(from, name, false, maybe) : t.memberExpression(from, name);
}

/** Whether what follows this is skipped with it when a `?.` in it finds nothing. */
function isChain(node: t.Expression): boolean {
  return (t.isOptionalMemberExpression(node) || t.isOptionalCallExpression(node)) && !node.extra?.parenthesized;
}
