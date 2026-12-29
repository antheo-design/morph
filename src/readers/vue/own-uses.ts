import * as t from '@babel/types';
import { freeNames } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormUnit } from '../../form/types.js';
import { walkUnit } from '../../form/walk.js';
import { NEEDS_VUE, ownFunction, STANDS_FOR, type OwnFunction } from './own-helpers.js';
import type { Report } from './report.js';
import { isCall } from '../../form/live/tree.js';

interface Kept {
  what: OwnFunction;
  statements: t.Statement[];
}

/**
 * Morph's own functions in one file. They are taken out before the file is read, each use is read as what it stands for,
 * and at the end the ones nothing calls any more are gone. One that is still called somewhere stays as the code it is.
 */
export class OwnHelpers {
  private readonly kept = new Map<string, Kept>();

  constructor(
    private readonly source: string,
    private readonly report: Report,
  ) {}

  get names(): Iterable<string> {
    return this.kept.keys();
  }

  /** Takes the functions that are Morph's own out of a script, and gives back the rest of it. */
  takeFrom(statements: t.Statement[]): t.Statement[] {
    const out: t.Statement[] = [];
    for (let i = 0; i < statements.length; i++) {
      const s = statements[i]!;
      const three = statements.slice(i, i + 3);
      const name = nameOf(s);
      if (name !== null && t.isVariableDeclaration(s, { kind: 'let' }) && three.length === 3 && this.known(three) === 'keepFocus') {
        this.kept.set(name, { what: 'keepFocus', statements: three });
        i += 2;
        continue;
      }
      const what = name === null || t.isTSDeclareFunction(s) ? null : this.known([s]);
      if (name === null || what === null) {
        out.push(s);
        continue;
      }
      // the lines above that only give its types go with it
      const types: t.Statement[] = [];
      while (t.isTSDeclareFunction(out.at(-1)) && nameOf(out.at(-1)!) === name) types.unshift(out.pop()!);
      this.kept.set(name, { what, statements: [...types, s] });
    }
    return out;
  }

  private known(statements: t.Statement[]): OwnFunction | null {
    const from = statements[0]!.loc;
    const to = statements.at(-1)!.loc;
    return from && to ? ownFunction(this.source.slice(from.start.index, to.end.index)) : null;
  }

  /** Whether a name written in code is this function. */
  is(node: t.Node, what: OwnFunction): boolean {
    const n = unwrap(node);
    return t.isIdentifier(n) && this.kept.get(n.name)?.what === what;
  }

  /** What this function is given where it is called, or null when the node is anything else. */
  given(node: t.Node, what: OwnFunction): t.Expression[] | null {
    const n = unwrap(node);
    if (!isCall(n) || !t.isExpression(n.callee) || !this.is(n.callee, what)) return null;
    return n.arguments.filter((a): a is t.Expression => t.isExpression(a));
  }

  /** Marks a call as read whose function is gone from the form. */
  tookCall(node: t.Node): void {
    const n = unwrap(node);
    this.report.took(node, n, isCall(n) ? n.callee : null);
  }

  /** Decides what is left of them, once the form of the file is there. */
  settle(unit: FormUnit): void {
    const used = new Set<string>();
    walkUnit(unit, { name: (n, place) => void (place.role !== 'declare' && used.add(n.name)) });
    // one of them may call another
    for (const name of used) this.kept.get(name)?.statements.forEach((s) => freeNames(s).forEach((n) => used.add(n)));
    for (const [name, { what, statements }] of this.kept) {
      const [first] = statements;
      if (!used.has(name)) {
        statements.forEach((s) => this.report.leftOut(s));
        this.report.trust('vue-own-helper', `${what === 'keepFocus' ? 'This' : name} is written by Morph: ${STANDS_FOR[what]}.`, first!);
      } else if (NEEDS_VUE.has(what)) {
        this.report.loseAll('vue-own-helper', `${name} works on the nodes Vue makes, and it is used here in a way that has no reading.`, statements.at(-1)!);
      } else unit.module.push(...statements);
    }
  }
}

function nameOf(s: t.Statement): string | null {
  if (t.isFunctionDeclaration(s) || t.isTSDeclareFunction(s)) return s.id?.name ?? null;
  const [d] = t.isVariableDeclaration(s) && s.declarations.length === 1 ? s.declarations : [];
  return d && t.isIdentifier(d.id) ? d.id.name : null;
}
