import * as t from '@babel/types';
import { capitalize } from '../../form/live/attributes.js';
import { id, isMember, property, standsAt, statement } from '../../form/live/tree.js';
import { isPure } from '../../form/live/values.js';
import { allNames, copy, freeNames, freshName, renameInner } from '../../form/rename.js';
import { childrenOf, inScope, namesOf, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import { usesRunes } from './names.js';

/**
 * A class with runes in its fields is what Svelte 5 code keeps state in outside a component:
 *
 *     class Counter {
 *       count = $state(0);
 *       double = $derived(this.count * 2);
 *       constructor(start) { this.count = start; }
 *       add = () => { this.count += 1; };
 *     }
 *
 * One made while a component is set up lives as long as that component, so it is the same as a function with runes that
 * hands out what is public. It is written as that function first, and everything after reads only functions:
 *
 *     function Counter(start) {
 *       let count = $state(start);
 *       const double = $derived(count * 2);
 *       const add = () => { count += 1; };
 *       return { get count() { return count; }, get double() { return double; }, add };
 *     }
 *
 * What a function cannot say (a class above it, `this` handed on whole, static members) keeps it a class, with the reason.
 */
export type AsFunction = { fn: t.FunctionDeclaration } | { why: string };

/** What the other code of the project does with a class and what it makes. */
export interface Outside {
  /** whether code outside the class gives a member of that name a new value (`counter.count = 1`, `bind:value={form.name}`) */
  sets(member: string): boolean;
}

/** Told of the nodes that the function has other nodes for. */
type Took = (...nodes: (t.Node | null | undefined)[]) => void;

type Method = t.ClassMethod | t.ClassPrivateMethod;
type Field = t.ClassProperty | t.ClassPrivateProperty;

class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why);
};

interface Member {
  /** `count`, or `#count` for a private one (its nodes are given that name first) */
  key: string;
  /** the name it has inside the function */
  local: string;
  public: boolean;
  field: Field | null;
  /** the value it starts with, once the constructor has been looked at */
  value: t.Expression | null;
  method: Method | null;
  get: Method | null;
  set: Method | null;
  /** something inside the class gives it a new value, or reads an accessor through `this` */
  assigned: boolean;
  asked: boolean;
}

export function classAsFunction(written: t.ClassDeclaration, outside: Outside, took: Took = () => undefined): AsFunction {
  try {
    return { fn: new ClassReader(copy(written), outside, took).read(written) };
  } catch (e) {
    if (e instanceof Refused) return { why: e.message };
    throw e;
  }
}

class ClassReader {
  private readonly members = new Map<string, Member>();
  private readonly taken: Set<string>;
  private maker: t.ClassMethod | null = null;

  constructor(
    private readonly cls: t.ClassDeclaration,
    private readonly outside: Outside,
    private readonly took: Took,
  ) {
    // `#count` is no name the code around it could mean
    t.traverseFast(cls, (n) => void (t.isPrivateName(n) && (n.id.name = `#${n.id.name}`)));
    this.taken = new Set([...freeNames(cls), ...(cls.id ? [cls.id.name] : [])]);
  }

