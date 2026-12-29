import * as t from '@babel/types';
import { allNames, copy } from '../../form/rename.js';
import { namesOf, unwrap } from '../../form/scope.js';
import type { FormHook, FormStep } from '../../form/types.js';
import { walkCode, walkHook } from '../../form/walk.js';
import { withNamesApart } from '../../form/live/apart.js';
import { Code } from './code.js';
import { Elsewhere } from './elsewhere.js';
import type { Files } from './files.js';
import { checkBoxes } from './followed-boxes.js';
import { checkForeign } from './foreign.js';
import { asKept } from './form-types.js';
import { GivenRefs } from './given.js';
import { REF_OR_DEFAULT, asFollowed, givesOf, hasSetter, heldIn, mistakenForNothing, settled, withoutSetters, type Gives } from './gives.js';
import { live, type Asks } from './live.js';
import type { Cell, Meaning } from '../../form/live/meaning.js';
import { Report } from './report.js';
import { withoutScopes } from './scopes.js';
import { asPair, withSetters } from './setters.js';
import { SetUps } from './sets-up.js';
import { Setup } from './setup.js';
import { parts, Shapes } from '../../form/live/shapes.js';
import { SharedChanges } from '../../form/live/shared.js';
import type { Site } from './site.js';
import { Table } from '../../form/live/table.js';
import { certain, inOneReturn, named, withOwnState } from './tidy.js';
import { Told } from './told.js';
import { functionsOf, isFunc, isMember, keyOf, memberKey, type Func } from '../../form/live/tree.js';
import { heldType, leavesOpen, maybeRef, meaningOfType, takesGetters } from './type-meaning.js';
import { isValueGetter, isVoidFunction, membersOfType, resultType, type Member, type Typed } from '../../form/live/types.js';
import { Uses } from './uses.js';
import { notImported, VueNames } from './vue-names.js';

/**
 * How a composable takes an argument. `getter`: a function that only stands for a value (`enabled: () => boolean`).
 * `plain`: a value or a ref by its type (`MaybeRef<number>`), and a value in every call there is.
 */
export type Takes = 'value' | 'ref' | 'element' | 'getter' | 'plain';

type Param = t.Function['params'][number];

export interface Facts {
  file: string;
  /** its name in that file */
  name: string;
  /** the members of the result that the file asking writes; `''` for the result itself */
  writes: ReadonlySet<string>;
  gives: Gives;
  takes: Takes[];
  /** for each parameter, the refs in it that the composable writes, each with the name of the function a caller gives to set it; `''` for the parameter itself */
  sets: ReadonlyMap<string, string>[];
  /** parameters whose type does not say what is given for them, so that the callers are asked */
  open: boolean[];
  /** where a function that gives a value may stand for the value */
  asks: Asks[];
  /** arguments that are functions whose result it does not look at (`handler: () => void`) */
  ignores: boolean[];
}

/** What makes state or an id of its own wherever it is called. */
const NAMED_FIRST = new Set(['ref', 'shallowRef', 'reactive', 'shallowReactive', 'inject', 'useId', 'useTemplateRef']);

/** A cell for asking what a type means, where no name has it. */
const OF_TYPE: Cell = { name: 'value', kind: 'prop', write: { by: 'cell' }, deep: false };

/** Reads composables: for their own file, and for each place that calls one. One table serves a whole conversion. */
export class Composables {
  private readonly known = new Map<string, Facts | null>();
  private readonly names = new Map<string, VueNames>();
  private readonly free = new Map<string, ReadonlySet<string>>();

  readonly setUps: SetUps;
  private readonly told: Told;
  /** what is done with refs by code they do not belong to */
  readonly elsewhere: Elsewhere;

  /** `look`: reads one of the files whole, for what this table learns from it */
  constructor(readonly files: Files, look: (file: string) => void) {
    this.setUps = new SetUps(files, (file) => this.vueNames(file));
    this.told = new Told(() => this.givers(), look, () => (this.known.clear(), this.elsewhere.forget()));
    this.elsewhere = new Elsewhere(files, (file, callee) => this.vueNames(file).of(callee), (file, name, index) => this.facts(file, name)?.sets[index]?.keys() ?? null, (to) => this.told.asState('context' in to ? `context ${to.context}` : paramKey(to.file, to.name, to.index)));
  }

