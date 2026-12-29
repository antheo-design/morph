import * as t from '@babel/types';
import { unwrap } from '../../form/scope.js';
import { MEDIA_QUERY, platformCall, platformMember } from './platform-types.js';

/**
 * What a value can be, as far as the types written in the files say. The reader needs it in three places, and in each it
 * has an exact answer for "not known" too: `{count && <b/>}` shows a falsy count when that can be a number, `setX(next)`
 * calls `next` when that can be a function, and a prop is markup when its type is.
 */
export type Kind = 'string' | 'number' | 'boolean' | 'nothing' | 'function' | 'object' | 'markup';

/** The type declarations a file can see, by name. A type it cannot see is not known, never guessed. */
export type TypeNames = (name: string) => t.TSInterfaceDeclaration | t.TSTypeAliasDeclaration | undefined;

/** Gives the written type of a name in scope, or null when nothing says. */
export type TypeOfName = (name: string) => t.TSType | null;

const MARKUP_TYPES = new Set(['ReactNode', 'ReactElement', 'JSX.Element', 'ReactPortal', 'ReactChild', 'ReactFragment', 'Element.JSX']);
const NODE_TYPES = new Set(['ReactNode', 'ReactChild', 'ReactFragment']);
const FUNCTION_TYPES = /^(Dispatch|SetStateAction|ComponentType|ElementType|FC|FunctionComponent|ForwardRefExoticComponent|LucideIcon|RefCallback|Function|JSXElementConstructor|\w+EventHandler|EventHandler)$/;
const SAME_AS_ARGUMENT = new Set(['Readonly', 'Partial', 'Required', 'NonNullable', 'Omit', 'Pick', 'PropsWithChildren', 'Awaited']);
const STRING_METHODS = new Set(['trim', 'trimStart', 'trimEnd', 'toUpperCase', 'toLowerCase', 'replace', 'replaceAll', 'padStart', 'padEnd', 'toFixed', 'toString', 'toLocaleString', 'charAt', 'repeat', 'substring', 'toISOString', 'join', 'toPrecision']);
const NUMBER_METHODS = new Set(['indexOf', 'findIndex', 'lastIndexOf', 'getTime', 'charCodeAt', 'push', 'unshift', 'search', 'localeCompare']);
const BOOLEAN_METHODS = new Set(['includes', 'some', 'every', 'startsWith', 'endsWith', 'has', 'test', 'hasOwnProperty', 'matches', 'contains']);
const SAME_ARRAY = new Set(['filter', 'slice', 'concat', 'reverse', 'sort', 'toSorted', 'toReversed']);

const text = t.tsStringKeyword();
const number = t.tsNumberKeyword();
const yesNo = t.tsBooleanKeyword();

export class TypeReader {
  constructor(
    private readonly named: TypeNames,
    private readonly ofName: TypeOfName,
  ) {}

  /** Everything the value can be, or null when the code does not say. */
  kinds(expr: t.Expression): Set<Kind> | null {
    const e = unwrap(expr);
    switch (e.type) {
      case 'NullLiteral':
        return new Set(['nothing']);
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        return new Set(['function']);
      case 'JSXElement':
      case 'JSXFragment':
        return new Set(['markup']);
      case 'ConditionalExpression':
        return join(this.kinds(e.consequent), this.kinds(e.alternate));
      case 'LogicalExpression': {
        const left = this.kinds(e.left);
        const right = this.kinds(e.right);
        // `a && b` gives a falsy `a`, which an object, function or element never is
        const kept = left && new Set([...left].filter((k) => (e.operator === '&&' ? k !== 'object' && k !== 'function' && k !== 'markup' : e.operator === '??' || e.operator === '||' ? k !== 'nothing' : true)));
        return join(kept, right);
      }
      case 'ObjectExpression':
      case 'ArrayExpression':
      case 'NewExpression':
      case 'RegExpLiteral':
        return new Set(['object']);
      default: {
        if (t.isIdentifier(e, { name: 'undefined' })) return new Set(['nothing']);
        const type = this.typeOf(e);
        return type && this.kindsOf(type);
      }
    }
  }