  read(at: t.ClassDeclaration): t.FunctionDeclaration {
    const { cls, took } = this;
    if (!cls.id) return refuse('it has no name');
    if (cls.superClass) return refuse('it extends another class');
    if (cls.decorators?.length) return refuse('it has a decorator');
    took(cls, cls.body);
    cls.body.body.forEach((m) => this.member(m));
    for (const m of this.members.values()) m.local = this.localName(m.field || m.method ? m.key : `get ${m.key}`);
    this.apart();

    const { params, before, after } = this.constructed();
    const fields = [...this.members.values()].filter((m) => m.field);
    const isLater = (m: Member): boolean => isDerived(m.value) || isFunctionValue(m.value);
    const first = fields.filter((m) => !isLater(m) && !before.includes(m));
    // a field that is worked out at once sees the ones above it, and nothing the constructor gives
    for (const [i, m] of first.entries()) this.onlySees(m.value, new Set(first.slice(0, i).map((x) => x.key)));
    for (const [i, m] of before.entries()) this.onlySees(isLater(m) ? null : m.value, new Set([...first, ...before.slice(0, i)].map((x) => x.key)));
    const later = fields.filter((m) => isLater(m) && !before.includes(m));
    const order = [...first, ...before.filter((m) => !isLater(m)), ...later.filter((m) => isDerived(m.value)), ...before.filter(isLater), ...later.filter((m) => !isDerived(m.value))];

    for (const m of order) if (m.value) m.value = this.inside(m.value);
    const rest = after.map((s) => this.inside(s));
    const methods = [...this.members.values()].flatMap((m) => {
      for (const one of [m.method, m.get, m.set]) if (one) one.body = this.inside(one.body);
      return m.method ? [m] : [];
    });
    const body: t.Statement[] = [
      ...order.map((m) => this.declared(m)),
      ...methods.map((m) => standsAt(functionOf(m.local, m.method!), m.method)),
      ...this.accessors(),
      ...rest,
      t.returnStatement(this.handedOut()),
    ];
    const fn = standsAt(t.functionDeclaration(id(cls.id.name, cls.id), params, t.blockStatement(body)), at);
    fn.typeParameters = cls.typeParameters ?? null;
    return fn;
  }

  private member(m: t.ClassBody['body'][number]): void {
    const { took } = this;
    if (t.isTSDeclareMethod(m) || t.isTSIndexSignature(m)) return;
    if (t.isStaticBlock(m) || ('static' in m && m.static)) return refuse('it has static members');
    if (t.isClassAccessorProperty(m)) return refuse('it has an accessor field');
    if ('decorators' in m && m.decorators?.length) return refuse('a member has a decorator');
    if ('declare' in m && m.declare) return;
    if (t.isClassMethod(m) && m.kind === 'constructor') {
      if (m.params.some((x) => t.isTSParameterProperty(x))) return refuse('its constructor declares fields in its parameters');
      took(m, m.key, m.body);
      this.maker = m;
      return;
    }
    const isPrivate = t.isPrivateName(m.key);
    const name = t.isPrivateName(m.key) ? m.key.id.name : 'computed' in m && m.computed ? null : t.isIdentifier(m.key) ? m.key.name : null;
    if (name === null) return refuse('a member has a name that is worked out');
    took(m, m.key, t.isPrivateName(m.key) ? m.key.id : null);
    const key = name;
    const known = this.members.get(key);
    const hidden = isPrivate || ('accessibility' in m && (m.accessibility === 'private' || m.accessibility === 'protected'));
    const made: Member = known ?? { key, local: '', public: !hidden, field: null, value: null, method: null, get: null, set: null, assigned: false, asked: false };
    this.members.set(key, made);
    if (t.isClassProperty(m) || t.isClassPrivateProperty(m)) {
      made.field = m;
      made.value = m.value ?? null;
    } else if (m.kind === 'get') made.get = m;
    else if (m.kind === 'set') made.set = m;
    else made.method = m;
    if (!t.isClassProperty(m) && !t.isClassPrivateProperty(m)) took(m.body);
  }

