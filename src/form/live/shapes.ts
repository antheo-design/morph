import * as t from '@babel/types';
import { CALLS } from '../calls.js';
import { LATEST, MARKUP } from '../names.js';
import { unwrap } from '../scope.js';
import type { ProjectFiles } from './files.js';
import { isFunc, isMember, keyOf, memberKey } from './tree.js';
import { membersOfType, paramName, typeNamed, type Typed } from './types.js';

/**
 * What kind of value an expression can hold, as far as the files show it. Vue's rules depend on it in a few places: a
 * boolean in `{{ }}` is shown as a word, an object given to `:class` is a table of names, `v-for` goes through a list, an
 * object or a number. When the kind is known the form has plain code; when it is not, the reader says so in the form
 * instead of guessing.
 */
export type Shape =
  /** `from`: the package whose type hides it */
  | { is: 'unknown'; from?: string }
  | { is: 'string' | 'number' | 'boolean' | 'nothing' }
  | { is: 'set'; of: Shape }
  /** `places`: what stands where, in a list of a fixed length (`[string, number]`) */
  | { is: 'list'; of: Shape; places?: Shape[] }
  | { is: 'map'; key: Shape; of: Shape }
  /** `members` null: an object, of which the members are not known. `rest`: any other member (`Record<string, T>`) */
  | { is: 'object'; members: Map<string, Shape> | null; rest?: Shape }
  | { is: 'function'; gives: (args: Shape[]) => Shape }
  | { is: 'choice'; of: Shape[] }
  /** nodes made by `h`, or a list of them held as one value */
  | { is: 'markup' }
  /** something else that is known not to be any of these: an element, a date, a component */
  | { is: 'other' };

export type NameShape = (name: string) => Shape | null;

const UNKNOWN: Shape = { is: 'unknown' };
const STRING: Shape = { is: 'string' };
const NUMBER: Shape = { is: 'number' };
const BOOLEAN: Shape = { is: 'boolean' };
const NOTHING: Shape = { is: 'nothing' };
const OTHER: Shape = { is: 'other' };
const MARKED: Shape = { is: 'markup' };

export function choice(...parts: Shape[]): Shape {
  const flat = parts.flatMap((p) => (p.is === 'choice' ? p.of : [p]));
  const out: Shape[] = [];
  for (const p of flat) if (p.is === 'object' || p.is === 'list' || p.is === 'function' || !out.some((o) => o.is === p.is && (o as { from?: string }).from === (p as { from?: string }).from)) out.push(p);
  return out.length === 1 ? out[0]! : { is: 'choice', of: out };
}

export function parts(shape: Shape): Shape[] {
  return shape.is === 'choice' ? shape.of : [shape];
}

/** The shape without null and undefined. */
export function present(shape: Shape): Shape {
  const rest = parts(shape).filter((p) => p.is !== 'nothing');
  return rest.length ? choice(...rest) : NOTHING;
}

/** Whether every value the shape allows is one of these kinds. */
export function only(shape: Shape, ...kinds: Shape['is'][]): boolean {
  return parts(shape).every((p) => kinds.includes(p.is));
}

const STRING_METHODS = new Set('at charAt concat normalize padEnd padStart repeat replace replaceAll slice substring substr toLowerCase toUpperCase toLocaleLowerCase toLocaleUpperCase toString trim trimEnd trimStart valueOf'.split(' '));
const NUMBER_TEXT = new Set('toFixed toString toLocaleString toPrecision toExponential'.split(' '));
const SAME_LIST = new Set('filter slice concat reverse sort toReversed toSorted toSpliced splice with fill'.split(' '));
/** Functions of packages that join class names, whatever they are given. */
const CLASS_FUNCTIONS: Record<string, ReadonlySet<string>> = {
  clsx: new Set(['default', 'clsx']),
  classnames: new Set(['default']),
  'tailwind-merge': new Set(['twMerge', 'twJoin']),
  'class-variance-authority': new Set(['cx']),
  cn: new Set(['default', 'cn']),
};
/** Types every program has that are neither text, numbers, lists nor yes and no. */
const OTHER_TYPES = /^(?:Date|RegExp|Promise|Error|File|FileList|Blob|FormData|URL|AbortController|Window|Document|Node|Element|EventTarget|(?:HTML|SVG|MathML)\w*|\w*Event|Function|WeakMap|WeakSet|Iterable|ReturnType)$/;
/** Types of Vue and of the icon and animation packages that are never yes or no. */
const OTHER_PACKAGE_TYPES = new Set(['Component', 'DefineComponent', 'FunctionalComponent', 'ComponentPublicInstance', 'Slot', 'Slots', 'LucideIcon', 'LucideProps', 'Variants', 'Transition', 'MotionValue']);