  /**
   * Whether the value can be a function, as far as its type says. `T | (() => T)` answers this although nothing is known of
   * T, where `kinds` has no answer.
   */
  canBeFunction(expr: t.Expression): boolean {
    if (this.kinds(expr)?.has('function')) return true;
    const type = this.typeOf(expr);
    return type !== null && this.membersOfUnion(type).some((x) => this.kindsOf(x)?.has('function') === true);
  }

  /** The type of what is left when a value that is a function is called: `T | (() => T)` is T. Null when it is not known. */
  onceCalled(expr: t.Expression): t.TSType | null {
    const type = this.typeOf(expr);
    if (!type) return null;
    const all = this.membersOfUnion(type).map((x) => (this.kindsOf(x)?.has('function') ? (this.functionType(x)?.typeAnnotation?.typeAnnotation ?? null) : x));
    return all.reduce(union);
  }

  private membersOfUnion(type: t.TSType): t.TSType[] {
    const p = this.plain(type) ?? type;
    if (t.isTSUnionType(p)) return p.types.flatMap((x) => this.membersOfUnion(x));
    const [inner] = t.isTSTypeReference(p) && typeName(p).split('.').pop() === 'SetStateAction' ? argumentsOf(p) : [];
    return inner ? [t.tsFunctionType(null, [], t.tsTypeAnnotation(inner)), inner] : [p];
  }

  kindsOf(type: t.TSType, seen: ReadonlySet<string> = new Set()): Set<Kind> | null {
    switch (type.type) {
      case 'TSStringKeyword':
      case 'TSTemplateLiteralType':
        return new Set(['string']);
      case 'TSNumberKeyword':
      case 'TSBigIntKeyword':
        return new Set(['number']);
      case 'TSBooleanKeyword':
      case 'TSTypePredicate':
        return new Set(['boolean']);
      case 'TSNullKeyword':
      case 'TSUndefinedKeyword':
      case 'TSVoidKeyword':
        return new Set(['nothing']);
      case 'TSLiteralType': {
        const l = type.literal;
        if (t.isStringLiteral(l) || t.isTemplateLiteral(l)) return new Set(['string']);
        if (t.isBooleanLiteral(l)) return new Set(['boolean']);
        return new Set(['number']);
      }
      case 'TSArrayType':
      case 'TSTupleType':
      case 'TSTypeLiteral':
      case 'TSObjectKeyword':
      case 'TSMappedType':
        return new Set(['object']);
      case 'TSFunctionType':
      case 'TSConstructorType':
        return new Set(['function']);
      case 'TSParenthesizedType':
      case 'TSOptionalType':
        return this.kindsOf(type.typeAnnotation, seen);
      case 'TSTypeOperator':
        return type.operator === 'keyof' ? new Set(['string']) : type.typeAnnotation ? this.kindsOf(type.typeAnnotation, seen) : null;
      case 'TSUnionType':
        return type.types.map((x) => this.kindsOf(x, seen)).reduce(join);
      case 'TSIntersectionType': {
        const all = type.types.map((x) => this.kindsOf(x, seen));
        return all.find((k) => k !== null) ?? null;
      }
      case 'TSIndexedAccessType': {
        const found = this.indexed(type);
        return found && this.kindsOf(found, seen);
      }
      case 'TSTypeReference': {
        const name = typeName(type);
        const last = name.split('.').pop() ?? '';
        if (NODE_TYPES.has(last)) return new Set(['markup', 'string', 'number', 'boolean', 'nothing']);
        if (MARKUP_TYPES.has(last) || name === 'JSX.Element' || name === 'React.JSX.Element') return new Set(['markup']);
        const declared = seen.has(name) ? undefined : this.named(name);
        if (declared) return t.isTSInterfaceDeclaration(declared) ? new Set(['object']) : this.kindsOf(declared.typeAnnotation, new Set([...seen, name]));
        if (last === 'SetStateAction') return join(new Set<Kind>(['function']), this.argument(type, seen));
        if (FUNCTION_TYPES.test(last)) return new Set(['function']);
        if (last === 'NonNullable') {
          const inner = this.argument(type, seen);
          return inner && new Set([...inner].filter((k) => k !== 'nothing'));
        }
        if (SAME_AS_ARGUMENT.has(last)) return this.argument(type, seen);
        if (/^(Array|ReadonlyArray|Record|Set|Map|Date|Promise|CSSProperties|RefObject|MutableRefObject|\w*Event|HTML\w*Element|SVG\w*Element|Element|Node|WeakMap|WeakSet)$/.test(last)) return new Set(['object']);
        return null;
      }
      default:
        return null;
    }
  }

