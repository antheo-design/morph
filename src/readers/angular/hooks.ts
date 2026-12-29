import * as t from '@babel/types';
import { withNamesApart } from '../../form/live/apart.js';
import type { Meaning } from '../../form/live/meaning.js';
import { present, Shapes, type Shape } from '../../form/live/shapes.js';
import { SharedChanges } from '../../form/live/shared.js';
import { Table } from '../../form/live/table.js';
import { called, id, isFunc, keyOf, member, memberKey, standsAt } from '../../form/live/tree.js';
import { isValueGetter, membersOfType, resultType } from '../../form/live/types.js';
import { typeOf } from '../../form/live/values.js';
import { copy } from '../../form/rename.js';
import { namesOf, unwrap } from '../../form/scope.js';
import type { FormHook, FormStep } from '../../form/types.js';
import { walkHook } from '../../form/walk.js';
import { AngularCode } from './code.js';
import { handedOut } from './hook-calls.js';
import { OwnFunctions } from './own-uses.js';
import type { HookFacts, Project } from './project.js';
import type { Report } from './report.js';
import { innerType, Setup } from './setup.js';
import { SCRIPT, type Site } from './site.js';
import { Uses } from './uses.js';

/** Reads a function that sets up signals and effects for the class that calls it (`useClickOutside`) as a hook. */
export function readHook(facts: HookFacts, project: Project, report: Report, shared?: OwnFunctions): { hook: FormHook; shape: Shape } {
  const { fn, file, name } = facts;
  const names = project.namesOf(file);
  const steps: FormStep[] = [];
  const table: Table = new Table(names.declared, () => null);
  const shapes = new Shapes(project.files, file, (n) => table.shapes.get(n) ?? null);
  const own = shared ?? ownFunctionsOf(project, file, report);
  const members = new Map<string, Meaning>();
  const body = t.isBlockStatement(fn.body) ? fn.body.body : [standsAt(t.returnStatement(fn.body), fn.body)];
  const site: Site = {
    file,
    files: project.files,
    report,
    table,
    shapes,
    code: new AngularCode(table, report, shapes, names, members, own),
    names,
    uses: new Uses(body, [], false),
    project,
    own,
    steps,
    members,
    counters: new Set(),
    imports: [],
    idle: new Set(),
    lastSeen: new Set(),
    asks: () => undefined,
    fresh: (base) => freshIn(base, table),
    at: (node) => report.at(node),
  };
  report.took(fn, 'id' in fn ? fn.id : null, fn.body);
  if (fn.async || fn.generator) report.loseAll('angular-async-hook', 'A function that waits sets up nothing after its first await.', fn);

  const params = fn.params.map((p, i) => parameter(p, i, facts, site));
  const last = body.at(-1);
  const result = t.isReturnStatement(last) ? last : null;
  if (facts.gives.is === 'unknown') report.loseAll('angular-hook-returns', `${name} gives something back in more than one place, so what a caller has cannot be told.`, fn);
  new Setup(site).read(result ? body.slice(0, -1) : body);
  let returns: t.Expression | null = null;
  if (result) {
    report.took(result);
    const given = result.argument ? handedOut(result.argument, facts.gives, site) : null;
    const whole = given && wholeAgain(given, shapes);
    if (whole) report.leftOut(result.argument);
    returns = whole ?? given;
  }
  const hook: FormHook = {
    name,
    exported: true,
    ...(t.isTSTypeParameterDeclaration(fn.typeParameters) ? { typeParams: fn.typeParameters } : {}),
    params,
    steps,
    names: table.kinds,
    returns,
    at: report.at(fn),
  };
  new SharedChanges(site).hook(hook);
  withNamesApart(hook.names, (visitor) => walkHook(hook, visitor));
  return { hook, shape: returns ? shapes.of(returns) : { is: 'nothing' } };
}

/**
 * `{ get open() { return c().open; }, get setOpen() { … } }`, with every member there is to `c`: a function that hands
 * out all of an object member by member, so that each is read anew, hands out what React's gives back as `c`.
 */
function wholeAgain(given: t.Expression, shapes: Shapes): t.Expression | null {
  const object = unwrap(given);
  if (!t.isObjectExpression(object) || !object.properties.length) return null;
  const keys = new Set<string>();
  let whole: t.Identifier | null = null;
  for (const p of object.properties) {
    const value = t.isObjectProperty(p) && t.isExpression(p.value) ? unwrap(p.value) : null;
    const key = t.isObjectProperty(p) ? keyOf(p) : null;
    if (key === null || !t.isMemberExpression(value) || !t.isIdentifier(value.object) || memberKey(value) !== key || (whole && whole.name !== value.object.name)) return null;
    whole = value.object;
    keys.add(key);
  }
  const shape = whole && present(shapes.of(whole));
  if (!whole || shape?.is !== 'object' || !shape.members || shape.rest || shape.members.size !== keys.size) return null;
  return [...shape.members.keys()].every((k) => keys.has(k)) ? standsAt(id(whole.name), given) : null;
}