export class Shapes {
  constructor(
    private readonly files: ProjectFiles,
    private readonly file: string,
    /** the shapes of the component's own names, in the form's spelling */
    public names: NameShape = () => null,
  ) {}

  of(node: t.Node, locals: ReadonlyMap<string, Shape> = new Map()): Shape {
    return this.read(node, { file: this.file, locals, names: this.names }, 0);
  }

  /** What the place a type describes can hold. */
  ofType(typed: Typed, depth = 0): Shape {
    if (depth > 24) return UNKNOWN;
    const { type, file, given } = typed;
    const go = (inner: t.TSType): Shape => this.ofType({ type: inner, file, given }, depth + 1);
    switch (type.type) {
      case 'TSStringKeyword':
      case 'TSTemplateLiteralType':
        return STRING;
      case 'TSNumberKeyword':
      case 'TSBigIntKeyword':
        return NUMBER;
      case 'TSBooleanKeyword':
        return BOOLEAN;
      case 'TSNullKeyword':
      case 'TSUndefinedKeyword':
      case 'TSVoidKeyword':
      case 'TSNeverKeyword':
        return NOTHING;
      case 'TSSymbolKeyword':
      case 'TSObjectKeyword':
        return OTHER;
      case 'TSLiteralType':
        if (t.isBooleanLiteral(type.literal)) return BOOLEAN;
        return t.isStringLiteral(type.literal) || t.isTemplateLiteral(type.literal) ? STRING : NUMBER;
      case 'TSParenthesizedType':
        return go(type.typeAnnotation);
      case 'TSOptionalType':
        return choice(go(type.typeAnnotation), NOTHING);
      case 'TSArrayType':
        return { is: 'list', of: go(type.elementType) };
      case 'TSTupleType': {
        const members = type.elementTypes.map((e) => (t.isTSNamedTupleMember(e) ? e.elementType : e));
        const of = choice(...members.map(go));
        return { is: 'list', of, ...(members.some((e) => t.isTSRestType(e) || t.isTSOptionalType(e)) ? {} : { places: members.map(go) }) };
      }
      case 'TSUnionType':
        return choice(...type.types.map(go));
      case 'TSFunctionType':
        return { is: 'function', gives: () => (type.typeAnnotation ? go(type.typeAnnotation.typeAnnotation) : UNKNOWN) };
      case 'TSTypeOperator':
        return type.operator === 'keyof' ? STRING : go(type.typeAnnotation);
      case 'TSIndexedAccessType': {
        const key = t.isTSLiteralType(type.indexType) && t.isStringLiteral(type.indexType.literal) ? type.indexType.literal.value : null;
        const from = go(type.objectType);
        if (key !== null) return this.member(from, key);
        const rest = parts(from).map((p) => (p.is === 'list' ? p.of : p.is === 'object' && p.members ? choice(...p.members.values()) : UNKNOWN));
        return choice(...rest);
      }
      case 'TSTypeQuery': {
        if (!t.isIdentifier(type.exprName)) return UNKNOWN;
        return this.named(type.exprName.name, file, depth);
      }
      case 'TSTypeLiteral':
      case 'TSIntersectionType':
      case 'TSMappedType':
        return this.object(typed, depth);
      case 'TSTypeReference':
        return this.reference(type, typed, depth);
      default:
        return UNKNOWN;
    }
  }

  private object(typed: Typed, depth: number): Shape {
    const { members, open } = membersOfType(typed, this.files);
    const out = new Map([...members].map(([name, m]): [string, Shape] => {
      const shape = m.type ? this.ofType(m.type, depth + 1) : UNKNOWN;
      return [name, m.optional ? choice(shape, NOTHING) : shape];
    }));
    const from = open.find((o) => o.from)?.from;
    return { is: 'object', members: out, ...(open.length ? { rest: from ? { is: 'unknown', from } : UNKNOWN } : {}) };
  }

