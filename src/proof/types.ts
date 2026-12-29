import * as t from '@babel/types';
import type { FormHook, FormProp, FormStep, FormUnit } from '../form/types.js';
import { bare } from './forms.js';
import { htmlKinds } from './html-types.js';
import { ANY, type Declared, KIND, kindsOf } from './kinds.js';
import { hookParams } from './names.js';
import type { Closure } from './closure.js';
import type { Scope } from './scope.js';
import type { Term } from './term.js';

/** What the type of a function says of whoever calls it. */
export interface Signature {
  /** its result is `void`, which nobody can use */
  silent: boolean;
  /** the kinds of value each argument can be, null where the type does not say */
  given: (number | null)[];
}

/**
 * What the React file declares about its values. Types never make two sides equal. They are used where the frameworks
 * themselves treat kinds of value differently (`{label}` shows nothing for `true` in React and the word in Vue), and to
 * look for an example in which two sides differ.
 */
export class Types {
  private readonly named = new Map<string, t.TSType | t.TSInterfaceDeclaration>();

  constructor(unit: FormUnit) {
    for (const s of unit.types) {
      const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (t.isTSTypeAliasDeclaration(d) && !d.typeParameters) this.named.set(d.id.name, d.typeAnnotation);
      if (t.isTSInterfaceDeclaration(d) && !d.typeParameters) this.named.set(d.id.name, d);
    }
  }

  /** The kinds a type allows, or null when it is not said in this file. */
  kinds(type: t.TSType | t.TSInterfaceDeclaration | null | undefined, depth = 0): number | null {
    if (!type || depth > 8) return null;
    const go = (x: t.TSType | t.TSInterfaceDeclaration | null | undefined): number | null => this.kinds(x, depth + 1);
    switch (type.type) {
      case 'TSStringKeyword':
      case 'TSTemplateLiteralType':
        return KIND.string;
      case 'TSNumberKeyword':
        return KIND.number;
      case 'TSBooleanKeyword':
        return KIND.boolean;
      case 'TSBigIntKeyword':
        return KIND.bigint;
      case 'TSNullKeyword':
        return KIND.null;
      case 'TSUndefinedKeyword':
      case 'TSVoidKeyword':
        return KIND.undefined;
      case 'TSObjectKeyword':
      case 'TSArrayType':
      case 'TSTupleType':
      case 'TSTypeLiteral':
      case 'TSInterfaceDeclaration':
      case 'TSMappedType':
        return KIND.object;
      case 'TSFunctionType':
        return KIND.function;
      case 'TSLiteralType': {
        const l = type.literal;
        if (t.isStringLiteral(l) || t.isTemplateLiteral(l)) return KIND.string;
        if (t.isNumericLiteral(l) || t.isUnaryExpression(l)) return KIND.number;
        return t.isBooleanLiteral(l) ? KIND.boolean : null;
      }
      case 'TSUnionType': {
        let all = 0;
        for (const x of type.types) {
          const k = go(x);
          if (k === null) return null;
          all |= k;
        }
        return all;
      }
      case 'TSParenthesizedType':
        return go(type.typeAnnotation);
      case 'TSTypeOperator':
        return type.operator === 'readonly' ? go(type.typeAnnotation) : type.operator === 'keyof' ? KIND.string : null;
      case 'TSTypeReference': {
        if (!t.isIdentifier(type.typeName)) return null;
        const name = type.typeName.name;
        if (['Array', 'ReadonlyArray', 'Record', 'Set', 'Map', 'Date', 'Partial', 'Required', 'Readonly', 'Promise'].includes(name)) return KIND.object;
        if (/^HTML\w*Element$|^SVG\w*Element$|^Element$|^Node$/.test(name)) return KIND.object;
        return go(this.named.get(name));
      }
      default:
        return null;
    }
  }

  private open(type: t.TSType | t.TSInterfaceDeclaration | null | undefined): t.TSType | t.TSInterfaceDeclaration | null {
    let at = type ?? null;
    for (let i = 0; i < 8 && at; i++) {
      if (at.type === 'TSParenthesizedType' || (at.type === 'TSTypeOperator' && at.operator === 'readonly')) at = at.typeAnnotation;
      else if (at.type === 'TSTypeReference' && t.isIdentifier(at.typeName) && this.named.has(at.typeName.name)) at = this.named.get(at.typeName.name)!;
      else if (at.type === 'TSUnionType') {
        const rest: t.TSType[] = at.types.filter((x) => !['TSUndefinedKeyword', 'TSNullKeyword'].includes(x.type));
        if (rest.length !== 1) return at;
        at = rest[0]!;
      } else return at;
    }
    return at;
  }