  /** The name a member has inside: its own, and `getTotal` for one that is only worked out when it is read. */
  private localName(key: string): string {
    const base = key.startsWith('get ') ? `get${capitalize(key.slice(4).replace(/^#/, ''))}` : key.replace(/^#/, '');
    const name = freshName(t.isValidIdentifier(base) ? base : `own${capitalize(base)}`, this.taken);
    this.taken.add(name);
    return name;
  }

  /** `setName(name) { this.name = name }`: names inside step aside for the ones the members have now. */
  private apart(): void {
    const code = [...this.members.values()].flatMap((m) => [m.method, m.get, m.set].filter((x) => x !== null));
    const locals = [...this.members.values()].map((m) => m.local);
    const other = (name: string, within: t.Node, params: t.Node[]): string => {
      const isParam = params.some((p) => namesOf(p).includes(name));
      return freshName(isParam ? `next${capitalize(name)}` : `${name}Now`, new Set([...this.taken, ...allNames(within)]));
    };
    for (const name of locals) {
      for (const m of code) {
        const fn = t.functionExpression(null, m.params as t.FunctionExpression['params'], m.body);
        if (declares(fn, name)) renameInner(fn, name, other(name, fn, m.params));
      }
      for (const m of this.members.values()) {
        if (!m.value || !declares(m.value, name)) continue;
        const value = unwrap(m.value);
        m.value = renameInner(t.expressionStatement(m.value), name, other(name, m.value, t.isFunction(value) ? value.params : [])).expression;
      }
      const { maker } = this;
      if (!maker) continue;
      const fn = t.functionExpression(null, maker.params as t.FunctionExpression['params'], maker.body);
      if (!declares(fn, name)) continue;
      // these stand beside the members in the function
      const start = freshName(`initial${capitalize(name)}`, this.taken);
      this.taken.add(start);
      renameInner(fn, name, start);
    }
  }

  /**
   * What the constructor does: a field it gives a value first starts with that value, and what is left runs once the
   * fields are there.
   */
  private constructed(): { params: t.FunctionDeclaration['params']; before: Member[]; after: t.Statement[] } {
    const { maker, took } = this;
    if (!maker) return { params: [], before: [], after: [] };
    const before: Member[] = [];
    const after: t.Statement[] = [];
    for (const s of maker.body.body) {
      const set = t.isExpressionStatement(s) && t.isAssignmentExpression(s.expression, { operator: '=' }) ? s.expression : null;
      const key = set ? keyOnThis(set.left) : null;
      const m = key === null ? undefined : this.members.get(key);
      const start = m?.field && !before.includes(m) && !after.length ? startOf(m, set!.right) : null;
      if (start) {
        const left = set!.left as t.MemberExpression;
        took(s, set, left, left.object, left.property, t.isPrivateName(left.property) ? left.property.id : null);
        if (m!.value !== start.value) dropped(m!.value, start.value, took);
        m!.value = start.value;
        before.push(m!);
      } else after.push(s);
    }
    if (after.some((s) => holds(s, (n) => t.isReturnStatement(n)))) refuse('its constructor returns early');
    return { params: maker.params as t.FunctionDeclaration['params'], before, after };
  }

  private onlySees(value: t.Expression | null, known: ReadonlySet<string>): void {
    if (!value) return;
    const visit = (n: t.Node): void => {
      // a function runs later, when every field is there
      if (t.isFunction(n)) return;
      const key = keyOnThis(n);
      const m = key === null ? undefined : this.members.get(key);
      if (m && !known.has(key!)) refuse(`a field is worked out from ${key}, which has no value yet at that point`);
      childrenOf(n).forEach(visit);
    };
    visit(value);
  }

  /** Puts the names of the function where the class has `this.name`. */
  private inside<N extends t.Node>(root: N): N {
    const { took, members } = this;
    const visit = (node: t.Node, parent: t.Node | null, place: string): t.Node => {
      if (parent && ((t.isFunction(node) && !t.isArrowFunctionExpression(node)) || t.isClass(node))) {
        if (holds(node, (n) => t.isThisExpression(n))) refuse('a function inside it has a `this` of its own');
        return node;
      }
      if (t.isThisExpression(node)) return refuse('`this` is handed on as a whole');
      if (t.isSuper(node)) return refuse('it calls the class above it');
      const key = keyOnThis(node);
      if (key !== null) {
        const member = node as t.MemberExpression;
        const m = members.get(key) ?? refuse(`${key} is no member that is written in it`);
        took(member, member.object, member.property, t.isPrivateName(member.property) ? member.property.id : null);
        const isTarget = (t.isAssignmentExpression(parent) && place === 'left') || t.isUpdateExpression(parent) || (t.isLVal(parent) && t.isPattern(parent)) || t.isRestElement(parent) || (t.isUnaryExpression(parent, { operator: 'delete' }) && place === 'argument');
        const isCalled = (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && place === 'callee';
        if (m.method) return isCalled ? id(m.local, node) : refuse(`the method ${key} is handed on without the object it belongs to`);
        if (m.field) {
          if (isTarget) m.assigned = true;
          return id(m.local, node);
        }
        if (isTarget || !m.get) return refuse(`${key} is set through its accessor from inside`);
        m.asked = true;
        return standsAt(t.callExpression(id(m.local, node), []), node);
      }
      for (const field of t.VISITOR_KEYS[node.type] ?? []) {
        const inner = (node as unknown as Record<string, unknown>)[field];
        const put = (value: unknown): void => void ((node as unknown as Record<string, unknown>)[field] = value);
        if (Array.isArray(inner)) put(inner.map((x: t.Node | null) => x && visit(x, node, field)));
        else if (inner && typeof inner === 'object' && 'type' in inner) put(visit(inner as t.Node, node, field));
      }
      if (t.isObjectProperty(node) && node.shorthand && !(t.isIdentifier(node.value) && t.isIdentifier(node.key, { name: node.value.name }))) node.shorthand = false;
      return node;
    };
    // the function that is a method, or the value of a field, has the `this` of the object
    return visit(root, null, '') as N;
  }

  private declared(m: Member): t.Statement {
    const field = m.field!;
    const name = id(m.local, field.key);
    const type = 'typeAnnotation' in field ? field.typeAnnotation : null;
    if (t.isTSTypeAnnotation(type)) name.typeAnnotation = type;
    const set = m.assigned || (m.public && this.outside.sets(m.key));
    const isFixed = m.value !== null && !set;
    return standsAt(t.variableDeclaration(isFixed ? 'const' : 'let', [standsAt(t.variableDeclarator(name, m.value), field)]), field);
  }

  /** An accessor that the class itself reads too is a function of its own. */
  private accessors(): t.Statement[] {
    return [...this.members.values()].flatMap((m) => (m.get && m.asked ? [standsAt(functionOf(m.local, copy(m.get)), m.get)] : []));
  }

  private handedOut(): t.ObjectExpression {
    const out: (t.ObjectProperty | t.ObjectMethod)[] = [];
    for (const m of this.members.values()) {
      if (!m.public) continue;
      const at = m.field ?? m.method ?? m.get ?? m.set;
      const key = (): t.Identifier => id(m.key, at);
      const get = (body: t.BlockStatement): void => void out.push(standsAt(t.objectMethod('get', key(), [], body), at));
      const set = (params: t.ObjectMethod['params'], body: t.BlockStatement): void => void out.push(standsAt(t.objectMethod('set', key(), params, body), at));
      if (m.field) {
        const setHere = this.outside.sets(m.key);
        if (!isRune(m.value) && !m.assigned && !setHere) {
          out.push(property(m.key, id(m.local)));
          continue;
        }
        get(t.blockStatement([t.returnStatement(id(m.local))]));
        const value = freshName('value', new Set([m.local]));
        if (setHere) set([id(value)], t.blockStatement([statement(t.assignmentExpression('=', id(m.local), id(value)))]));
      } else if (m.method) out.push(property(m.key, id(m.local)));
      else {
        if (m.get) get(m.asked ? t.blockStatement([t.returnStatement(t.callExpression(id(m.local), []))]) : m.get.body);
        if (m.set) set(m.set.params as t.ObjectMethod['params'], m.set.body);
      }
    }
    return t.objectExpression(out);
  }
}

function functionOf(name: string, m: Method): t.FunctionDeclaration {
  const fn = t.functionDeclaration(id(name, m.key), m.params as t.FunctionDeclaration['params'], m.body, m.generator ?? false, m.async ?? false);
  fn.returnType = m.returnType ?? null;
  fn.typeParameters = m.typeParameters ?? null;
  return fn;
}

/** `this.count`, `this.#count`: the member it names. */
function keyOnThis(node: t.Node): string | null {
  if (!isMember(node) || !t.isThisExpression(node.object)) return null;
  if (t.isPrivateName(node.property)) return node.property.id.name;
  return !node.computed && t.isIdentifier(node.property) ? node.property.name : null;
}

const runeOf = (value: t.Node | null): string | null => {
  const n = value && unwrap(value);
  if (!t.isCallExpression(n)) return null;
  const { callee } = n;
  if (t.isIdentifier(callee)) return callee.name.startsWith('$') ? callee.name : null;
  return t.isMemberExpression(callee) && t.isIdentifier(callee.object) && callee.object.name.startsWith('$') && t.isIdentifier(callee.property) ? `${callee.object.name}.${callee.property.name}` : null;
};
const isRune = (value: t.Node | null): boolean => runeOf(value) !== null;
const isDerived = (value: t.Node | null): boolean => /^\$derived/.test(runeOf(value) ?? '');
const isFunctionValue = (value: t.Node | null): boolean => value !== null && (t.isArrowFunctionExpression(unwrap(value)) || t.isFunctionExpression(unwrap(value)));

/** The value a field starts with when the constructor gives it one: `$state(0)` and `this.count = start` are `$state(start)`. */
function startOf(m: Member, given: t.Expression): { value: t.Expression } | null {
  const before = m.value && unwrap(m.value);
  if (isRune(given)) return before ? null : { value: given };
  if (!before) return { value: given };
  if (!isRune(before)) return isPure(before) ? { value: given } : null;
  if (!/^\$state(?:\.raw)?$/.test(runeOf(before)!)) return null;
  const call = before as t.CallExpression;
  const [first] = call.arguments;
  if (first && !(t.isExpression(first) && isPure(first))) return null;
  const made = copy(call);
  made.arguments = [given];
  return { value: made };
}

/** What a field was going to start with, and never does. */
function dropped(before: t.Node | null, now: t.Node, took: Took): void {
  const kept = new Set<string>();
  t.traverseFast(now, (n) => void kept.add(`${n.type} ${n.start}`));
  if (before) t.traverseFast(before, (n) => void (!kept.has(`${n.type} ${n.start}`) && took(n)));
}

function holds(node: t.Node, is: (n: t.Node) => boolean): boolean {
  let found = false;
  t.traverseFast(node, (n) => void (found ||= is(n)));
  return found;
}

/** Whether something inside a piece of code declares this name: a parameter, a variable. */
function declares(node: t.Node, name: string): boolean {
  let found = false;
  walkCode(node, { name: (n, place) => void (found ||= n.name === name && place.role === 'declare' && inScope(place.scope, name)) });
  return found;
}

/** The statements of a file with its classes that keep state written as functions, and a type where one is used as a type. */
export function withoutClasses(statements: t.Statement[], texts: () => Iterable<string>, took?: Took): t.Statement[] {
  return statements.flatMap((s): t.Statement[] => {
    const inner = (t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s)) && s.declaration ? s.declaration : s;
    if (!t.isClassDeclaration(inner) || !inner.id || !usesRunes(inner)) return [s];
    const made = asFunction(inner, texts, took);
    if ('why' in made) return [s];
    const { name } = inner.id;
    const around = (d: t.FunctionDeclaration): t.Statement => (inner === s ? d : ({ ...s, declaration: d } as t.Statement));
    const asType = new RegExp(`(?:[:<|&,(]|=>|\\bas|\\bkeyof)\\s*${name}\\b(?!\\s*[(:])`);
    if (![...texts()].some((x) => asType.test(x))) return [around(made.fn)];
    // the type of what the class made is the type of what the function gives
    const alias = t.tsTypeAliasDeclaration(id(name), null, t.tsTypeReference(id('ReturnType'), t.tsTypeParameterInstantiation([t.tsTypeQuery(id(name))])));
    return [around(made.fn), t.isExportNamedDeclaration(s) ? t.exportNamedDeclaration(alias) : alias];
  });
}

/** A class of a file as a function, told by what the files of the project do with it. */
export function asFunction(cls: t.ClassDeclaration, texts: () => Iterable<string>, took?: Took): AsFunction {
  const all = [...texts()];
  const { name } = cls.id!;
  if (all.some((x) => new RegExp(`\\b(?:instanceof|extends)\\s+${name}\\b`).test(x))) return { why: 'other code asks whether something is of this class, or builds on it' };
  const sets = (member: string): boolean => {
    const at = `(?<!\\bthis)(?:\\?\\.|\\.)${member}\\b`;
    const set = new RegExp(`${at}\\s*(?:(?:[-+*/%&|^]|\\*\\*|<<|>>>?|&&|\\|\\||\\?\\?)?=(?![=>])|\\+\\+|--)|(?:\\+\\+|--)[\\w$.]*${at}|\\bbind:[\\w:-]+=["']?\\{[^}]*${at}\\s*\\}`);
    return all.some((x) => set.test(x));
  };
  return classAsFunction(cls, { sets }, took);
}