  /** The written type of an expression, followed through names, members, calls of well-known methods and list items. */
  typeOf(expr: t.Expression): t.TSType | null {
    if (t.isTSAsExpression(expr) || t.isTSTypeAssertion(expr)) return t.isTSTypeReference(expr.typeAnnotation, {}) && typeName(expr.typeAnnotation) === 'const' ? this.typeOf(expr.expression) : expr.typeAnnotation;
    if (t.isTSNonNullExpression(expr)) {
      const type = this.typeOf(expr.expression);
      return type && this.withoutNothing(type);
    }
    const e = unwrap(expr);
    switch (e.type) {
      case 'StringLiteral':
      case 'TemplateLiteral':
        return text;
      case 'NumericLiteral':
        return number;
      case 'BooleanLiteral':
        return yesNo;
      case 'NullLiteral':
        return t.tsNullKeyword();
      case 'Identifier':
        return e.name === 'undefined' ? t.tsUndefinedKeyword() : this.ofName(e.name);
      case 'UnaryExpression':
        return e.operator === '!' || e.operator === 'delete' ? yesNo : e.operator === 'typeof' ? text : e.operator === 'void' ? t.tsUndefinedKeyword() : number;
      case 'UpdateExpression':
        return number;
      case 'BinaryExpression': {
        if (['===', '!==', '==', '!=', '<', '>', '<=', '>=', 'in', 'instanceof'].includes(e.operator)) return yesNo;
        if (e.operator !== '+') return number;
        const sides = [e.left, e.right].map((s) => (t.isExpression(s) ? this.kinds(s) : null));
        if (sides.some((k) => k?.size === 1 && k.has('string'))) return text;
        return sides.every((k) => k?.size === 1 && k.has('number')) ? number : null;
      }
      case 'ConditionalExpression':
        return union(this.typeOf(e.consequent), this.typeOf(e.alternate));
      case 'LogicalExpression': {
        const right = this.typeOf(e.right);
        const left = this.typeOf(e.left);
        if (e.operator === '&&') return left && right ? union(left, right) : null;
        return union(left && this.withoutNothing(left), right);
      }
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        if (!t.isExpression(e.object)) return null;
        const object = this.typeOf(e.object);
        if (!e.computed && t.isIdentifier(e.property)) {
          if (e.property.name === 'length' || (e.property.name === 'size' && object && t.isTSTypeReference(object) && /^(Set|Map)$/.test(typeName(object)))) return number;
          const found = (object && this.member(object, e.property.name)) ?? platformMember(e);
          return found && e.optional ? union(found, t.tsUndefinedKeyword()) : found;
        }
        if (e.computed && object) return t.isStringLiteral(e.property) ? this.member(object, e.property.value) : this.item(object);
        return null;
      }
      case 'CallExpression':
      case 'OptionalCallExpression':
        return this.ofCall(e);
      case 'ArrayExpression': {
        const items = e.elements.map((x) => (t.isExpression(x) ? this.typeOf(x) : null));
        const first = items[0];
        return first && items.every((x) => x?.type === first.type) ? t.tsArrayType(first) : null;
      }
      case 'ObjectExpression':
        return this.ofObject(e);
      case 'JSXElement':
      case 'JSXFragment':
        return t.tsTypeReference(t.identifier('ReactElement'));
      default:
        return null;
    }
  }

  /** An object written out, with the members of what is spread into it: a later one replaces an earlier one it always has. */
  private ofObject(e: t.ObjectExpression): t.TSType | null {
    const all = new Members();
    for (const p of e.properties) {
      if (t.isSpreadElement(p)) {
        const type = this.typeOf(p.argument);
        const given = type && this.membersOf(type);
        if (!given?.whole) return null;
        for (const [name, m] of given) {
          const had = all.get(name);
          all.add(name, had && m.optional ? { ...m, type: union(had.type, m.type), optional: had.optional } : m);
        }
        continue;
      }
      const key = t.isObjectMember(p) && !p.computed ? p.key : null;
      const name = t.isIdentifier(key) ? key.name : t.isStringLiteral(key) ? key.value : null;
      if (name === null) return null;
      const type = t.isObjectMethod(p) ? t.tsFunctionType(null, [], null) : t.isObjectProperty(p) && t.isExpression(p.value) ? this.typeOf(p.value) : null;
      all.add(name, { type, optional: false, node: p });
    }
    return t.tsTypeLiteral(
      [...all].map(([name, m]) => {
        const member = t.tsPropertySignature(t.isValidIdentifier(name) ? t.identifier(name) : t.stringLiteral(name), t.tsTypeAnnotation(m.type ?? t.tsUnknownKeyword()));
        member.optional = m.optional;
        return member;
      }),
    );
  }

  private ofCall(e: t.CallExpression | t.OptionalCallExpression): t.TSType | null {
    const callee = e.callee;
    if (t.isIdentifier(callee)) {
      if (callee.name === 'String') return text;
      if (callee.name === 'Number' || callee.name === 'parseInt' || callee.name === 'parseFloat') return number;
      if (callee.name === 'Boolean') return yesNo;
      if (callee.name === 'matchMedia') return MEDIA_QUERY;
      const type = this.ofName(callee.name);
      const fn = type && this.functionType(type);
      return fn?.typeAnnotation?.typeAnnotation ?? null;
    }
    if (!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) return null;
    if (callee.computed || !t.isIdentifier(callee.property) || !t.isExpression(callee.object)) return null;
    const method = callee.property.name;
    if (t.isIdentifier(callee.object, { name: 'Math' })) return number;
    if (method === 'matchMedia') return MEDIA_QUERY;
    const known = platformCall(callee.object, method);
    if (known) return known;
    if (STRING_METHODS.has(method)) return text;
    if (NUMBER_METHODS.has(method)) return number;
    if (BOOLEAN_METHODS.has(method)) return yesNo;
    // whatever the callback gives, the result is a list
    if (method === 'map') return t.tsArrayType(t.tsUnknownKeyword());
    const object = this.typeOf(callee.object);
    if (!object) return null;
    if (SAME_ARRAY.has(method)) return object;
    if (method === 'find' || method === 'at' || method === 'pop' || method === 'shift') return union(this.item(object), t.tsUndefinedKeyword());
    const member = this.member(object, method);
    return (member && this.functionType(member)?.typeAnnotation?.typeAnnotation) ?? null;
  }

  /** The type of one item of a list type. */
  item(list: t.TSType): t.TSType | null {
    const type = this.plain(list);
    if (!type) return null;
    if (t.isTSArrayType(type)) return type.elementType;
    if (t.isTSTypeOperator(type) && type.typeAnnotation) return this.item(type.typeAnnotation);
    if (t.isTSTupleType(type)) {
      const [first] = type.elementTypes;
      return first ? (t.isTSNamedTupleMember(first) ? first.elementType : first) : null;
    }
    if (t.isTSTypeReference(type)) {
      const args = argumentsOf(type);
      if (/^(Array|ReadonlyArray|Set)$/.test(typeName(type))) return args[0] ?? null;
      if (typeName(type) === 'Record') return args[1] ?? null;
    }
    return null;
  }

  /** The type of the item at a place: a tuple has its own type there. */
  itemAt(list: t.TSType, i: number): t.TSType | null {
    const type = this.plain(list);
    if (!t.isTSTupleType(type)) return this.item(list);
    const at = type.elementTypes[i];
    return at ? (t.isTSNamedTupleMember(at) ? at.elementType : at) : null;
  }

  /** The type of a member, looked up through aliases, `extends`, unions and the wrappers that keep members. */
  member(of: t.TSType, name: string): t.TSType | null {
    return this.membersOf(of).get(name)?.type ?? null;
  }

  /** Every member a type is seen to have. `whole` is false when part of it cannot be seen (an imported type). */
  membersOf(of: t.TSType, seen: ReadonlySet<string> = new Set()): Members {
    const type = this.plain(of);
    const out = new Members();
    if (!type) return out.partly();
    switch (type.type) {
      case 'TSTypeLiteral':
        return out.addAll(type.members);
      case 'TSIntersectionType':
        for (const x of type.types) out.merge(this.membersOf(x, seen));
        return out;
      case 'TSUnionType': {
        // props of a union of shapes: each member with every type it has
        for (const x of type.types) if (!this.isNothing(x)) out.widen(this.membersOf(x, seen));
        return out;
      }
      case 'TSTypeReference': {
        const name = typeName(type);
        const declared = seen.has(name) ? undefined : this.named(name);
        const inner = new Set([...seen, name]);
        if (t.isTSInterfaceDeclaration(declared)) {
          for (const e of declared.extends ?? []) out.merge(this.membersOf(asReference(e), inner));
          return out.addAll(declared.body.body);
        }
        if (declared) return this.membersOf(declared.typeAnnotation, inner);
        const args = argumentsOf(type);
        const last = name.split('.').pop() ?? '';
        if (args[0] && /^(Readonly|Partial|Required|PropsWithChildren|NonNullable)$/.test(last)) {
          out.merge(this.membersOf(args[0], seen));
          if (last === 'Partial') out.allOptional();
          if (last === 'PropsWithChildren') out.add('children', { type: t.tsTypeReference(t.identifier('ReactNode')), optional: true, node: type });
          return out;
        }
        if (args[0] && args[1] && (last === 'Omit' || last === 'Pick')) {
          const keys = this.literals(args[1]);
          const from = this.membersOf(args[0], seen);
          if (!keys) return out.partly();
          return last === 'Omit' ? from.without(keys) : from.only(keys);
        }
        return out.partly(type);
      }
      default:
        return out.partly();
    }
  }

  /** The strings of `'a' | 'b'`. */
  literals(type: t.TSType): string[] | null {
    const p = this.plain(type);
    if (t.isTSLiteralType(p) && t.isStringLiteral(p.literal)) return [p.literal.value];
    if (!t.isTSUnionType(p)) return null;
    const all = p.types.map((x) => this.literals(x));
    return all.every((x) => x !== null) ? all.flat() : null;
  }

  functionType(type: t.TSType): t.TSFunctionType | null {
    const p = this.plain(type);
    if (t.isTSFunctionType(p)) return p;
    if (t.isTSUnionType(p)) for (const x of p.types) if (!this.isNothing(x)) return this.functionType(x);
    return null;
  }

  /** Follows aliases and parentheses to the type they stand for. */
  plain(type: t.TSType, seen: ReadonlySet<string> = new Set()): t.TSType | null {
    if (t.isTSParenthesizedType(type)) return this.plain(type.typeAnnotation, seen);
    if (t.isTSIndexedAccessType(type)) {
      const found = this.indexed(type);
      return found && this.plain(found, seen);
    }
    if (t.isTSTypeReference(type)) {
      const name = typeName(type);
      const declared = seen.has(name) ? undefined : this.named(name);
      if (t.isTSTypeAliasDeclaration(declared)) return this.plain(declared.typeAnnotation, new Set([...seen, name]));
    }
    return type;
  }

  private indexed(type: t.TSIndexedAccessType): t.TSType | null {
    const keys = this.literals(type.indexType);
    if (keys?.length === 1) return this.member(type.objectType, keys[0]!);
    return t.isTSNumberKeyword(type.indexType) ? this.item(type.objectType) : null;
  }

  private argument(type: t.TSTypeReference, seen: ReadonlySet<string>): Set<Kind> | null {
    const [first] = argumentsOf(type);
    return first ? this.kindsOf(first, seen) : null;
  }

  private isNothing(type: t.TSType): boolean {
    return t.isTSUndefinedKeyword(type) || t.isTSNullKeyword(type) || t.isTSVoidKeyword(type);
  }

  private withoutNothing(type: t.TSType): t.TSType {
    const p = this.plain(type) ?? type;
    if (!t.isTSUnionType(p)) return type;
    const kept = p.types.filter((x) => !this.isNothing(x));
    return kept.length === 1 ? kept[0]! : t.tsUnionType(kept);
  }
}