  private reference(type: t.TSTypeReference, typed: Typed, depth: number): Shape {
    if (!t.isIdentifier(type.typeName)) return UNKNOWN;
    const name = type.typeName.name;
    const bound = typed.given?.get(name);
    if (bound) return this.ofType(bound, depth + 1);
    const args = (type.typeParameters ?? (type as { typeArguments?: t.TSTypeParameterInstantiation }).typeArguments)?.params ?? [];
    const arg = (i: number): Shape => (args[i] ? this.ofType({ ...typed, type: args[i] }, depth + 1) : UNKNOWN);
    const found = typeNamed(name, typed.file, this.files);
    if (found && 'node' in found) {
      if (t.isTSInterfaceDeclaration(found.node)) return this.object(typed, depth);
      const given = new Map((found.node.typeParameters?.params ?? []).map((p, i): [string, Typed] => [paramName(p), args[i] ? { ...typed, type: args[i] } : { type: p.default ?? t.tsUnknownKeyword(), file: found.file }]));
      return this.ofType({ type: found.node.typeAnnotation, file: found.file, given }, depth + 1);
    }
    if (found) {
      if (found.from === 'vue' && /^(?:Shallow)?Ref$|^ComputedRef$|^PropType$/.test(found.imported)) return arg(0);
      if ((found.from === 'vue' && found.imported === 'VNode') || (found.from === 'svelte' && found.imported === 'Snippet')) return MARKED;
      if (found.from === 'svelte/elements') return { is: 'object', members: null };
      return OTHER_PACKAGE_TYPES.has(found.imported) || found.from === 'svelte/store' || (found.from === 'vue' && /(?:HTML|SVG)Attributes$|^CSSProperties$/.test(found.imported)) ? (/Attributes$/.test(found.imported) ? { is: 'object', members: null } : OTHER) : { is: 'unknown', from: found.from };
    }
    switch (name) {
      case 'Array':
      case 'ReadonlyArray':
        return { is: 'list', of: arg(0) };
      case 'Set':
      case 'ReadonlySet':
        return { is: 'set', of: arg(0) };
      case 'Map':
      case 'ReadonlyMap':
        return { is: 'map', key: arg(0), of: arg(1) };
      case 'NonNullable':
        return present(arg(0));
      case 'Exclude':
      case 'Extract':
      case 'Awaited':
        return arg(0);
      case 'Record': {
        const known = this.object(typed, depth);
        return known.is === 'object' && known.members?.size ? known : { is: 'object', members: new Map(), rest: arg(1) };
      }
      case 'Partial':
      case 'Required':
      case 'Readonly': {
        const inner = arg(0);
        return inner.is === 'list' ? inner : this.object(typed, depth);
      }
      case 'Pick':
      case 'Omit':
        return this.object(typed, depth);
    }
    return OTHER_TYPES.test(name) ? OTHER : UNKNOWN;
  }

  /** What a name declared at the top of a file holds. */
  private named(name: string, file: string, depth: number): Shape {
    if (depth > 24) return UNKNOWN;
    const found = this.files.find(file, name);
    if (!found) return UNKNOWN;
    if (found.in === 'package') {
      if (CLASS_FUNCTIONS[found.from]?.has(found.imported)) return { is: 'function', gives: () => STRING };
      if (found.from === 'class-variance-authority' && found.imported === 'cva') return { is: 'function', gives: () => ({ is: 'function', gives: () => STRING }) };
      return found.from === '@lucide/vue' ? OTHER : { is: 'unknown', from: found.from };
    }
    if ('part' in found) return UNKNOWN;
    if (!('declared' in found)) return OTHER;
    const { node, file: where } = found.declared;
    if (t.isTSEnumDeclaration(node)) return { is: 'object', members: null };
    if (t.isFunctionDeclaration(node)) return this.func(node, { file: where, locals: new Map(), names: () => null }, depth);
    if (!t.isVariableDeclarator(node)) return OTHER;
    const typed = t.isIdentifier(node.id) && t.isTSTypeAnnotation(node.id.typeAnnotation) ? node.id.typeAnnotation.typeAnnotation : null;
    if (typed) return this.ofType({ type: typed, file: where }, depth + 1);
    return node.init ? this.read(node.init, { file: where, locals: new Map(), names: () => null }, depth + 1) : UNKNOWN;
  }

