import * as t from '@babel/types';
import type { Meaning } from '../../form/live/meaning.js';
import { Shapes, type Shape } from '../../form/live/shapes.js';
import { SharedChanges } from '../../form/live/shared.js';
import { Table } from '../../form/live/table.js';
import { called, id, isFunc, member, standsAt } from '../../form/live/tree.js';
import { isValueGetter, membersOfType, resultType } from '../../form/live/types.js';
import { typeOf } from '../../form/live/values.js';
import { withNamesApart } from '../../form/live/apart.js';
import { copy } from '../../form/rename.js';
import { namesOf, unwrap } from '../../form/scope.js';
import type { FormHook, FormStep } from '../../form/types.js';
import { walkHook } from '../../form/walk.js';
import { SvelteCode } from './code.js';
import { handedOut } from './hook-calls.js';
import { readsState } from './live.js';
import { SvelteNames } from './names.js';
import type { HookFacts, Project } from './project.js';
import type { Report } from './report.js';
import { Setup } from './setup.js';
import { SCRIPT, type Site } from './site.js';
import { Uses } from './uses.js';

/** Reads a function with runes (`useMenu` in a `.svelte.ts` file) as a hook. */
export function readHook(facts: HookFacts, project: Project, report: Report): { hook: FormHook; shape: Shape } {
  const { fn, file, name } = facts;
  const names = new SvelteNames(project.files.statements(file));
  const steps: FormStep[] = [];
  const table: Table = new Table(names.declared, () => null);
  const shapes = new Shapes(project.files, file, (n) => table.shapes.get(n) ?? null);
  const code = new SvelteCode(table, report, shapes, names);
  code.setsUp = (n) => project.hook(file, n) !== null || project.isStateful(file, n);
  const body = t.isBlockStatement(fn.body) ? fn.body.body : [standsAt(t.returnStatement(fn.body), fn.body)];
  const site: Site = {
    file,
    files: project.files,
    report,
    table,
    shapes,
    code,
    names,
    uses: new Uses(body, [], names, false),
    project,
    steps,
    typescript: project.files.isTyped(file),
    legacy: false,
    idle: new Set(),
    lastSeen: new Set(),
    asks: () => undefined,
    fresh: (base) => freshIn(base, table),
    at: (node) => report.at(node),
  };
  code.isState = (n) => readsState(n, site);
  report.took(fn, 'id' in fn ? fn.id : null, fn.body);
  if (fn.async || fn.generator) report.loseAll('svelte-async-hook', 'A function with runes that waits sets up nothing after its first await.', fn);

  const params = fn.params.map((p, i) => parameter(p, i, facts, site));
  const last = body.at(-1);
  const result = t.isReturnStatement(last) ? last : null;
  if (facts.gives.is === 'unknown') report.loseAll('svelte-hook-returns', `${name} gives something back in more than one place, so what a caller has cannot be told.`, fn);
  const setup = new Setup(site, null);
  setup.read(result ? body.slice(0, -1) : body);
  setup.effects.settle();
  let returns: t.Expression | null = null;
  if (result) {
    report.took(result);
    returns = result.argument ? handedOut(result.argument, site, 'hook') : null;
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
  const shared = new SharedChanges(site);
  shared.hook(hook);
  setup.effects.close(shared.changes);
  withNamesApart(hook.names, (visitor) => walkHook(hook, visitor));
  return { hook, shape: returns ? shapes.of(returns) : { is: 'nothing' } };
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
    if (s.uses.isReplaced(n)) s.report.loseAll('svelte-param-written', `${n} is what the caller gives, and it is given another value here; keep that in a variable of its own.`, p);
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
  if (written) s.table.shapes.set(name, s.shapes.ofType({ type: fact.kind === 'getter' ? (resultType(written) ?? written) : written, file: s.file }));
  if (fact.kind === 'getter') {
    s.table.mean(name, { is: 'getter', value: id(name) });
    const held = written && resultType(written);
    made.typeAnnotation = held ? t.tsTypeAnnotation(copy(held)) : (made.typeAnnotation ?? null);
  } else s.table.mean(name, given(name, fact, written, s));
  if (fact.getters.size && written) made.typeAnnotation = t.tsTypeAnnotation(withValues(written, fact.getters, s));
  if (!fallback) return made;
  const inner = unwrap(fallback);
  const value = fact.kind === 'getter' && isFunc(inner) ? called(inner) : fallback;
  if (value !== fallback) s.report.took(fallback, inner);
  return standsAt(t.assignmentPattern(made, s.code.rewrite(copy(value), SCRIPT)), p);
}

/** What the caller gives under a name. It belongs to the caller, so nothing inside it is changed here. */
function given(name: string, fact: HookFacts['params'][number], type: t.TSType | null, s: Site): Meaning {
  const cell = { name, kind: 'prop', write: { by: 'nobody', why: 'the caller gives it' }, deep: false } as const;
  if (!fact.getters.size || !type) return { is: 'place', cell, path: [] };
  const members = new Map<string, Meaning>();
  for (const key of membersOfType({ type, file: s.file }, s.files).members.keys()) members.set(key, fact.getters.has(key) ? { is: 'getter', value: member(id(name), key) } : { is: 'place', cell, path: [key] });
  return { is: 'object', what: name, members, whole: name };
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
