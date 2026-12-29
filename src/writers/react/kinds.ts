import * as t from '@babel/types';
import { unwrap } from '../../form/scope.js';

/** What a value can be, as far as it matters here. `null` instead of a set: nothing is known of it. */
export type Kind = 'string' | 'number' | 'boolean' | 'nothing' | 'object' | 'function';
export type Kinds = ReadonlySet<Kind> | null;

const only = (...kinds: Kind[]): Kinds => new Set(kinds);
const either = (a: Kinds, b: Kinds): Kinds => a && b && new Set([...a, ...b]);

const COMPARES = new Set(['===', '!==', '==', '!=', '<', '>', '<=', '>=', 'in', 'instanceof']);
/** Methods and functions whose result is told by their name on every value of the platform that has them. */
const ANSWERS: Record<string, Kind> = {
  includes: 'boolean', startsWith: 'boolean', endsWith: 'boolean', some: 'boolean', every: 'boolean', test: 'boolean', has: 'boolean', isArray: 'boolean', matches: 'boolean', contains: 'boolean',
  trim: 'string', toUpperCase: 'string', toLowerCase: 'string', toFixed: 'string', padStart: 'string', padEnd: 'string', join: 'string', repeat: 'string', charAt: 'string',
  indexOf: 'number', findIndex: 'number', charCodeAt: 'number',
};
const CONVERTS: Record<string, Kind> = { Boolean: 'boolean', String: 'string', Number: 'number', parseInt: 'number', parseFloat: 'number', isNaN: 'boolean', isFinite: 'boolean' };

/**
 * What an expression can give, judged from literals, operators and written types. It answers one question of the writer:
 * whether `test && <b/>` could show a 0. So it says nothing rather than guess.
 */
export class KindReader {
  private readonly asking = new Set<string>();

  /** `typeOf`: the written type of a name, or the expression that gives its value. `named`: a type of the file by name. */
  constructor(
    private readonly typeOf: (name: string) => { type: t.TSType | t.Expression; optional: boolean } | null,
    private readonly named: (name: string) => t.TSType | null,
  ) {}

  of(expr: t.Node): Kinds {
    const e = t.isTSAsExpression(expr) && !t.isTSTypeReference(expr.typeAnnotation) ? expr : unwrap(expr);
    switch (e.type) {
      case 'TSAsExpression':
        return this.ofType(e.typeAnnotation);
      case 'StringLiteral':
      case 'TemplateLiteral':
        return only('string');
      case 'NumericLiteral':
      case 'UpdateExpression':
        return only('number');
      case 'BooleanLiteral':
        return only('boolean');
      case 'NullLiteral':
        return only('nothing');
      case 'ObjectExpression':
      case 'ArrayExpression':
      case 'NewExpression':
      case 'RegExpLiteral':
        return only('object');
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        return only('function');
      case 'UnaryExpression':
        return e.operator === '!' || e.operator === 'delete' ? only('boolean') : e.operator === 'typeof' ? only('string') : e.operator === 'void' ? only('nothing') : only('number');
      case 'BinaryExpression': {
        if (COMPARES.has(e.operator)) return only('boolean');
        if (e.operator !== '+') return only('number');
        const [a, b] = [this.of(e.left), this.of(e.right)];
        if (a?.size === 1 && a.has('string')) return a;
        if (b?.size === 1 && b.has('string')) return b;
        return a?.size === 1 && b?.size === 1 && a.has('number') && b.has('number') ? a : null;
      }
      case 'LogicalExpression': {
        const [a, b] = [this.of(e.left), this.of(e.right)];
        if (e.operator === '??' && a) return either(new Set([...a].filter((k) => k !== 'nothing')), b);
        // an object or function on the left of && is never what comes out
        if (e.operator === '&&' && a) return either(new Set([...a].filter((k) => k !== 'object' && k !== 'function')), b);
        return either(a, b);
      }
      case 'ConditionalExpression':
        return either(this.of(e.consequent), this.of(e.alternate));
      case 'Identifier':
        return e.name === 'undefined' ? only('nothing') : e.name === 'NaN' || e.name === 'Infinity' ? only('number') : this.ofName(e.name);
      case 'MemberExpression':
        return t.isIdentifier(e.property, { name: 'length' }) && !e.computed ? only('number') : null;
      case 'CallExpression':
      case 'OptionalCallExpression':
        return this.ofCall(e);
      default:
        return null;
    }
  }

  private ofCall(e: t.CallExpression | t.OptionalCallExpression): Kinds {
    const { callee } = e;
    if (t.isIdentifier(callee)) return CONVERTS[callee.name] ? only(CONVERTS[callee.name]!) : null;
    if (!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) return null;
    if (callee.computed || !t.isIdentifier(callee.property)) return null;
    if (t.isIdentifier(callee.object, { name: 'Math' })) return only('number');
    const kind = Object.hasOwn(ANSWERS, callee.property.name) ? ANSWERS[callee.property.name]! : null;
    return kind && (t.isOptionalCallExpression(e) ? only(kind, 'nothing') : only(kind));
  }

  private ofName(name: string): Kinds {
    const known = this.typeOf(name);
    if (!known || this.asking.has(name)) return null;
    this.asking.add(name);
    try {
      const kinds = t.isTSType(known.type) ? this.ofType(known.type) : this.of(known.type);
      return known.optional ? either(kinds, only('nothing')) : kinds;
    } finally {
      this.asking.delete(name);
    }
  }

  ofType(type: t.TSType): Kinds {
    switch (type.type) {
      case 'TSStringKeyword':
      case 'TSTemplateLiteralType':
        return only('string');
      case 'TSNumberKeyword':
        return only('number');
      case 'TSBooleanKeyword':
      case 'TSTypePredicate':
        return only('boolean');
      case 'TSNullKeyword':
      case 'TSUndefinedKeyword':
      case 'TSVoidKeyword':
        return only('nothing');
      case 'TSObjectKeyword':
      case 'TSTypeLiteral':
      case 'TSArrayType':
      case 'TSTupleType':
        return only('object');
      case 'TSFunctionType':
        return only('function');
      case 'TSLiteralType':
        return t.isUnaryExpression(type.literal) ? only('number') : this.of(type.literal);
      case 'TSParenthesizedType':
      case 'TSOptionalType':
        return this.ofType(type.typeAnnotation);
      case 'TSUnionType':
        return type.types.map((x) => this.ofType(x)).reduce<Kinds>(either, new Set());
      case 'TSTypeReference': {
        if (!t.isIdentifier(type.typeName)) return null;
        const { name } = type.typeName;
        const own = this.named(name);
        if (own && !this.asking.has(`type ${name}`)) {
          this.asking.add(`type ${name}`);
          try {
            return this.ofType(own);
          } finally {
            this.asking.delete(`type ${name}`);
          }
        }
        return /^(Array|ReadonlyArray|Record|Map|Set|Date|Promise|RegExp|HTML\w*Element)$/.test(name) ? only('object') : null;
      }
      default:
        return null;
    }
  }
}