  /** The kind of a member of a value, optional or not. */
  member(object: Shape, key: string | null): Shape {
    return choice(
      ...parts(object).map((p): Shape => {
        switch (p.is) {
          case 'nothing':
            return NOTHING;
          case 'object': {
            const known = key === null ? null : p.members?.get(key);
            if (known) return known;
            if (key === null && p.members) return choice(...p.members.values(), ...(p.rest ? [p.rest] : []), ...(p.members.size || p.rest ? [] : [UNKNOWN]));
            return p.rest ?? UNKNOWN;
          }
          case 'list':
            return key === 'length' ? NUMBER : key !== null && p.places?.[Number(key)] ? p.places[Number(key)]! : key === null || /^\d+$/.test(key) ? choice(p.of, NOTHING) : UNKNOWN;
          case 'string':
            return key === 'length' ? NUMBER : key === null || /^\d+$/.test(key) ? choice(STRING, NOTHING) : UNKNOWN;
          case 'set':
          case 'map':
            return key === 'size' ? NUMBER : UNKNOWN;
          default:
            return UNKNOWN;
        }
      }),
    );
  }

  private func(node: t.Function, at: Here, depth: number): Shape {
    const declared = t.isTSTypeAnnotation(node.returnType) ? node.returnType.typeAnnotation : null;
    if (declared && !t.isTSTypePredicate(declared)) return { is: 'function', gives: () => this.ofType({ type: declared, file: at.file }, depth + 1) };
    return {
      is: 'function',
      gives: (args) => {
        if (depth > 24 || node.async || node.generator) return node.async ? OTHER : UNKNOWN;
        const locals = new Map(at.locals);
        node.params.forEach((p, i) => {
          const typed = (t.isIdentifier(p) || t.isObjectPattern(p) || t.isArrayPattern(p)) && t.isTSTypeAnnotation(p.typeAnnotation) ? this.ofType({ type: p.typeAnnotation.typeAnnotation, file: at.file }, depth + 1) : null;
          bind(p, typed ?? args[i] ?? UNKNOWN, locals, this);
        });
        const here = { ...at, locals };
        if (!t.isBlockStatement(node.body)) return this.read(node.body as t.Expression, here, depth + 1);
        const results: Shape[] = [];
        const ends = this.body(node.body.body, here, results, depth + 1);
        return choice(...results, ...(ends && results.length ? [] : [NOTHING]));
      },
    };
  }

  /** Collects what the return statements of a body give back; true when the body always ends with one. */
  private body(statements: t.Statement[], at: Here & { locals: Map<string, Shape> }, results: Shape[], depth: number): boolean {
    for (const s of statements) {
      if (t.isVariableDeclaration(s)) {
        for (const d of s.declarations) {
          const typed = t.isIdentifier(d.id) && t.isTSTypeAnnotation(d.id.typeAnnotation) ? this.ofType({ type: d.id.typeAnnotation.typeAnnotation, file: at.file }, depth) : null;
          bind(d.id, typed ?? (d.init ? this.read(d.init, at, depth) : UNKNOWN), at.locals, this);
        }
      } else if (t.isReturnStatement(s)) {
        results.push(s.argument ? this.read(s.argument, at, depth) : NOTHING);
        return true;
      } else if (t.isThrowStatement(s)) return true;
      else if (t.isIfStatement(s)) {
        const branch = (b: t.Statement): boolean => this.body(t.isBlockStatement(b) ? b.body : [b], { ...at, locals: new Map(at.locals) }, results, depth);
        const yes = branch(s.consequent);
        const no = s.alternate ? branch(s.alternate) : false;
        if (yes && no) return true;
      } else if (t.isBlockStatement(s)) {
        if (this.body(s.body, at, results, depth)) return true;
      } else if (t.isSwitchStatement(s)) {
        for (const c of s.cases) this.body(c.consequent, at, results, depth);
        if (s.cases.some((c) => !c.test) && s.cases.every((c) => !c.consequent.length || t.isReturnStatement(c.consequent.at(-1)))) return true;
      } else if (t.isLoop(s) || t.isTryStatement(s)) {
        t.traverseFast(s, (n) => {
          if (t.isReturnStatement(n)) results.push(UNKNOWN);
        });
      }
    }
    return false;
  }