  vueNames(file: string): VueNames {
    const known = this.names.get(file);
    if (known) return known;
    // the constants of a component's setup are its own, not the file's; its functions can be the file's (read.ts)
    const inside = new Set(this.files.setup(file).filter((s) => t.isVariableDeclaration(s) && !s.declarations.every((d) => isFunc(d.init))));
    const names = new VueNames(this.files.statements(file).filter((s) => !inside.has(s)), false, this.notImported(file));
    this.names.set(file, names);
    return names;
  }

  /** The functions of Vue a file uses without an import, as in a project whose tools import them. */
  notImported(file: string): ReadonlySet<string> {
    const known = this.free.get(file);
    if (known) return known;
    const free = notImported(this.files.statements(file));
    this.free.set(file, free);
    return free;
  }

  /** Whether a function of a file sets up state or effects of its own, or says by its name that it is called where one does. */
  isComposable(file: string, fn: t.Function, name: string): boolean {
    return this.setUps.makes(file, fn, name);
  }

  /** The composable a name in a file calls, when its code is among the files. */
  facts(file: string, name: string): Facts | null {
    const key = `${file} ${name}`;
    const known = this.known.get(key);
    if (known !== undefined) return known;
    // a composable that calls itself, through others or not, is taken as unknown while it is read
    this.known.set(key, null);
    const found = this.files.find(file, name);
    if (found?.in !== 'files' || !('declared' in found)) return null;
    const { node, file: where } = found.declared;
    const fn = t.isFunctionDeclaration(node) ? node : t.isVariableDeclarator(node) && node.init && isFunc(unwrap(node.init)) ? (unwrap(node.init) as Func) : null;
    const own = t.isIdentifier(node.id) ? node.id.name : name;
    if (!fn || !this.isComposable(where, fn, own)) return null;
    const { files } = this;
    const { gives, takes, sets } = this.read(fn, own, where, new Report(where));
    const facts: Facts = {
      file: where,
      name: own,
      gives,
      writes: this.elsewhere.byCallers(where, own).byFile.get(file)?.written ?? new Set(),
      takes,
      sets,
      open: fn.params.map((p) => leavesOpen(typedParam(p, where), files)),
      asks: fn.params.map((p) => this.asksOf(p, fn, where)),
      ignores: fn.params.map(givesNothing),
    };
    this.known.set(key, facts);
    return facts;
  }

  /** Keeps what is given at one place, as it is read: under a context, or for a parameter of a composable. */
  gave(to: { context: string } | { facts: Facts; index: number }, value: t.Node, gives: Gives, s: Site): void {
    this.told.note('context' in to ? `context ${to.context}` : paramKey(to.facts.file, to.facts.name, to.index), `${s.file} ${value.start}`, gives);
  }

  /** What the files provide under a context; where nobody does, what its type asks for with what those that take it follow. Null when neither says anything. */
  providedAs(context: string, typed: Typed | null): Gives | null {
    return this.told.ask(`context ${context}`, typed !== null) ?? (typed ? asFollowed(meaningOfType(OF_TYPE, typed, this.files, []), this.elsewhere.underContext(context).followed) : null);
  }

  /** What the calls of a composable give for a parameter, in the same way. */
  private givenAs(file: string, hook: string, index: number, typed: Typed | null): Gives | null {
    if (!leavesOpen(typed, this.files)) return null;
    const told = this.told.ask(paramKey(file, hook, index), typed !== null);
    if (told) return withoutSetters(told);
    return typed ? asFollowed(meaningOfType(OF_TYPE, typed, this.files, []), this.elsewhere.byParameter(file, hook, index).followed) : null;
  }

  /** Whether those that provide a context do not agree on which parts of it are refs, or how one is kept. */
  isApart(context: string, typed: boolean): boolean {
    return this.told.isApart(`context ${context}`, typed);
  }

