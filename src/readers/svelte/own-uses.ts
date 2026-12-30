import * as t from '@babel/types';
import { digest } from '../../form/live/digest.js';
import { isCall } from '../../form/live/tree.js';
import { freeNames } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormUnit } from '../../form/types.js';
import { walkUnit } from '../../form/walk.js';
import type { Report } from './report.js';

/** A function Morph writes into a component that needs it. */
export type OwnFunction = 'toStyle' | 'toStyleObject' | 'toPx' | 'domProps' | 'table';

/** By the exact words of each, as with Morph's own files (own-helpers.ts); `table` is a constant that only they use. */
const OWN: Readonly<Record<string, OwnFunction>> = {
  '84cc0a2a0341cbf618b33d55': 'toStyle',
  a87c541e23710865049b86dc: 'toStyleObject',
  '26a3b90bf610a50d7336e19b': 'toPx',
  // the same without the brackets around what it gives, as the printer writes it
  d81abe5e4e33f7850e3e4306: 'toPx',
  f1fd0b9a5f017cd74ab8787d: 'domProps',
  '88e8b97e40813c5800cfea19': 'table',
  cf7af7136c9dfaefebc64ae1: 'table',
  '2e766166541361c4572b634d': 'table',
  '8e2af98118962f99e1c98a50': 'table',
};

const STANDS_FOR: Readonly<Record<Exclude<OwnFunction, 'table'>, string>> = {
  toStyle: 'it writes a style object as text for Svelte, so the object is read instead',
  toStyleObject: 'it takes a style apart that a parent gives as text, and the form has the object already',
  toPx: 'it adds px where React would, so the number is read instead',
  domProps: 'it gives the props of React their names in the page, so the props are read instead',
};

/**
 * Morph's own functions in the script of one component. They are taken out before it is read, each use is read as what it
 * stands for, and at the end the ones nothing calls any more are gone. One that is still called stays as the code it is.
 */
export class OwnFunctions {
  private readonly kept = new Map<string, { what: OwnFunction; statement: t.Statement }>();

  constructor(
    private readonly source: string,
    private readonly report: Report,
  ) {}

  /** Takes the functions that are Morph's own out of a script, and gives back the rest of it. */
  takeFrom(statements: readonly t.Statement[]): t.Statement[] {
    return statements.filter((s) => {
      const name = nameOf(s);
      const what = name && s.loc ? OWN[digest(this.source.slice(s.loc.start.index, s.loc.end.index))] : undefined;
      if (!name || !what) return true;
      this.kept.set(name, { what, statement: s });
      return false;
    });
  }

  has(what: OwnFunction): boolean {
    return [...this.kept.values()].some((k) => k.what === what);
  }

  /** What this function is given where it is called, or null when the node is anything else. */
  given(node: t.Node, what: OwnFunction): t.Expression[] | null {
    const n = unwrap(node);
    if (!isCall(n) || !t.isIdentifier(n.callee) || this.kept.get(n.callee.name)?.what !== what) return null;
    return n.arguments.every((a) => t.isExpression(a)) ? (n.arguments as t.Expression[]) : null;
  }

  /** Marks a call as read whose function is gone from the form. */
  tookCall(node: t.Node): void {
    const n = unwrap(node);
    this.report.took(node, n, isCall(n) ? n.callee : null);
  }

  /** Decides what is left of them, once the form of the component is there. */
  settle(unit: FormUnit): void {
    const used = new Set<string>();
    walkUnit(unit, { name: (n, place) => void (place.role !== 'declare' && used.add(n.name)) });
    // one of them may use another
    for (const name of used) {
      const own = this.kept.get(name);
      if (own) freeNames(own.statement).forEach((n) => used.add(n));
    }
    for (const [name, { what, statement }] of this.kept) {
      if (used.has(name)) unit.module.push(statement);
      else {
        this.report.leftOut(statement);
        if (what !== 'table') this.report.trust('svelte-own-function', `${name} is written by Morph: ${STANDS_FOR[what]}.`, statement);
      }
    }
  }
}

/** Whether a script has a function Morph writes. */
export function holdsOwn(source: string, statements: readonly t.Statement[], what: OwnFunction): boolean {
  return statements.some((s) => nameOf(s) !== null && s.loc && OWN[digest(source.slice(s.loc.start.index, s.loc.end.index))] === what);
}

function nameOf(s: t.Statement): string | null {
  if (t.isFunctionDeclaration(s)) return s.id?.name ?? null;
  const [d] = t.isVariableDeclaration(s, { kind: 'const' }) && s.declarations.length === 1 ? s.declarations : [];
  return d && t.isIdentifier(d.id) ? d.id.name : null;
}