  private read(node: t.Node, at: Here, depth: number): Shape {
    if (depth > 24) return UNKNOWN;
    const go = (n: t.Node): Shape => this.read(n, at, depth + 1);
    if (t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isTSTypeAssertion(node)) {
      const constant = t.isTSTypeReference(node.typeAnnotation) && t.isIdentifier(node.typeAnnotation.typeName, { name: 'const' });
      return constant || t.isTSSatisfiesExpression(node) ? go(node.expression) : this.ofType({ type: node.typeAnnotation, file: at.file }, depth + 1);
    }
    if (t.isTSNonNullExpression(node)) return present(go(node.expression));
    const n = unwrap(node);
    switch (n.type) {
      case 'StringLiteral':
      case 'TemplateLiteral':
        return STRING;
      case 'NumericLiteral':
      case 'BigIntLiteral':
      case 'UpdateExpression':
        return NUMBER;
      case 'BooleanLiteral':
        return BOOLEAN;
      case 'NullLiteral':
        return NOTHING;
      case 'RegExpLiteral':
      case 'ClassExpression':
        return OTHER;
      case 'Identifier': {
        if (n.name === 'undefined') return NOTHING;
        if (n.name === 'NaN' || n.name === 'Infinity') return NUMBER;
        return at.locals.get(n.name) ?? at.names(n.name) ?? this.named(n.name, at.file, depth + 1);
      }
      case 'ArrayExpression': {
        const items = n.elements.map((e): Shape => (!e ? NOTHING : t.isSpreadElement(e) ? itemOf(go(e.argument)) : go(e)));
        return { is: 'list', of: items.length ? choice(...items) : UNKNOWN };
      }
      case 'ObjectExpression': {
        const members = new Map<string, Shape>();
        let rest: Shape | undefined;
        for (const p of n.properties) {
          if (t.isSpreadElement(p)) {
            for (const inner of parts(go(p.argument))) {
              if (inner.is === 'object' && inner.members) for (const [k, v] of inner.members) members.set(k, v);
              if (inner.is !== 'object' || !inner.members || inner.rest) rest = inner.is === 'object' && inner.rest ? inner.rest : UNKNOWN;
            }
            continue;
          }
          const key = keyOf(p);
          const value = t.isObjectMethod(p) ? (p.kind === 'get' ? callShape(this.func(p, at, depth + 1), []) : this.func(p, at, depth + 1)) : go(p.value);
          if (key === null) rest = rest ? choice(rest, value) : value;
          else members.set(key, value);
        }
        return { is: 'object', members, ...(rest ? { rest } : {}) };
      }
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        return this.func(n, at, depth + 1);
      case 'ConditionalExpression':
        return choice(go(n.consequent), go(n.alternate));
      case 'LogicalExpression': {
        const left = go(n.left);
        const right = go(n.right);
        if (n.operator === '??') return choice(present(left), right);
        if (n.operator === '||') return choice(...parts(left).filter((p) => p.is !== 'nothing'), right);
        // `a && b`: b, or what a holds when it is falsy; a list, object or function never is
        return choice(...parts(left).filter((p) => !['list', 'set', 'map', 'object', 'function', 'markup', 'other'].includes(p.is)), right);
      }
      case 'BinaryExpression': {
        if (['==', '!=', '===', '!==', '<', '>', '<=', '>=', 'in', 'instanceof'].includes(n.operator)) return BOOLEAN;
        if (n.operator !== '+') return NUMBER;
        const [a, b] = [go(n.left), go(n.right)];
        return only(a, 'number', 'nothing', 'boolean') && only(b, 'number', 'nothing', 'boolean') ? NUMBER : a.is === 'string' || b.is === 'string' ? STRING : choice(STRING, NUMBER);
      }
      case 'UnaryExpression':
        return n.operator === '!' || n.operator === 'delete' ? BOOLEAN : n.operator === 'typeof' ? STRING : n.operator === 'void' ? NOTHING : NUMBER;
      case 'AssignmentExpression':
        return n.operator === '=' ? go(n.right) : UNKNOWN;
      case 'SequenceExpression':
        return go(n.expressions.at(-1)!);
      case 'NewExpression': {
        const name = t.isIdentifier(n.callee) ? n.callee.name : '';
        const typeArgs = (n.typeParameters ?? (n as { typeArguments?: t.TSTypeParameterInstantiation }).typeArguments) as t.TSTypeParameterInstantiation | null | undefined;
        const arg = (i: number): Shape | null => (typeArgs?.params[i] ? this.ofType({ type: typeArgs.params[i], file: at.file }, depth + 1) : null);
        const from = n.arguments[0] ? itemOf(go(n.arguments[0])) : UNKNOWN;
        if (name === 'Set') return { is: 'set', of: arg(0) ?? from };
        if (name === 'Map') return { is: 'map', key: arg(0) ?? itemOf(from), of: arg(1) ?? itemOf(from) };
        if (name === 'Array') return { is: 'list', of: arg(0) ?? UNKNOWN };
        return OTHER;
      }
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        return this.member(go(n.object), memberKey(n));
      case 'CallExpression':
      case 'OptionalCallExpression':
        return this.call(n, at, depth);
      case 'TaggedTemplateExpression':
        return t.isMemberExpression(n.tag) && t.isIdentifier(n.tag.object, { name: 'String' }) ? STRING : UNKNOWN;
      default:
        return UNKNOWN;
    }
  }