  /** The files that provide something, or call a composable whose parameters do not say what they are given. */
  private givers(): string[] {
    const asked = new Set<string>();
    for (const file of this.files.paths) {
      for (const [name, fn] of functionsOf(this.files.statements(file))) if (fn.params.some((p) => leavesOpen(typedParam(p, file), this.files)) && this.isComposable(file, fn, name)) asked.add(name);
    }
    return this.files.paths.filter((path) => {
      const text = this.files.text(path)!;
      return /\bprovide|\bcreate\w*(?:Context|State)\b/i.test(text) || [...asked].some((name) => text.includes(name));
    });
  }

  /** Reads one composable. `report` belongs to the file being read, or is thrown away when only the facts are wanted. */
  read(fn: t.Function, name: string, file: string, report: Report): { hook: Omit<FormHook, 'exported' | 'exportedAs'>; gives: Gives; takes: Takes[]; sets: ReadonlyMap<string, string>[] } {
    const { files } = this;
    const names = this.vueNames(file);
    const steps: FormStep[] = [];
    const table = new Table(names.declared, (n) => names.meaning(n));
    const shapes = new Shapes(files, file, (n) => table.shapes.get(n) ?? null);
    const code = new Code(table, report, shapes);
    const vue = (callee: t.Node): string | null => names.of(callee);
    const setsUp = (n: t.CallExpression): boolean => vue(n.callee) !== null || /^(?:yes|maybe)$/.test(this.setUps.call(file, n).is);
    const written = t.isBlockStatement(fn.body)
      ? withOwnState(inOneReturn(withoutScopes(certain(fn.body.body, vue, report), vue, report), setsUp, report), vue, new Set([...names.declared, ...allNames(fn)]))
      : null;
    const last = written?.at(-1);
    const end = written ? (t.isReturnStatement(last) ? (last.argument ?? null) : null) : (fn.body as t.Expression);
    const makes = (n: t.CallExpression): boolean => this.makes(n, file, vue);
    const { before, result } = end ? named(end, makes, name, new Set([...names.declared, ...allNames(fn)]), report) : { before: [], result: null };
    const statements = [...(written ? (t.isReturnStatement(last) ? written.slice(0, -1) : written) : []), ...before];
    const uses = new Uses(result ? [...statements, t.returnStatement(result)] : statements, null, vue);
    const site: Site = { file, files, report, table, shapes, code, uses, composables: this, steps, vue, typescript: files.isTyped(file), called: name, ignoresResult: () => false, idle: new Set(), lastSeen: new Set() };

    const given = new GivenRefs(site);
    const takes = fn.params.map((p, i) => this.takeParam(p, i, name, file, site, given));
    const setup = new Setup(site);
    for (const s of statements) {
      if (hasReturn(s)) report.loseAll('vue-composable-return', 'This composable can return early, and what is set up after that differs from call to call; return once, at the end.', s);
    }
    setup.read(statements);
    if (last && t.isReturnStatement(last)) report.took(last);
    if (written) report.took(fn.body);
    const { value: returns, gives } = result ? this.resultOf(result, name, file, site) : { value: null, gives: { is: 'nothing' } as const };
    const params = fn.params.flatMap((p, i) => given.beside(i, this.paramOf(p, i, name, takes[i]!, code, file), (key) => this.heldBy(p, key, file)));
    const hook: FormHook = { name, exported: false, params, steps, names: table.kinds, returns, at: report.at(fn) };
    if (t.isTSTypeParameterDeclaration(fn.typeParameters)) hook.typeParams = fn.typeParameters;
    // a pair with what sets it is not what the type says; an object is, but for how an element is kept
    if (t.isTSTypeAnnotation(fn.returnType) && !hasSetter(gives)) hook.returnType = asKept({ type: fn.returnType.typeAnnotation, file }, gives, files);
    const shared = new SharedChanges(site);
    shared.hook(hook);
    setup.close(shared.changes);
    checkForeign(site);
    checkBoxes(hook, table, report);
    withNamesApart(hook.names, (visitor) => walkHook(hook, visitor));
    return { hook, gives, takes, sets: fn.params.map((_, i) => given.asked[i] ?? new Map<string, string>()) };
  }

