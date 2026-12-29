import type { DirectiveNode, TemplateChildNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { childrenOf, unwrap } from '../../form/scope.js';
import { contextOf } from './contexts.js';
import type { Files } from './files.js';
import { Markup } from './markup.js';
import { parseTemplateStatements } from '../../form/live/script.js';
import { parseVueFile } from './parse.js';
import { Report } from './report.js';
import { refBindings } from './template-refs.js';
import { functionsOf, id, isMember, keyOf, member, memberKey } from '../../form/live/tree.js';
import { chainOf as chainOfUse } from '../../form/live/uses.js';
import { Uses, type Use } from './uses.js';

/**
 * What code does with a ref that belongs to other code: a composable with one it was given, a caller with one a
 * composable gave back, a component with one another provides. In Vue the ref itself goes around. The form hands on the
 * value, so its owner has to know two things: whether someone writes it, and then a function that sets it goes with it;
 * and for a ref that holds an element, whether someone follows it (reads it where Vue runs the code again when it
 * changes), and then it has to be state and not a box. One found too many costs a function nobody calls or a drawing more,
 * so this looks at names alone.
 *
 * Both are sets of members, `open` for `menu.open`, and `''` for a value that is the ref itself.
 */
export interface Done {
  written: ReadonlySet<string>;
  followed: ReadonlySet<string>;
}

/** What callers do with what a composable gives back. */
export interface ByCallers extends Done {
  byFile: ReadonlyMap<string, Done>;
  /** whether every call gives its result to a name, or drops it, so that the result can become a pair */
  named: boolean;
}

/** A name for something of another's: the whole of it (null), or one member. */
interface Local {
  member: string | null;
}

/** Any member: said of code this does not look into. */
const EVERY = '*';
const NOTHING: Done = { written: new Set(), followed: new Set() };

export const has = (members: ReadonlySet<string>, key: string): boolean => members.has(key) || members.has(EVERY);

/** The code of one component or function, with every use of its names. */
interface Body {
  uses: Uses;
  /** the function's name; null for the setup of a component */
  name: string | null;
  fn: t.Function | null;
  /** the refs its template fills with elements (`ref="panel"`, `:ref="menu.trigger"`) */
  fills: t.Expression[];
}

export class Elsewhere {
  private readonly callers = new Map<string, ByCallers>();
  private readonly contexts = new Map<string, Done>();
  private readonly given = new Map<string, Done>();
  private readonly bodies = new Map<string, Body[]>();

  constructor(
    private readonly files: Files,
    /** the function of Vue a callee names in a file */
    private readonly vue: (file: string, callee: t.Node) => string | null,
    /** the refs a composable writes in what it is given for a parameter; null for a function that is no composable */
    private readonly sets: (file: string, name: string, index: number) => Iterable<string> | null,
    /** the refs to elements that some code gives as state, under a context or for a parameter */
    private readonly asState: (to: { context: string } | { file: string; name: string; index: number }) => ReadonlySet<string>,
  ) {}

  /** Drops what was found while not everything was known. */
  forget(): void {
    this.callers.clear();
    this.contexts.clear();
    this.given.clear();
  }

  /** What the code that calls a composable does with the refs it gives back. */
  byCallers(file: string, name: string): ByCallers {
    const key = `${file} ${name}`;
    const known = this.callers.get(key);
    if (known) return known;
    // while this is looked for, a result handed on in a circle adds nothing
    this.callers.set(key, { ...NOTHING, byFile: new Map(), named: false });
    const declared = this.declared(file, name);
    const byFile = new Map<string, Done>();
    let named = declared !== null;
    for (const path of declared ? this.files.paths : []) {
      if (!this.files.text(path)!.includes(name)) continue;
      // what the composable does with names of its own is not a caller's doing, in its own file too
      const found = this.done(path, (n) => this.isOf(n, path, (node) => node === declared), declared!);
      if (!found) continue;
      if (!found.named) named = false;
      byFile.set(path, found);
    }
    const all = { ...union([...byFile.values()]), byFile, named };
    this.callers.set(key, all);
    return all;
  }

  /**
   * What is done with the refs of a context by code that takes it: straight from `inject`, or from a function that hands
   * on what `inject` gave (`useTabs()`).
   */
  underContext(name: string): Done {
    const known = this.contexts.get(name);
    if (known) return known;
    this.contexts.set(name, NOTHING);
    const giving = new Set<t.Node>();
    const takes = (file: string) => (n: t.CallExpression): boolean => {
      const [key] = n.arguments;
      if (this.vue(file, n.callee) === 'inject') return t.isExpression(key) && contextOf(key, { files: this.files, file })?.name === name;
      return this.isOf(n, file, (node) => giving.has(node));
    };
    for (let before = -1; before !== giving.size; ) {
      before = giving.size;
      for (const file of this.files.paths) {
        for (const s of this.files.statements(file)) {
          const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
          for (const node of t.isFunctionDeclaration(inner) ? [inner] : t.isVariableDeclaration(inner) ? inner.declarations.filter((d) => t.isFunction(d.init && unwrap(d.init))) : []) {
            if (!giving.has(node) && holdsCall(node, takes(file))) giving.add(node);
          }
        }
      }
    }
    // a component written with options takes a context by its text, and nothing here looks at what it does then
    const unseen = this.files.paths.some((file) => /\binject\s*:/.test(this.files.text(file)!)) ? [{ written: new Set<string>(), followed: new Set([EVERY]) }] : [];
    const found = union([...this.files.paths.flatMap((file) => this.done(file, takes(file)) ?? []), ...unseen]);
    this.contexts.set(name, found);
    return found;
  }

  /** What the function called does with one of its arguments; for `provide`, whoever takes the value. */
  handedTo(file: string, call: t.CallExpression, index: number): Done {
    const [key] = call.arguments;
    if (this.vue(file, call.callee) === 'provide') {
      const context = index === 1 && t.isExpression(key) ? contextOf(key, { files: this.files, file }) : null;
      return context ? union([this.underContext(context.name), { written: new Set(), followed: this.asState({ context: context.name }) }]) : NOTHING;
    }
    const found = t.isIdentifier(call.callee) ? this.files.find(file, call.callee.name) : null;
    if (!t.isIdentifier(call.callee) || found?.in !== 'files' || !('declared' in found)) return NOTHING;
    const written = this.sets(file, call.callee.name, index);
    if (!written) return NOTHING;
    const name = nameOf(found.declared.node) ?? call.callee.name;
    const { file: where } = found.declared;
    // every call has to give an element in the same way, so one that is state here makes the others state too
    return union([{ written: new Set(written), followed: this.asState({ file: where, name, index }) }, this.byParameter(where, name, index)]);
  }

  /** What a composable follows of what it is given for a parameter. */
  byParameter(file: string, name: string, index: number): Done {
    const key = `${file} ${name} ${index}`;
    const known = this.given.get(key);
    if (known) return known;
    this.given.set(key, NOTHING);
    const followed = new Set<string>();
    for (const body of this.bodiesOf(file)) {
      const param = body.name === name ? body.fn?.params[index] : null;
      const target = t.isAssignmentPattern(param) ? param.left : param;
      if (!target) continue;
      this.follow(file, body, new Map(namesTaken(target).map(([local, member]) => [local, { member }])), followed);
    }
    const found: Done = { written: new Set(), followed };
    this.given.set(key, found);
    return found;
  }

  /**
   * Whether a ref is followed: here, by code it is given to as an argument or under a context, or, for a composable, by
   * code that calls it. `within`: the member it is, for a ref kept in an object of that name.
   */
  isFollowed(file: string, uses: Uses, name: string, returned: string | null, within: string | null = null, depth = 0): boolean {
    if (depth > 4) return true;
    return uses.of(name).some((u) => {
      const { keys, to } = whereTo(u);
      if (within !== null && keys.length && keys[0] !== within) return false;
      if (u.tracked) return true;
      const whole = within !== null && !keys.length;
      if (!to || (!whole && keys.length > (within === null ? 0 : 1))) return false;
      // an object with the ref in it, put in another one: too far in to look for
      if (to.deep || (whole && to.key !== '')) return true;
      const key = whole ? within : to.key;
      if (to.is === 'call') return has(this.handedTo(file, to.call, to.index).followed, key);
      if (to.is === 'return') return returned !== null && !u.later && has(this.byCallers(file, returned).followed, key);
      return namesTaken(to.target).some(([local, taken]) => (taken === null || taken === key) && this.isFollowed(file, uses, local, returned, taken === null && key ? key : null, depth + 1));
    });
  }

  private declared(file: string, name: string): t.Node | null {
    const found = this.files.find(file, name);
    return found?.in === 'files' && 'declared' in found ? found.declared.node : null;
  }

  /** Whether a call is of one of these functions of the files. */
  private isOf(n: t.CallExpression, file: string, is: (declared: t.Node) => boolean): boolean {
    const declared = t.isIdentifier(n.callee) ? this.declared(file, n.callee.name) : null;
    return declared !== null && is(declared);
  }

  /** What one file does with what some calls in it give; null when there is no such call. */
  private done(file: string, isSource: (n: t.CallExpression) => boolean, except?: t.Node): (Done & { named: boolean }) | null {
    const { files } = this;
    const calls = (n: t.Node | null | undefined): boolean => t.isCallExpression(n) && isSource(n);
    const locals = new Map<string, Local>();
    let given = 0;
    let found = 0;
    for (const s of files.statements(file)) {
      t.traverseFast(s, (n) => {
        if (calls(n)) found++;
        if (t.isExpressionStatement(n) && calls(unwrap(n.expression))) given++;
        if (!t.isVariableDeclarator(n) || !n.init || !calls(unwrap(n.init))) return;
        if (t.isIdentifier(n.id)) given++;
        for (const [local, member] of namesTaken(n.id)) locals.set(local, { member });
      });
    }
    if (!found) return null;
    const written = new Set<string>();
    const followed = new Set<string>();
    for (const s of files.statements(file)) writesIn(s, (target) => noteWrite(target, false, locals, written), except);
    if (file.endsWith('.vue')) templateWrites(files.text(file)!, file, (target) => noteWrite(target, true, locals, written));
    // Vue puts an element in a ref the template names
    for (const { fills } of this.bodiesOf(file)) for (const node of fills) noteWrite(member(node, 'value'), false, locals, written);
    const bodies = this.bodiesOf(file).filter((b) => b.fn === null || (b.fn !== except && !(t.isVariableDeclarator(except) && except.init && unwrap(except.init) === b.fn)));
    for (const body of bodies) this.follow(file, body, locals, followed, written);
    // the setup of a component written as an object: what it gives its template or draws itself is not looked at
    if (files.statements(file).some((s) => t.isExportDefaultDeclaration(s) && holdsCall(s, isSource))) followed.add(EVERY);
    return { written, followed, named: found <= given };
  }

  /** Adds what one body does with names of another's things, by itself and through what it hands them to. */
  private follow(file: string, body: Body, locals: ReadonlyMap<string, Local>, followed: Set<string>, written?: Set<string>, depth = 0): void {
    for (const [name, { member }] of locals) {
      for (const u of body.uses.of(name)) {
        const { keys, to } = whereTo(u);
        const path = member === null ? keys : [member, ...keys];
        const key = path[0] === undefined || path[0] === 'value' ? '' : path[0];
        if (u.tracked && key !== null) followed.add(key);
        if (!to || path.length > 1 || path[0] === null) continue;
        if (to.is === 'name') {
          // `const { trigger } = menu`: the same under other names
          const named = namesTaken(to.target).filter(([local]) => local !== name).map(([local, taken]): [string, Local] => [local, { member: path[0] ?? taken }]);
          if (depth < 4 && to.key === '') this.follow(file, body, new Map(named), followed, written, depth + 1);
          else named.forEach(() => followed.add(path[0] ?? EVERY));
          continue;
        }
        const beyond = to.is === 'call' ? this.handedTo(file, to.call, to.index) : to.is === 'return' && body.name !== null && !u.later ? this.byCallers(file, body.name) : NOTHING;
        for (const [from, into] of [[beyond.followed, followed], [beyond.written, written]] as const) {
          if (!into) continue;
          if (to.deep && from.size) into.add(path[0] ?? EVERY);
          else if (path.length === 1 || to.key !== '') has(from, to.key) && into.add(path[0] ?? '');
          // the whole of it is handed on: its members are done with there, or the ref it is
          else from.forEach((k) => into.add(k));
        }
      }
    }
  }

  private bodiesOf(file: string): Body[] {
    const known = this.bodies.get(file);
    if (known) return known;
    const vue = (callee: t.Node): string | null => this.vue(file, callee);
    const made: Body[] = functionsOf(this.files.statements(file)).map(([name, fn]) => ({ name, fn, fills: [], uses: new Uses(t.isBlockStatement(fn.body) ? fn.body.body : [t.returnStatement(fn.body as t.Expression)], null, vue) }));
    if (file.endsWith('.vue')) {
      // what is wrong in that file is said when it is read itself
      const report = new Report(file);
      const { descriptor, typescript } = parseVueFile(this.files.text(file)!, report);
      const markup = new Markup(descriptor.template, typescript, report);
      made.push({ name: null, fn: null, fills: [...[...markup.refs.keys()].map((name) => id(name)), ...[...refBindings(markup)].map((b) => b.value)], uses: new Uses(this.files.setup(file), markup, vue) });
    }
    this.bodies.set(file, made);
    return made;
  }
}

/** Where a value goes from a place that names it: into a call, out of a function, under another name. `key`: as this member of an object there, `''` as it is. `deep`: further inside than that. */
type Way = ({ is: 'call'; call: t.CallExpression; index: number } | { is: 'return' } | { is: 'name'; target: t.Node }) & { key: string; deep: boolean };

function whereTo(u: Use): { keys: (string | null)[]; to: Way | null } {
  const { keys, whole, above } = chainOfUse(u);
  let key = '';
  let deep = false;
  let inner = whole;
  for (const up of above) {
    if (t.isCallExpression(up)) {
      const index = up.arguments.findIndex((a) => a === inner);
      return { keys, to: index < 0 ? null : { is: 'call', call: up, index, key, deep } };
    }
    if (t.isReturnStatement(up)) return { keys, to: { is: 'return', key, deep } };
    if (t.isVariableDeclarator(up)) return { keys, to: up.init === inner ? { is: 'name', target: up.id, key, deep } : null };
    if (t.isObjectProperty(up) && up.value === inner) {
      if (key) deep = true;
      key = keyOf(up) ?? EVERY;
    } else if (!t.isObjectExpression(up) && !t.isTSAsExpression(up) && !t.isTSNonNullExpression(up) && !t.isTSSatisfiesExpression(up)) return { keys, to: null };
    inner = up;
  }
  return { keys, to: null };
}

function union(all: readonly Done[]): Done {
  return { written: new Set(all.flatMap((x) => [...x.written])), followed: new Set(all.flatMap((x) => [...x.followed])) };
}

function nameOf(declared: t.Node): string | null {
  return 'id' in declared && t.isIdentifier(declared.id as t.Node | null) ? (declared.id as t.Identifier).name : null;
}

function holdsCall(code: t.Node, is: (n: t.CallExpression) => boolean): boolean {
  let holds = false;
  t.traverseFast(code, (n) => void (!holds && t.isCallExpression(n) && is(n) && (holds = true)));
  return holds;
}

function noteWrite(target: t.Node, template: boolean, locals: ReadonlyMap<string, Local>, written: Set<string>): void {
  const chain = chainOf(target);
  const local = chain && locals.get(chain.root);
  if (!local) return;
  // a template reads a ref held at the top level by its bare name
  const keys = template && (local.member !== null || !chain.keys.length) ? [...chain.keys, 'value'] : chain.keys;
  const path = local.member === null ? keys : [local.member, ...keys];
  if (path.length === 1 && path[0] === 'value') written.add('');
  else if (path.length === 2 && path[1] === 'value') written.add(path[0]!);
}

/** The names a declaration gives the result, with the member each stands for. */
function namesTaken(target: t.Node): [string, string | null][] {
  if (t.isIdentifier(target)) return [[target.name, null]];
  if (t.isArrayPattern(target)) return target.elements.flatMap((e, i): [string, string][] => (t.isIdentifier(e) ? [[e.name, String(i)]] : []));
  if (!t.isObjectPattern(target)) return [];
  return target.properties.flatMap((p): [string, string][] => (t.isObjectProperty(p) && t.isIdentifier(p.value) && keyOf(p) !== null ? [[p.value.name, keyOf(p)!]] : []));
}

function chainOf(node: t.Node): { root: string; keys: string[] } | null {
  const n = unwrap(node);
  if (t.isIdentifier(n)) return { root: n.name, keys: [] };
  if (!isMember(n)) return null;
  const inner = chainOf(n.object);
  const key = memberKey(n);
  return inner && key !== null ? { root: inner.root, keys: [...inner.keys, key] } : null;
}

/** Everything code gives a new value: `x = 1`, `x++`, `[a, b] = [b, a]`. */
function writesIn(n: t.Node, note: (target: t.Node) => void, except?: t.Node): void {
  if (n === except) return;
  if (t.isUpdateExpression(n)) note(n.argument);
  if (t.isAssignmentExpression(n)) {
    if (t.isPattern(unwrap(n.left))) t.traverseFast(n.left, (x) => void ((isMember(x) || t.isIdentifier(x)) && note(x)));
    else note(n.left);
  }
  childrenOf(n).forEach((child) => writesIn(child, note, except));
}

function templateWrites(code: string, file: string, note: (target: t.Node) => void): void {
  // what is wrong in that file is said when it is read itself
  const { descriptor, typescript } = parseVueFile(code, new Report(file));
  const visit = (nodes: TemplateChildNode[]): void => {
    for (const n of nodes) {
      if (!('tag' in n)) continue;
      for (const p of n.props) if (p.type === 7) inDirective(p, typescript, note);
      visit(n.children as TemplateChildNode[]);
    }
  };
  visit(descriptor.template?.ast?.children ?? []);
}

function inDirective(d: DirectiveNode, typescript: boolean, note: (target: t.Node) => void): void {
  if (!d.exp || d.name === 'for' || d.name === 'slot' || !('content' in d.exp)) return;
  const { start } = d.exp.loc;
  let body: t.Statement[];
  try {
    body = parseTemplateStatements(d.name === 'on' ? d.exp.content : `(${d.exp.content})`, typescript, start);
  } catch {
    return;
  }
  const [only] = body;
  if (d.name === 'model' && t.isExpressionStatement(only)) note(only.expression);
  body.forEach((s) => writesIn(s, note));
}