  private call(n: t.CallExpression | t.OptionalCallExpression, at: Here, depth: number): Shape {
    const args = n.arguments.map((a) => (t.isSpreadElement(a) ? UNKNOWN : this.read(a, at, depth + 1)));
    const callee = unwrap(n.callee as t.Expression);
    if (t.isIdentifier(callee)) {
      const known = at.locals.get(callee.name) ?? at.names(callee.name);
      if (known) return callShape(known, args);
      switch (callee.name) {
        case LATEST:
          return args[0] ?? UNKNOWN;
        case MARKUP:
          return MARKED;
        case CALLS.text:
        case CALLS.class:
        case 'String':
          return STRING;
        case 'Number':
        case 'parseInt':
        case 'parseFloat':
          return NUMBER;
        case 'Boolean':
        case 'isNaN':
        case 'isFinite':
        case CALLS.looseEqual:
          return BOOLEAN;
      }
      return callShape(this.named(callee.name, at.file, depth + 1), args);
    }
    if (isFunc(callee)) return callShape(this.read(callee, at, depth + 1), args);
    if (!isMember(callee)) return UNKNOWN;
    const method = memberKey(callee);
    if (method === null) return callShape(this.read(callee, at, depth + 1), args);
    if (t.isIdentifier(callee.object) && !at.locals.has(callee.object.name) && !at.names(callee.object.name)) {
      const known = ofGlobal(callee.object.name, method, args);
      if (known) return known;
    }
    const object = this.read(callee.object as t.Expression, at, depth + 1);
    return choice(...parts(object).map((o): Shape => (o.is === 'nothing' ? NOTHING : (this.method(o, method, args) ?? callShape(this.member(o, method), args)))));
  }

  private method(object: Shape, method: string, args: Shape[]): Shape | null {
    if (object.is === 'string') {
      if (method === 'split' || method === 'match') return method === 'match' ? choice({ is: 'list', of: STRING }, NOTHING) : { is: 'list', of: STRING };
      if (STRING_METHODS.has(method)) return STRING;
      return /^(?:indexOf|lastIndexOf|search|charCodeAt|codePointAt|localeCompare)$/.test(method) ? NUMBER : /^(?:includes|startsWith|endsWith)$/.test(method) ? BOOLEAN : null;
    }
    if (object.is === 'number') return NUMBER_TEXT.has(method) ? STRING : null;
    if (object.is === 'list') {
      const run = (extra: Shape[] = [object.of, NUMBER]): Shape => callShape(args[0] ?? UNKNOWN, extra);
      if (method === 'map') return { is: 'list', of: run() };
      if (method === 'flatMap') return { is: 'list', of: itemOf(run()) };
      if (method === 'flat') return { is: 'list', of: itemOf(object.of) };
      if (SAME_LIST.has(method)) return method === 'concat' ? { is: 'list', of: choice(object.of, ...args.map((a) => (a.is === 'list' ? a.of : a))) } : { is: 'list', of: object.of };
      if (method === 'join') return STRING;
      if (/^(?:find|findLast|at|pop|shift)$/.test(method)) return choice(object.of, NOTHING);
      if (/^(?:includes|some|every)$/.test(method)) return BOOLEAN;
      if (/^(?:indexOf|lastIndexOf|findIndex|findLastIndex|push|unshift)$/.test(method)) return NUMBER;
      if (method === 'reduce' || method === 'reduceRight') return args.length > 1 ? args[1]! : object.of;
      if (method === 'entries') return { is: 'list', of: { is: 'list', of: choice(NUMBER, object.of) } };
      if (method === 'values') return object;
      return method === 'forEach' ? NOTHING : null;
    }
    if (object.is === 'set' || object.is === 'map') {
      if (method === 'has' || method === 'delete') return BOOLEAN;
      if (method === 'get' && object.is === 'map') return choice(object.of, NOTHING);
      if (method === 'values') return { is: 'list', of: object.of };
      if (method === 'keys') return { is: 'list', of: object.is === 'map' ? object.key : object.of };
    }
    return null;
  }
}