  /** What a composable gives back, with what sets the refs in it that others write. */
  private resultOf(result: t.Expression, name: string, file: string, s: Site): { value: t.Expression; gives: Gives } {
    const [value, gives] = [live(result, s), givesOf(result, s)];
    const { written, named: kept } = this.elsewhere.byCallers(file, name);
    if (gives.is === 'ref') return written.has('') && kept ? asPair(result, value, gives, s) : { value, gives };
    return withSetters(result, value, gives, new Map([...written].map((key) => [key, null])), s);
  }

  /** The type of what a ref holds that is a parameter, or a member of one. */
  private heldBy(p: Param, key: string, file: string): t.TSType | null {
    const type = typeOfParam(p);
    return heldType(key === '' || !type ? type : (membersOfType({ type, file }, this.files).members.get(key)?.type?.type ?? null));
  }

  /** Whether a call in the result has to be set up under a name of its own first; a getter alone is a value there. */
  private makes(n: t.CallExpression, file: string, vue: (callee: t.Node) => string | null): boolean {
    const api = vue(n.callee);
    if (api === 'computed') return !isFunc(unwrap(n.arguments[0] ?? n));
    if (api) return NAMED_FIRST.has(api);
    return t.isIdentifier(n.callee) && this.facts(file, n.callee.name) !== null;
  }

  private takeParam(p: Param, index: number, hook: string, file: string, s: Site, given: GivenRefs): Takes {
    const target = t.isAssignmentPattern(p) ? p.left : p;
    for (const n of namesOf(target)) s.table.fix(n, 'prop');
    const type = typeOfParam(p);
    const typed: Typed | null = type ? { type, file } : null;
    const gives = this.givenAs(file, hook, index, typed);
    if (leavesOpen(typed, this.files) && this.told.isApart(paramKey(file, hook, index), typed !== null)) s.report.loseAll('vue-given-apart', `Some calls of ${hook} give a ref here where others give none, or an element that is kept in another way; give the same in every call.`, p);
    if (t.isObjectPattern(target)) {
      const members = typed ? membersOfType(typed, this.files).members : new Map<string, Member>();
      const others = [...members.keys(), ...(gives?.is === 'object' ? gives.members.keys() : [])];
      for (const q of target.properties) {
        const local = t.isObjectProperty(q) ? (t.isAssignmentPattern(q.value) ? q.value.left : q.value) : null;
        const key = t.isObjectProperty(q) ? keyOf(q) : null;
        if (key === null || !t.isIdentifier(local)) continue;
        const known = members.get(key)?.type ?? null;
        // without a type, what no call gives is not there
        const inner = gives?.is === 'object' ? (gives.members.get(key) ?? (known ? null : { is: 'nothing' as const })) : null;
        const meaning = this.param(local.name, known, inner, s);
        if (t.isObjectProperty(q) && t.isAssignmentPattern(q.value) && mistakenForNothing(meaning, s.shapes)) {
          s.table.mean(local.name, { is: 'lost' });
          s.report.loseAll('vue-ref-default', REF_OR_DEFAULT, q);
        } else s.table.mean(local.name, given.member(index, key, local.name, meaning, others));
      }
    }
    if (!t.isIdentifier(target)) return 'value';
    const { name } = target;
    if (type && isValueGetter(type) && this.onlyInlineGetters(file, hook, index)) {
      s.table.shapes.set(name, parts(s.shapes.ofType({ type, file })).map((x) => (x.is === 'function' ? x.gives([]) : x))[0] ?? { is: 'unknown' });
      s.table.mean(name, { is: 'getter', value: t.identifier(name) });
      return 'getter';
    }
    const either = typed ? maybeRef(typed, this.files) : null;
    if (either && this.everyCall(file, hook, index, isPlainValue)) {
      s.table.shapes.set(name, s.shapes.ofType(either));
      s.table.mean(name, { is: 'plain', name });
      return 'plain';
    }
    const meaning = this.param(name, typed, gives, s);
    if (t.isAssignmentPattern(p) && mistakenForNothing(meaning, s.shapes)) {
      s.table.mean(name, { is: 'lost' });
      s.report.loseAll('vue-ref-default', REF_OR_DEFAULT, p);
      return 'value';
    }
    s.table.mean(name, given.whole(index, name, meaning, meaning.is === 'object' ? meaning.members.keys() : []));
    // `start = false` has the type of its default in a file with types
    if (!type && s.typescript && t.isAssignmentPattern(p)) s.table.shapes.set(name, s.shapes.of(p.right));
    if (meaning.is === 'ref') return meaning.cell.kind === 'element' ? 'element' : 'ref';
    return 'value';
  }

