import * as t from '@babel/types';
import { declaredBy, namesOf } from '../form/scope.js';
import type { At, FormStep } from '../form/types.js';
import type { Bench } from './bench.js';
import { bare, isUse, placeOf, walk } from './forms.js';
import type { Owner, Placed } from './project.js';
import { quote } from './say.js';
import type { UnitScope } from './scope.js';
import { open } from './sheet.js';
import { CALLBACK_METHODS } from './standard.js';

/** A name that code reads while a file or component is set up, on a line above the one that declares it. */
interface TooEarly {
  name: string;
  at: At;
  /** what the code that reads it brings itself, which tells the same line in the original */
  reader: string;
  /** it may be a `function` declaration, which is there from the start; the forms write those like `const f = function …` */
  mayBeThere: boolean;
}

/** One thing that is set up: the code that runs then, and the names that are there from then on. */
interface Line {
  runs: t.Node[];
  declares: string[];
  at: At | null;
  /** a call that stands inside another line, `useColorScheme() === 'dark'`: it is a line of its own only in the form */
  mayBeInside?: boolean;
}

/**
 * The names a component reads before they are there: `useClickOutside(root, close)` above `const close = …`. JavaScript
 * throws there and the component never shows. The forms name what each part holds and not when, so this looks at the order.
 *
 * Only code that runs right then counts. What stands in a function runs later, unless the function is called on the spot
 * (`list.map(…)`) or the framework calls it at once.
 *
 * A form also gathers what stands apart: a list and the loop that fills it are one value, on the line of the list. What the
 * loop reads then seems early in the original as well, and the original runs, so that says nothing about the output.
 */
export function checkOrder({ sheet }: Bench, source: Placed<Owner>, { of, file }: Placed<Owner>): void {
  const alsoThere = new Set(tooEarly(source.of, source.file).map(sameRead));
  for (const early of tooEarly(of, file)) {
    if (alsoThere.has(sameRead(early))) continue;
    const { name, at, mayBeThere } = early;
    if (mayBeThere) sheet.outside.add(`${quote(name)} is a \`function\` declaration, so it is there above its own line too (${at.file}:${at.line}).`);
    else sheet.check({ id: `order/${name}`, about: 'module', what: `${quote(name)} is there when it is read`, output: at }, () => open(`${file.says} reads ${quote(name)} above the line that declares it, and JavaScript throws there.`));
  }
}

const sameRead = ({ name, reader }: TooEarly): string => `${name} in ${reader}`;

function tooEarly(of: Owner, file: UnitScope): TooEarly[] {
  const functions = new Set(of.steps.flatMap((s) => (s.kind === 'function' && !s.deps && t.isFunctionExpression(s.node) ? [s.name] : [])));
  return [...early(file.unit.module.map(atModule)), ...early(of.steps.map((s) => ({ runs: atOnce(s, file), declares: declaredIn(s), at: s.at, mayBeInside: MAY_BE_INSIDE.has(s.kind) })), functions)];
}

function early(lines: readonly Line[], functions: ReadonlySet<string> = new Set()): TooEarly[] {
  const from = new Map<string, { at: At; place: number; mayBeInside: boolean }>();
  for (const [place, { declares, at, mayBeInside = false }] of lines.entries()) if (at) for (const name of declares) from.set(name, { at, place, mayBeInside });
  return lines.flatMap(({ runs, declares, at }, place) => {
    const found: TooEarly[] = [];
    if (!at) return found;
    for (const code of runs) {
      eachRead(code, (node) => {
        const { name } = node;
        const there = from.get(name);
        if (!there || there.at.file !== at.file || !isBefore(at, there.at)) return;
        // the call inside a line runs before the rest of it, and the form has it first
        if (there.mayBeInside && there.place < place) return;
        found.push({ name, at: placeOf(node, at)!, reader: declares.join(), mayBeThere: functions.has(name) });
      });
    }
    return found;
  });
}

/** The steps that a call inside another line becomes. */
const MAY_BE_INSIDE: ReadonlySet<FormStep['kind']> = new Set(['hook', 'id', 'context']);

const isBefore = (a: At, b: At): boolean => a.line < b.line || (a.line === b.line && a.column < b.column);

/** Every name that is read when a piece of code runs, without the ones in functions that run later. */
function eachRead(code: t.Node, visit: (name: t.Identifier) => void): void {
  walk(code, (n, parent) => {
    if (t.isFunction(n)) return n === code || isCalledHere(n, parent);
    if (t.isIdentifier(n) && isUse(n, parent)) visit(n);
    return true;
  });
}

function isCalledHere(fn: t.Node, parent: t.Node | null): boolean {
  if (!t.isCallExpression(parent) && !t.isOptionalCallExpression(parent)) return false;
  const callee = bare(parent.callee);
  if (callee === fn) return true;
  return (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && t.isIdentifier(callee.property) && CALLBACK_METHODS.has(callee.property.name);
}

function atModule(s: t.Statement): Line {
  const inner = (t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s)) && s.declaration ? s.declaration : s;
  if (t.isFunction(inner) || t.isTSInterfaceDeclaration(inner) || t.isTSTypeAliasDeclaration(inner)) return { runs: [], declares: [], at: placeOf(s, null) };
  return { runs: [inner], declares: declaredBy(inner), at: placeOf(s, null) };
}

/** What a step runs on the spot. */
function atOnce(s: FormStep, file: UnitScope): t.Node[] {
  const { source } = file.unit;
  switch (s.kind) {
    case 'cell':
    case 'box':
      return s.init ? [s.init] : [];
    case 'reducer':
      return [s.reduce, s.init].filter((n) => !t.isFunction(bare(n)));
    case 'derived':
      // `computed` and `$derived` are worked out when something asks for them, which is after the setup
      return file.live && s.memo && !s.deps ? [] : [s.value];
    case 'taken':
      return [s.value];
    case 'provide':
      // Angular's providers stand above the class, and their factory runs when something inside asks, after the class is made
      return source === 'angular' ? [] : [s.value];
    case 'hook':
      return [s.call];
    case 'effect': {
      const runs = s.when === 'render' || s.when === 'before-update' ? [s.body] : [];
      // React and Vue read the list where the effect is written; Svelte and Angular follow it when it runs
      return Array.isArray(s.deps) && (source === 'react' || source === 'react-native' || source === 'vue') ? [...s.deps, ...runs] : runs;
    }
    case 'run':
      return s.statements;
    default:
      return [];
  }
}

/** The names a step brings. */
function declaredIn(s: FormStep): string[] {
  switch (s.kind) {
    case 'cell':
    case 'derived':
    case 'element':
    case 'box':
    case 'id':
    case 'context':
    case 'function':
      return [s.name];
    case 'reducer':
      return [s.name, s.dispatch];
    case 'taken':
      return s.names;
    case 'hook':
      return namesOf(s.pattern);
    default:
      return [];
  }
}