export interface Member {
  type: t.TSType | null;
  optional: boolean;
  node: t.Node;
}

export class Members extends Map<string, Member> {
  /** whether every member is known; false when a type from elsewhere adds some */
  whole = true;
  /** the types from elsewhere (`ButtonHTMLAttributes<…>`) */
  readonly outside: t.TSTypeReference[] = [];

  partly(type?: t.TSTypeReference): this {
    this.whole = false;
    if (type) this.outside.push(type);
    return this;
  }

  add(name: string, member: Member): this {
    return this.set(name, member);
  }

  addAll(members: t.TSTypeElement[]): this {
    for (const m of members) {
      const key = (t.isTSPropertySignature(m) || t.isTSMethodSignature(m)) && !m.computed ? m.key : null;
      const name = t.isIdentifier(key) ? key.name : t.isStringLiteral(key) ? key.value : null;
      if (name === null) {
        this.whole = false;
        continue;
      }
      if (t.isTSPropertySignature(m)) this.add(name, { type: m.typeAnnotation?.typeAnnotation ?? null, optional: m.optional === true, node: m });
      else if (t.isTSMethodSignature(m)) this.add(name, { type: t.tsFunctionType(m.typeParameters, m.parameters as t.TSFunctionType['parameters'], m.typeAnnotation), optional: m.optional === true, node: m });
    }
    return this;
  }