interface Here {
  file: string;
  locals: ReadonlyMap<string, Shape>;
  names: NameShape;
}

function callShape(fn: Shape, args: Shape[]): Shape {
  return choice(...parts(fn).map((p): Shape => (p.is === 'function' ? p.gives(args) : p.is === 'nothing' ? NOTHING : p.is === 'unknown' || p.is === 'markup' ? p : UNKNOWN)));
}

/** What going through a value gives at each step. */
export function itemOf(shape: Shape): Shape {
  return choice(...parts(shape).map((p): Shape => (p.is === 'list' || p.is === 'set' ? p.of : p.is === 'map' ? { is: 'list', of: choice(p.key, p.of) } : p.is === 'string' ? STRING : p.is === 'nothing' ? NOTHING : UNKNOWN)));
}

function ofGlobal(object: string, method: string, args: Shape[]): Shape | null {
  const first = args[0] ?? UNKNOWN;
  if (object === 'Math') return NUMBER;
  if (object === 'JSON') return method === 'stringify' ? STRING : UNKNOWN;
  if (object === 'Date') return NUMBER;
  if (object === 'Number') return /^is/.test(method) ? BOOLEAN : NUMBER;
  if (object === 'String') return STRING;
  if (object === 'Array') {
    if (method === 'isArray') return BOOLEAN;
    if (method === 'of') return { is: 'list', of: choice(...args) };
    if (method === 'from') return { is: 'list', of: args[1] ? callShape(args[1], [itemOf(first), NUMBER]) : itemOf(first) };
  }
  if (object === 'Object') {
    const values = first.is === 'object' ? choice(...(first.members?.values() ?? []), ...(first.rest ? [first.rest] : first.members?.size ? [] : [UNKNOWN])) : UNKNOWN;
    if (method === 'keys') return { is: 'list', of: STRING };
    if (method === 'values') return { is: 'list', of: values };
    if (method === 'entries') return { is: 'list', of: { is: 'list', of: choice(STRING, values) } };
    if (method === 'fromEntries') return { is: 'object', members: null };
  }
  return null;
}

/** Gives the names of a pattern the shapes the value has for them. */
export function bind(pattern: t.Node, shape: Shape, into: Map<string, Shape>, shapes: Shapes): void {
  switch (pattern.type) {
    case 'Identifier':
      into.set(pattern.name, shape);
      return;
    case 'AssignmentPattern':
      return bind(pattern.left, choice(present(shape), shapes.of(pattern.right)), into, shapes);
    case 'ArrayPattern':
      pattern.elements.forEach((e, i) => {
        const places = shape.is === 'list' ? shape.places : undefined;
        if (e) bind(e, t.isRestElement(e) ? (shape.is === 'list' ? { is: 'list', of: shape.of } : shape) : (places?.[i] ?? itemOf(shape)), into, shapes);
      });
      return;
    case 'RestElement':
      return bind(pattern.argument, shape.is === 'list' ? shape : UNKNOWN, into, shapes);
    case 'ObjectPattern':
      for (const p of pattern.properties) {
        if (t.isRestElement(p)) bind(p.argument, { is: 'object', members: null }, into, shapes);
        else bind(p.value, shapes.member(shape, keyOf(p)), into, shapes);
      }
  }
}
