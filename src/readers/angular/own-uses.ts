import * as t from '@babel/types';
import { isCall } from '../../form/live/tree.js';
import { freeNames } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormUnit } from '../../form/types.js';
import { walkUnit } from '../../form/walk.js';
import { FUNCTION_STANDS_FOR, ownFunction, type OwnFunction } from './own-helpers.js';
import type { Report } from './report.js';

/**
 * Morph's own functions in one file. They are taken out before it is read, each use is read as what it stands for, and at
 * the end the ones nothing calls any more are gone. One that is still called stays as the code it is.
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
      const name = t.isFunctionDeclaration(s) ? s.id?.name : undefined;
      const what = name && s.loc ? ownFunction(this.source.slice(s.loc.start.index, s.loc.end.index)) : null;
      if (!name || !what) return true;
      this.kept.set(name, { what, statement: s });
      return false;
    });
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

  /** Decides what is left of them, once the form is there. */
  settle(unit: FormUnit): void {
    const used = new Set<string>();
    walkUnit(unit, { name: (n, place) => void (place.role !== 'declare' && used.add(n.name)) });
    for (const name of used) {
      const own = this.kept.get(name);
      if (own) freeNames(own.statement).forEach((n) => used.add(n));
    }
    for (const [name, { what, statement }] of this.kept) {
      if (used.has(name)) unit.module.push(statement);
      else {
        this.report.leftOut(statement);
        this.report.trust('angular-own-function', `${name} is written by Morph: ${FUNCTION_STANDS_FOR[what]}.`, statement);
      }
    }
  }
}
