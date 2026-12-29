import * as t from '@babel/types';
import { bare } from '../../elements/file.js';
import { all, any, not, type Formula } from '../world.js';
import { conditionOf, equals } from './conditions.js';
import { inBlock, returnsOf, type Place } from './place.js';

type Run = (block: readonly t.Statement[], when: Formula, at: Place) => Formula | null;

/** The statements of a branch, and the place in it: its own constants have names only there. */
const inside = (branch: t.Statement, at: Place): [statements: readonly t.Statement[], at: Place] => (t.isBlockStatement(branch) ? [branch.body, inBlock(branch, at)] : [[branch], at]);

/**
 * What a function of the project gives back: its value, or one of several after its `if`s. False when it does more than
 * that, and then what was given so far is not all of it.
 */
export function returned(fn: t.Function, place: Place, give: (value: t.Expression, at: Place, when: Formula) => void): boolean {
  if (t.isExpression(fn.body)) {
    give(fn.body, place, true);
    return true;
  }
  const run: Run = (statements, when, at) => {
    // gives back when the statements after these still run
    let on = when;
    for (const s of statements) {
      if (t.isReturnStatement(s)) {
        if (s.argument) give(s.argument, at, on);
        return false;
      }
      if (t.isIfStatement(s)) {
        const test = conditionOf(s.test, at);
        const yes = branch(s.consequent, all(on, test), at);
        const no = s.alternate ? branch(s.alternate, all(on, not(test)), at) : all(on, not(test));
        if (yes === null || no === null) return null;
        on = any(yes, no);
      } else if (t.isSwitchStatement(s)) {
        const cases = switched(s, at, on, run);
        if (cases === null) return null;
        on = cases;
      } else if (!t.isVariableDeclaration(s, { kind: 'const' })) return null;
    }
    return on;
  };
  const branch = (one: t.Statement, when: Formula, at: Place): Formula | null => {
    const [statements, there] = inside(one, at);
    return run(statements, when, there);
  };
  return returnsOf(fn).length > 0 && run(fn.body.body, true, place) !== null;
}

function switched(s: t.SwitchStatement, at: Place, on: Formula, run: Run): Formula | null {
  let waiting: Formula = false;
  let rest: Formula = on;
  let after: Formula = false;
  for (const c of s.cases) {
    if (c.test) {
      const value = bare(c.test);
      const holds = t.isStringLiteral(value) ? equals(s.discriminant, value.value, at) : null;
      if (holds === null) return null;
      waiting = any(waiting, all(rest, holds));
      rest = all(rest, not(holds));
    } else {
      // the default has to come last to be read in one go
      if (c !== s.cases[s.cases.length - 1]) return null;
      waiting = any(waiting, rest);
      rest = false;
    }
    if (!c.consequent.length) continue;
    const breaks = c.consequent.some((x) => t.isBreakStatement(x));
    // `case 'a': { … }` has constants of its own, and `case 'a': const x = …` those of the whole switch
    const [only, ...more] = c.consequent;
    const [statements, there] = only && !more.length ? inside(only, inBlock(s, at)) : [c.consequent.flatMap((x) => (t.isBlockStatement(x) ? x.body : [x])), inBlock(s, at)];
    const left = run(statements.filter((x) => !t.isBreakStatement(x)), waiting, there);
    if (left === null) return null;
    if (breaks) after = any(after, left);
    waiting = breaks ? false : left;
  }
  return any(after, waiting, rest);
}