  member(type: t.TSType | t.TSInterfaceDeclaration | null, key: string): t.TSType | null {
    const at = this.open(type);
    if (!at) return null;
    const members = at.type === 'TSTypeLiteral' ? at.members : at.type === 'TSInterfaceDeclaration' ? at.body.body : null;
    for (const m of members ?? []) {
      if (!t.isTSPropertySignature(m) || !(t.isIdentifier(m.key, { name: key }) || t.isStringLiteral(m.key, { value: key }))) continue;
      const type = m.typeAnnotation && t.isTSTypeAnnotation(m.typeAnnotation) ? m.typeAnnotation.typeAnnotation : null;
      return type && m.optional ? t.tsUnionType([type, t.tsUndefinedKeyword()]) : type;
    }
    if (at.type === 'TSTypeReference' && t.isIdentifier(at.typeName, { name: 'Record' })) return at.typeParameters?.params[1] ?? null;
    return null;
  }

  /** Every function in a value with a type written out for it, and what that type says of who calls it. */
  functionsIn(value: Term, type: t.TSType | t.TSInterfaceDeclaration | null, visit: (fn: Closure, says: Signature) => void): void {
    const at = this.open(type);
    if (!at) return;
    if (value.t === 'choice') return this.functionsIn(value.yes, at, visit), this.functionsIn(value.no, at, visit);
    if (value.t === 'closure' && t.isTSFunctionType(at)) return visit(value.closure, this.signature(at));
    if (value.t !== 'record') return;
    const members: t.TSTypeElement[] = at.type === 'TSTypeLiteral' ? at.members : at.type === 'TSInterfaceDeclaration' ? at.body.body : [];
    for (const { key, value: inner } of value.entries) {
      if (key?.t !== 'const') continue;
      const name = String(key.value);
      const method = members.find((m): m is t.TSMethodSignature => t.isTSMethodSignature(m) && (t.isIdentifier(m.key, { name }) || t.isStringLiteral(m.key, { value: name })));
      if (method && inner.t === 'closure') visit(inner.closure, this.signature(method));
      else this.functionsIn(inner, this.member(at, name), visit);
    }
  }

  private signature(fn: t.TSFunctionType | t.TSMethodSignature): Signature {
    return {
      silent: t.isTSVoidKeyword(fn.typeAnnotation?.typeAnnotation),
      given: fn.parameters.map((p) => {
        const kinds = t.isIdentifier(p) && t.isTSTypeAnnotation(p.typeAnnotation) ? this.kinds(p.typeAnnotation.typeAnnotation) : null;
        return kinds !== null && t.isIdentifier(p) && p.optional ? kinds | KIND.undefined : kinds;
      }),
    };
  }

  element(type: t.TSType | t.TSInterfaceDeclaration | null): t.TSType | null {
    const at = this.open(type);
    if (at?.type === 'TSArrayType') return at.elementType;
    if (at?.type === 'TSTypeReference' && t.isIdentifier(at.typeName) && ['Array', 'ReadonlyArray', 'Set'].includes(at.typeName.name)) return at.typeParameters?.params[0] ?? null;
    return null;
  }
}