  /** Where a function that gives a value may stand for the value: by the type, and without one by `toValue`. */
  private asksOf(p: Param, fn: t.Function, file: string): Asks {
    const type = typeOfParam(p);
    if (!type) return asksByUse(p, fn, (callee) => this.vueNames(file).of(callee));
    if (takesGetters({ type, file }, this.files)) return { itself: true, members: new Set() };
    const { members } = membersOfType({ type, file }, this.files);
    return { itself: false, members: new Set([...members].flatMap(([key, m]) => (m.type && takesGetters(m.type, this.files) ? [key] : []))) };
  }

  /**
   * The meaning of a parameter: a ref, an object that holds refs, or a plain value. Its type says that, and where it
   * leaves something open, or there is none, what the callers give.
   */
  private param(name: string, type: Typed | null, gives: Gives | null, s: Site): Meaning {
    const cell: Cell = { name, kind: 'prop', write: { by: 'cell' }, deep: true };
    if (type) {
      s.table.shapes.set(name, s.shapes.ofType(type));
      const meaning = meaningOfType(cell, type, this.files, []);
      return meaning ? settled(meaning, gives) : { is: 'plain', name };
    }
    const uses = s.uses.of(name);
    if (gives?.is === 'object') {
      // what no caller gives is not there
      const members = new Map(gives.members);
      for (const u of uses) {
        const [up] = u.above;
        const key = isMember(up) && up.object === u.node ? memberKey(up) : null;
        if (key !== null && !members.has(key)) members.set(key, { is: 'nothing' });
      }
      return heldIn(cell, { is: 'object', members });
    }
    if (gives?.is === 'ref' || gives?.is === 'list') return heldIn(cell, gives);
    const through = (...names: string[]): boolean => uses.some(({ above: [up] }) => t.isCallExpression(up) && names.includes(s.vue(up.callee) ?? ''));
    // callers give the value itself for a function that gives it, because it is read with `toValue` (asksByUse)
    if (through('toValue', 'toRef')) return { is: 'ref', cell: { ...cell, either: true, write: { by: 'nobody', why: 'it belongs to whoever calls this composable' } }, path: [] };
    const asked = through('isRef') || uses.some(({ above: [up] }) => isMember(up) && memberKey(up) === 'value');
    if (!asked || gives?.is === 'nothing' || (gives?.is === 'value' && gives.vague === undefined)) return { is: 'plain', name };
    return { is: 'place', cell: { ...cell, write: { by: 'nobody', why: 'it belongs to whoever calls this composable' }, vague: `${name} has no type, and nothing shows what callers give for it` }, path: [] };
  }

  private paramOf(p: Param, index: number, hook: string, takes: Takes, code: Code, file: string): Param {
    const out = copy(p);
    const target = t.isAssignmentPattern(out) ? out.left : out;
    const typed = typedParam(p, file);
    if (typed && 'typeAnnotation' in target) target.typeAnnotation = t.tsTypeAnnotation(asKept(typed, this.givenAs(file, hook, index, typed), this.files));
    if (takes === 'getter' && t.isIdentifier(out) && t.isTSTypeAnnotation(out.typeAnnotation)) {
      const given = resultType(out.typeAnnotation.typeAnnotation);
      if (given) out.typeAnnotation = t.tsTypeAnnotation(given);
    }
    const either = takes === 'plain' && 'typeAnnotation' in target && t.isTSTypeAnnotation(target.typeAnnotation) ? maybeRef({ type: target.typeAnnotation.typeAnnotation, file }, this.files) : null;
    if (either && 'typeAnnotation' in target) target.typeAnnotation = t.tsTypeAnnotation(copy(either.type));
    if (t.isAssignmentPattern(out)) out.right = code.rewrite(out.right, { world: 'script' });
    return out;
  }

