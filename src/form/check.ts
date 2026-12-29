import * as t from '@babel/types';
import { asLatest, asWrite, LATEST, MARKUP, propLocal, WRITE } from './names.js';
import { freeNames } from './rename.js';
import { declaringScope, inScope, NO_SCOPE, type Scope } from './scope.js';
import type { FormComponent, FormStep, FormUnit, NameKind } from './types.js';
import { moduleScope, walkComponent, walkHook, walkUnit, type CodeVisitor } from './walk.js';

/**
 * The rules of the form that its types cannot say: inside one component a name means one thing, `names` says what each one
 * is, only a cell is written, and what is shown or handed on is there. A reader that breaks one has misread the file, and
 * everything built on the form would believe it. Gives one plain sentence for each break, none for a sound form.
 */
export function checkForm(unit: FormUnit): string[] {
  const problems: string[] = [];
  for (const c of unit.components) {
    const say = (what: string): void => void problems.push(`${c.name}: ${what}`);
    const declared: [string, NameKind][] = c.props.map((p) => [propLocal(p.name), 'prop']);
    if (c.rest) declared.push([c.rest, 'rest']);
    checkNames([...declared, ...c.steps.flatMap(declaredBy)], c.names, say);
    checkCode(c.names, say, (v) => walkComponent(c, v));
    checkForwards(c, say);
    checkFallbacks(c, say);
  }
  const components = new Set(unit.components.map((c) => c.name));
  walkUnit(unit, {
    enter(n, place) {
      if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && t.isIdentifier(n.callee) && components.has(n.callee.name) && declaringScope(place.scope, n.callee.name)?.parent === null) {
        problems.push(`${n.callee.name} is read as a component, but the code calls it as a function.`);
      }
    },
  });
  for (const h of unit.hooks) {
    const say = (what: string): void => void problems.push(`${h.name}: ${what}`);
    const own = h.steps.flatMap(declaredBy);
    // a hook's parameters are in `names` as props: they are what it is given
    const given = [...h.names].filter(([name, kind]) => kind === 'prop' && !own.some(([n]) => n === name));
    checkNames([...given, ...own], h.names, say);
    checkCode(h.names, say, (v) => walkHook(h, v));
  }
  return [...new Set(problems)];
}

/** The names a step declares, with what each one is. */
function declaredBy(step: FormStep): [string, NameKind][] {
  switch (step.kind) {
    case 'cell':
    case 'derived':
    case 'element':
    case 'box':
    case 'function':
    case 'id':
    case 'context':
      return [[step.name, step.kind]];
    case 'reducer':
      return [
        [step.name, 'cell'],
        [step.dispatch, 'function'],
      ];
    case 'taken':
      return step.names.map((n) => [n, 'derived']);
    case 'hook':
      return step.names.map((n) => [n, 'hook']);
    default:
      return [];
  }
}

function checkNames(declared: [string, NameKind][], names: FormComponent['names'], say: (what: string) => void): void {
  const seen = new Set<string>();
  for (const [name, kind] of declared) {
    if (seen.has(name)) say(`${name} is declared twice, so code that reads it could mean either.`);
    seen.add(name);
    const said = names.get(name);
    if (!said) say(`${name} is declared by a step but is not in names.`);
    else if (said !== kind) say(`names calls ${name} a ${said}, but it is declared as a ${kind}.`);
  }
  for (const name of names.keys()) if (!seen.has(name)) say(`${name} is in names, but nothing declares it.`);
}

function checkCode(names: FormComponent['names'], say: (what: string) => void, walk: (v: CodeVisitor) => void): void {
  /** whether a name means the component's own here, and not one declared further in */
  const own = (scope: Scope, name: string): boolean => names.has(name) && declaringScope(scope, name)?.parent === NO_SCOPE;
  const cell = (name: string, how: string): void => {
    if (names.get(name) !== 'cell') say(`${name} is ${how}, but it is no cell.`);
  };
  walk({
    enter(n) {
      const write = asWrite(n);
      if (write) cell(write.cell, 'written with $write');
      const latest = asLatest(n);
      if (latest) cell(latest, 'read with $latest');
    },
    name(n, place) {
      if (place.role === 'declare' && names.has(n.name) && !own(place.scope, n.name)) say(`${n.name} is declared again further in and hides the component's own.`);
      if (place.role === 'write' && own(place.scope, n.name)) say(`${n.name} is assigned to, which no step stands for. Only $write changes a cell.`);
    },
    label(name) {
      if (names.has(name)) say(`${name} is declared again in the view and hides the component's own.`);
    },
    node(n) {
      if (n.kind === 'slot' && names.get(n.name) !== 'prop') say(`The view shows ${n.name} as markup it is given, but there is no such prop.`);
    },
  });
}

/** A fallback is worked out as the component takes its props: before every step, and with only the props in front of it there. */
function checkFallbacks(c: FormComponent, say: (what: string) => void): void {
  const there = new Set<string>();
  for (const p of c.props) {
    for (const name of p.fallback ? freeNames(p.fallback) : []) {
      if (c.names.has(name) && !there.has(name)) say(`The fallback of ${p.name} reads ${name}, which is not there yet when the props are taken.`);
    }
    there.add(propLocal(p.name));
  }
}

function checkForwards(c: FormComponent, say: (what: string) => void): void {
  const { forwards } = c;
  if (forwards === null) return;
  if (forwards === 'expose' ? !c.steps.some((s) => s.kind === 'expose') : !['element', 'box'].includes(c.names.get(forwards) ?? '')) say(`A parent's ref is said to reach ${forwards}, which is no ref of the component.`);
}

/** The form's own words, and the one name of the language that is written like a variable. */
const NEUTRAL = new Set([WRITE, LATEST, MARKUP, 'undefined']);

/**
 * The names a file's form reads and does not declare: the platform's own (`document`), and, when a reader lost or misnamed
 * something, that. A reader compares them with what its source reads.
 */
export function undeclared(unit: FormUnit): Set<string> {
  const scope = moduleScope(unit);
  const out = new Set<string>();
  const read = (name: string, here: Scope = scope): void => {
    if (!inScope(here, name) && !NEUTRAL.has(name)) out.add(name);
  };
  walkUnit(unit, {
    name: (n, place) => void (place.role !== 'declare' && read(n.name, place.scope)),
    node: (n, here) => void (n.kind === 'component' && !n.picks && read(n.name.split('.')[0]!, here)),
    step: (s) => void ((s.kind === 'context' || s.kind === 'provide') && read(s.context.split('.')[0]!)),
  });
  return out;
}