/** Declared kinds for the terms of one component. `items` says which list a view's item comes from. */
export function declaredIn(scope: Scope, types: Types, items: ReadonlyMap<string, Term>): Declared {
  const props = new Map<string, Pick<FormProp, 'type' | 'fallback' | 'optional' | 'name'>>('props' in scope.of ? scope.of.props.map((p) => [p.name, p]) : argumentsOf(scope.of, types));
  const cells = new Map<string, Extract<FormStep, { kind: 'cell' }>>();
  for (const s of scope.steps) if (s.kind === 'cell') cells.set(scope.common(s.name), s);

  const extended = 'attributesOf' in scope.of && scope.of.attributesOf !== null;

  /** What the file's own tables can give (`icons[name]`): the values written there, or nothing for another name. */
  const written = (x: Term): (t.Node | null)[] | null => {
    if (x.t === 'sym' && x.role === 'module') {
      const entry = [...scope.file.module.values()].find((e) => e.name === x.name);
      return entry?.node ? [entry.node] : null;
    }
    if (x.t !== 'get') return null;
    const tables = written(x.object);
    if (!tables) return null;
    const out: (t.Node | null)[] = [];
    for (const raw of tables) {
      const table = raw && bare(raw);
      if (!table) return null;
      const members = t.isObjectExpression(table) ? table.properties : t.isArrayExpression(table) ? table.elements : null;
      if (!members) return null;
      const all = members.map((m, i): [string, t.Node] | null => (t.isObjectProperty(m) && !m.computed ? [t.isIdentifier(m.key) ? m.key.name : String((m.key as t.StringLiteral).value), m.value] : t.isExpression(m) ? [String(i), m] : null));
      if (all.some((m) => !m)) return null;
      const wanted = x.key.t === 'const' ? all.filter((m) => m![0] === String((x.key as { value: unknown }).value)) : all;
      out.push(...wanted.map((m) => m![1]), ...(x.key.t === 'const' && wanted.length ? [] : [null]));
    }
    return out;
  };
  const tableKinds = (x: Term): number | null => {
    const all = x.t === 'get' ? written(x) : null;
    if (!all) return null;
    let kinds = 0;
    for (const raw of all) {
      const node = raw && bare(raw);
      if (!node) kinds |= KIND.undefined;
      else if (t.isStringLiteral(node) || t.isTemplateLiteral(node)) kinds |= KIND.string;
      else if (t.isNumericLiteral(node)) kinds |= KIND.number;
      else if (t.isBooleanLiteral(node)) kinds |= KIND.boolean;
      else if (t.isNullLiteral(node)) kinds |= KIND.null;
      else if (t.isObjectExpression(node) || t.isArrayExpression(node)) kinds |= KIND.object;
      else return null;
    }
    return kinds;
  };

  const typeOf = (x: Term, depth = 0): t.TSType | null => {
    if (depth > 12) return null;
    if (x.t === 'sym' && x.role === 'prop') return props.get(x.name)?.type ?? null;
    if (x.t === 'sym' && x.role === 'cell') return cells.get(x.name)?.type ?? null;
    if (x.t === 'sym' && x.role === 'item') {
      const list = items.get(x.name);
      return list ? types.element(typeOf(list, depth + 1)) : null;
    }
    if (x.t === 'get' && x.key.t === 'const') {
      const object = typeOf(x.object, depth + 1);
      return typeof x.key.value === 'number' ? types.element(object) : types.member(object, String(x.key.value));
    }
    if (x.t === 'call' && x.self && x.fn.t === 'const' && ['filter', 'slice', 'toSorted', 'sort!', 'toReversed', 'reverse!', 'concat'].includes(String(x.fn.value))) return typeOf(x.self, depth + 1);
    return null;
  };

  const kindsBy = (x: Term): number | null => {
    if (x.t === 'get' && x.key.t === 'const' && x.key.value === 'length') {
      const of = kindsOf(x.object, declared);
      if (!(of & ~(KIND.string | KIND.object))) return KIND.number;
    }
    const own = x.t === 'sym' && x.role === 'prop' ? props.get(x.name) : undefined;
    // where the other side has no default, the name stands for what a parent gives, which may be nothing (declarations.ts)
    const orNothing = own && scope.absent.has(own.name) ? KIND.undefined : 0;
    const said = own ? typeKindsOfProp(own, types, extended, orNothing) : (types.kinds(typeOf(x)) ?? tableKinds(x));
    if (said !== null) return said;
    // state without a type has the kind of what it starts with, as TypeScript infers it; a type that says too little stays that
    if (x.t === 'sym' && x.role === 'cell') {
      if (cells.get(x.name)?.type) return null;
      const init = cells.get(x.name)?.init;
      if (t.isStringLiteral(init)) return KIND.string;
      if (t.isNumericLiteral(init)) return KIND.number;
      if (t.isBooleanLiteral(init)) return KIND.boolean;
      if (init && t.isIdentifier(init) && props.has(init.name)) return typeKindsOfProp(props.get(init.name)!, types, extended, 0);
    }
    if (own && !own.type && !extended) {
      const { fallback } = own;
      if (t.isStringLiteral(fallback)) return KIND.string | orNothing;
      if (t.isNumericLiteral(fallback)) return KIND.number | orNothing;
      if (t.isBooleanLiteral(fallback)) return KIND.boolean | orNothing;
    }
    return null;
  };
  return Object.assign(kindsBy, { type: (x: Term) => typeOf(x) });

  function declared(x: Term): number | null {
    return types.kinds(typeOf(x));
  }
}

/** The arguments of a hook by the names it has for them, with the types written for them. */
function argumentsOf(hook: FormHook, types: Types): [string, Pick<FormProp, 'type' | 'fallback' | 'optional' | 'name'>][] {
  return [...hookParams(hook).values()].map(({ name, fallback, type, path }) => [name, { name, fallback, optional: false, type: path.reduce<t.TSType | null>((at, key) => at && types.member(at, key), type) }]);
}

function typeKindsOfProp(p: Pick<FormProp, 'type' | 'fallback' | 'optional' | 'name'>, types: Types, extended: boolean, orNothing: number): number | null {
  // a prop without a type of its own is one of the element's
  const said = types.kinds(p.type) ?? (!p.type && extended ? htmlKinds(p.name) : null);
  if (said === null) return null;
  return p.fallback ? (said & ~KIND.undefined) | orNothing : p.optional ? said | KIND.undefined : said;
}

export { ANY };