  /** Whether every call in the files gives a function written on the spot (`useX(() => open.value)`) for this argument. */
  private onlyInlineGetters(file: string, hook: string, index: number): boolean {
    return this.everyCall(file, hook, index, (arg) => !arg || (isFunc(arg) && !arg.params.length && !arg.async && !t.isBlockStatement(arg.body)));
  }

  /** Whether there are calls of the composable in the files, and what each gives for this argument is so. */
  private everyCall(file: string, hook: string, index: number, so: (arg: t.Node | undefined) => boolean): boolean {
    let calls = 0;
    let all = true;
    for (const other of this.files.paths) {
      if (!this.files.text(other)!.includes(hook)) continue;
      const found = this.files.find(other, hook);
      if (found?.in !== 'files' || !('declared' in found) || found.declared.file !== file) continue;
      for (const s of this.files.statements(other)) {
        t.traverseFast(s, (n) => {
          if (!t.isCallExpression(n) || !t.isIdentifier(n.callee, { name: hook })) return;
          calls++;
          if (!so(n.arguments[index])) all = false;
        });
      }
    }
    return calls > 0 && all;
  }
}

/** A value written out in the call, or nothing. */
function isPlainValue(node: t.Node | undefined): boolean {
  const n = node && unwrap(node);
  return !n || t.isLiteral(n) || t.isObjectExpression(n) || t.isArrayExpression(n) || (t.isUnaryExpression(n) && t.isLiteral(n.argument));
}

function givesNothing(p: Param): boolean {
  return isVoidFunction(typeOfParam(p));
}

function typeOfParam(p: Param | t.TSParameterProperty): t.TSType | null {
  const target = t.isAssignmentPattern(p) ? p.left : p;
  return 'typeAnnotation' in target && t.isTSTypeAnnotation(target.typeAnnotation) ? target.typeAnnotation.typeAnnotation : null;
}

function typedParam(p: Param, file: string): Typed | null {
  const type = typeOfParam(p);
  return type && { type, file };
}

const paramKey = (file: string, name: string, index: number): string => `parameter ${index} of ${name} in ${file}`;

/** `toValue(delay)`, `toRef(options.delay)`: a parameter without a type that is read this way may be a function. */
function asksByUse(p: Param, fn: t.Function, vue: (callee: t.Node) => string | null): Asks {
  const target = t.isAssignmentPattern(p) ? p.left : p;
  const names = new Map<string, string | null>();
  if (t.isIdentifier(target)) names.set(target.name, null);
  else if (t.isObjectPattern(target)) {
    for (const q of target.properties) for (const local of t.isObjectProperty(q) ? namesOf(q.value) : []) names.set(local, keyOf(q as t.ObjectProperty));
  }
  let itself = false;
  const members = new Set<string>();
  t.traverseFast(fn.body, (n) => {
    const given = t.isCallExpression(n) && (vue(n.callee) === 'toValue' || (vue(n.callee) === 'toRef' && n.arguments.length === 1)) ? n.arguments[0] : null;
    const root = isMember(given) ? given.object : given;
    if (!t.isIdentifier(root) || !names.has(root.name)) return;
    const key = isMember(given) ? memberKey(given) : names.get(root.name)!;
    if (key === null) itself = true;
    else members.add(key);
  });
  return { itself, members };
}

function hasReturn(s: t.Statement): boolean {
  let found = false;
  walkCode(s, {
    enter(n) {
      if (t.isFunction(n)) return false;
      if (t.isReturnStatement(n)) found = true;
      return undefined;
    },
  });
  return found;
}