  merge(other: Members): this {
    for (const [name, m] of other) this.add(name, m);
    return this.take(other);
  }

  widen(other: Members): this {
    const first = this.size === 0 && this.whole;
    for (const [name, m] of other) {
      const had = this.get(name);
      this.add(name, had ? { ...m, type: union(had.type, m.type), optional: had.optional || m.optional } : { ...m, optional: m.optional || !first });
    }
    if (!first) for (const [name, m] of this) if (!other.has(name)) this.add(name, { ...m, optional: true });
    return this.take(other);
  }

  allOptional(): void {
    for (const [name, m] of this) this.add(name, { ...m, optional: true });
  }

  without(names: string[]): this {
    for (const n of names) this.delete(n);
    return this;
  }

  only(names: string[]): this {
    for (const n of [...this.keys()]) if (!names.includes(n)) this.delete(n);
    this.whole = true;
    return this;
  }

  private take(other: Members): this {
    this.whole &&= other.whole;
    this.outside.push(...other.outside);
    return this;
  }
}

export function typeName(type: t.TSTypeReference): string {
  const read = (n: t.TSEntityName): string => (t.isIdentifier(n) ? n.name : t.isTSQualifiedName(n) ? `${read(n.left)}.${n.right.name}` : 'this');
  return read(type.typeName);
}

export function argumentsOf(type: t.TSTypeReference): t.TSType[] {
  return type.typeParameters?.params ?? [];
}

function asReference(e: t.TSExpressionWithTypeArguments): t.TSTypeReference {
  const ref = t.tsTypeReference(e.expression, e.typeParameters);
  ref.loc = e.loc;
  return ref;
}

function join(a: Set<Kind> | null, b: Set<Kind> | null): Set<Kind> | null {
  return a && b ? new Set([...a, ...b]) : null;
}

function union(a: t.TSType | null, b: t.TSType | null): t.TSType | null {
  if (!a || !b) return null;
  return t.tsUnionType([a, b]);
}