/** Morph's own functions of a file, for reading one of its functions alone. */
function ownFunctionsOf(project: Project, file: string, report: Report): OwnFunctions {
  const own = new OwnFunctions(project.files.text(file) ?? '', report);
  own.takeFrom(project.files.statements(file));
  return own;
}

export function freshIn(base: string, table: Table): string {
  let name = base;
  for (let n = 2; table.taken.has(name); n++) name = `${base}${n}`;
  table.taken.add(name);
  return name;
}

/** One parameter: a value the caller gives, which in the form is what the caller has at that moment. */
function parameter(p: t.Function['params'][number], index: number, facts: HookFacts, s: Site): t.Function['params'][number] {
  const fact = facts.params[index]!;
  const target = t.isAssignmentPattern(p) ? p.left : p;
  s.report.took(p, target);
  for (const n of namesOf(target)) {
    s.table.fix(n, 'prop');
    if (s.uses.isReplaced(n)) s.report.loseAll('angular-param-written', `${n} is what the caller gives, and it is given another value here; keep that in a variable of its own.`, p);
  }
  const fallback = t.isAssignmentPattern(p) ? p.right : null;
  if (!t.isIdentifier(target)) {
    for (const n of namesOf(target)) s.table.mean(n, { is: 'plain', name: n });
    s.report.leftOut(target);
    return s.code.rewrite(t.arrowFunctionExpression([copy(p) as t.Identifier], t.blockStatement([])), SCRIPT).params[0]!;
  }
  const { name } = target;
  const written = typeOf(target);
  const made = copy(target);
  const held = written && (fact.kind === 'getter' ? resultType(written) : fact.kind === 'signal' ? innerType(written) : null);
  if (written) s.table.shapes.set(name, s.shapes.ofType({ type: held ?? written, file: s.file }));
  if (fact.kind === 'value') s.table.mean(name, given(name, fact, written, s));
  else {
    s.table.mean(name, fact.kind === 'getter' ? { is: 'getter', value: id(name) } : { is: 'ref', cell: { name, kind: 'prop', write: { by: 'nobody', why: 'the caller gives it' }, deep: false } });
    made.typeAnnotation = held ? t.tsTypeAnnotation(copy(held)) : (made.typeAnnotation ?? null);
  }
  if (fact.getters.size && written) made.typeAnnotation = t.tsTypeAnnotation(withValues(written, fact.getters, s));
  if (!fallback) return made;
  const inner = unwrap(fallback);
  const value = fact.kind === 'getter' && isFunc(inner) ? called(inner) : fallback;
  if (value !== fallback) s.report.took(fallback, inner);
  return standsAt(t.assignmentPattern(made, s.code.rewrite(copy(value), SCRIPT)), p);
}

/** What the caller gives under a name. It belongs to the caller, so nothing inside it is changed here. */
function given(name: string, fact: HookFacts['params'][number], type: t.TSType | null, s: Site): Meaning {
  if (isBox(type)) {
    s.table.takeBox(name);
    return { is: 'plain', name };
  }
  const cell = { name, kind: 'prop', write: { by: 'nobody', why: 'the caller gives it' }, deep: false } as const;
  if (!fact.getters.size || !type) return { is: 'place', cell, path: [] };
  const members = new Map<string, Meaning>();
  for (const key of membersOfType({ type, file: s.file }, s.files).members.keys()) members.set(key, fact.getters.has(key) ? { is: 'getter', value: member(id(name), key) } : { is: 'place', cell, path: [key] });
  return { is: 'object', what: name, members, whole: name };
}

/** `{ current: number }`: something kept for later, that both the caller and the function may write without anybody being told. */
function isBox(type: t.TSType | null): boolean {
  const [only, ...more] = t.isTSTypeLiteral(type) ? type.members : [];
  return !more.length && t.isTSPropertySignature(only) && t.isIdentifier(only.key, { name: 'current' }) && !only.readonly && !only.optional;
}

/** The type of options in which some are functions that stand for a value: those as the values. */
function withValues(type: t.TSType, getters: ReadonlySet<string>, s: Site): t.TSType {
  const held = (x: t.TSType): t.TSType => (isValueGetter(x) ? resultType(x)! : x);
  if (t.isTSTypeLiteral(type)) {
    const members = type.members.map((m) => {
      if (!t.isTSPropertySignature(m) || !t.isIdentifier(m.key) || !getters.has(m.key.name) || !m.typeAnnotation) return m;
      return { ...m, typeAnnotation: t.tsTypeAnnotation(held(m.typeAnnotation.typeAnnotation)) };
    });
    return t.tsTypeLiteral(members);
  }
  const { members } = membersOfType({ type, file: s.file }, s.files);
  const names = [...getters].map((key) => t.tsLiteralType(t.stringLiteral(key)));
  const others = t.tsTypeReference(id('Omit'), t.tsTypeParameterInstantiation([copy(type), names.length > 1 ? t.tsUnionType(names) : names[0]!]));
  const values = [...getters].map((key) => {
    const m = members.get(key)!;
    const signature = t.tsPropertySignature(id(key), t.tsTypeAnnotation(copy(held(m.type!.type))));
    signature.optional = m.optional;
    return signature;
  });
  return t.tsIntersectionType([others, t.tsTypeLiteral(values)]);
}

