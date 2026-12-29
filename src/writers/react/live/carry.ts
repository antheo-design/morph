import * as t from '@babel/types';
import { writeCell } from '../../../form/names.js';
import { copy, freeNames } from '../../../form/rename.js';
import { unwrap } from '../../../form/scope.js';
import { walkCode, type CodeVisitor, type Place } from '../../../form/walk.js';
import type { Owner } from './flow.js';
import { capital, type Names } from './names.js';
import type { Need } from './remedy.js';

/** A cell's new value kept in a local of the function that writes it, for the reads after the write. */
export interface Carry {
  /** the writes that give the local its value */
  writes: ReadonlySet<t.CallExpression>;
  /** it never changes once it is there, so code that runs later may read it */
  fixed: boolean;
  /** what a read of the cell becomes */
  read(): t.Expression;
}

interface Planned extends Carry {
  cell: string;
  name: string | null;
  /** the statement a `let` stands in front of; null where the one write itself declares a `const`, or needs no name */
  before: t.Statement | null;
}

const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);

/** Plans and writes the locals that carry a new value. Where a function has no place for one, there is no plan. */
export class Carries {
  /** local names that are given another value somewhere */
  readonly reassigned = new Set<string>();
  private readonly parents = new Map<t.Node, t.Node>();
  private readonly plans = new Map<Owner, Map<string, Planned>>();
  /** names a function and what is in it declare, and how often */
  private readonly declared = new Map<Owner['fn'], Map<string, number>>();
  /** statements that go in front of one, and those that take its place */
  private readonly before = new Map<t.Statement, t.Statement[]>();
  private readonly instead = new Map<t.Statement, t.Statement[]>();

  constructor(
    walk: (v: CodeVisitor) => void,
    private readonly names: Names,
  ) {
    walk({
      enter: (n, place) => void (place.parent && this.parents.set(n, place.parent)),
      name: (n, place) => void (place.role === 'write' && this.reassigned.add(n.name)),
    });
  }

  /** The plan for one cell in one function, for the reads that come after its writes there. Null: a local cannot be exact. */
  plan(owner: Owner, cell: string, reads: readonly Need[]): Carry | null {
    const own = this.plans.get(owner) ?? new Map<string, Planned>();
    this.plans.set(owner, own);
    const known = own.get(cell);
    const writes = new Set<t.CallExpression>();
    let sure = true;
    for (const r of reads) {
      const pending = r.state.pending.get(cell);
      // nothing but this function wrote it, no time has passed since, and without a write the old value is still the value
      if (!pending?.by || pending.waited || (!pending.sure && r.state.later)) return this.drop(own, cell);
      pending.by.forEach((w) => writes.add(w));
      sure &&= pending.sure;
    }
    const nodes = reads.map((r) => r.node);
    const made = (sure && writes.size === 1 && this.single(owner, cell, [...writes][0]!, nodes, known)) || this.running(owner, cell, writes, nodes, known);
    if (!made) return this.drop(own, cell);
    own.set(cell, made);
    return made;
  }

  private drop(own: Map<string, Planned>, cell: string): null {
    own.delete(cell);
    return null;
  }

  /** A cell with a ref beside it is read there. */
  forget(cell: string): void {
    for (const own of this.plans.values()) own.delete(cell);
  }

  of(need: Pick<Need, 'owner' | 'name'>): Carry | undefined {
    return this.plans.get(need.owner)?.get(need.name);
  }

  /** One write as a statement of its own, and every read after it in the same block: `const nextOpen = !open;` */
  private single(owner: Owner, cell: string, write: t.CallExpression, reads: readonly t.Node[], known?: Planned): Planned | null {
    const [statement, block] = this.statementOf(write);
    if (!statement || !block || !t.isExpressionStatement(statement) || unwrap(statement.expression) !== write) return null;
    const at = block.body.indexOf(statement);
    if (!reads.every((r) => block.body.findIndex((s) => this.isIn(r, s)) > at)) return null;
    const value = write.arguments[1] as t.Expression;
    const writes = new Set([write]);
    // written in the place of a name; inside the code of a derived value a name says more than `5 * 2`
    const plain = reads.every((r) => t.isIdentifier(r, { name: cell }) || t.isCallExpression(r));
    if (plain && this.isSettled(owner, value)) return { cell, writes, fixed: true, name: null, before: null, read: () => copy(value) };
    const name = known?.name ?? this.nameFor(owner, cell);
    return { cell, writes, fixed: true, name, before: null, read: () => t.identifier(name) };
  }

  /** Several writes, or one that may not happen: `let nextCount = count;` in front of all, and every write sets it too. */
  private running(owner: Owner, cell: string, writes: ReadonlySet<t.CallExpression>, reads: readonly t.Node[], known?: Planned): Planned | null {
    const paths = [...writes, ...reads].map((n) => this.pathTo(n, owner));
    const first = paths[0] ?? [];
    let before: t.Statement | null = null;
    for (const [depth, { block }] of first.entries()) {
      const steps = paths.map((p) => p[depth]);
      if (!steps.every((s) => s?.block === block)) break;
      before = steps.map((s) => s!.statement).sort((a, b) => block.body.indexOf(a) - block.body.indexOf(b))[0]!;
      if (new Set(steps.map((s) => s!.statement)).size > 1) break;
    }
    if (!before) return null;
    const name = known?.name ?? this.nameFor(owner, cell);
    return { cell, writes, fixed: false, name, before, read: () => t.identifier(name) };
  }

  private nameFor(owner: Owner, cell: string): string {
    return this.names.near(`next${capital(cell)}`, owner.fn);
  }

  /** A value that can simply be written again: a literal, or a local that is never given another one and has its name to itself. */
  private isSettled(owner: Owner, value: t.Expression): boolean {
    const v = unwrap(value);
    if (t.isStringLiteral(v) || t.isNumericLiteral(v) || t.isBooleanLiteral(v) || t.isNullLiteral(v)) return true;
    return t.isIdentifier(v) && this.declaredIn(owner).get(v.name) === 1 && !this.reassigned.has(v.name);
  }

  private declaredIn(owner: Owner): Map<string, number> {
    let names = this.declared.get(owner.fn);
    if (!names) {
      const found = new Map<string, number>();
      walkCode(owner.fn, { name: (n, place) => void (place.role === 'declare' && found.set(n.name, (found.get(n.name) ?? 0) + 1)) });
      names = found;
      this.declared.set(owner.fn, names);
    }
    return names;
  }

  /** Whether a function has a local called like something the code names, so the code would mean something else there. */
  hides(owner: Owner, code: t.Expression): boolean {
    const own = this.declaredIn(owner);
    return [...freeNames(code)].some((n) => own.has(n));
  }

  /** The statement of a block a node is in, the innermost. */
  private statementOf(node: t.Node): [t.Statement | null, t.BlockStatement | null] {
    let n = node;
    for (let up = this.parents.get(n); up; n = up, up = this.parents.get(n)) if (t.isBlockStatement(up)) return [n as t.Statement, up];
    return [null, null];
  }

  private isIn(node: t.Node, outer: t.Node): boolean {
    for (let n: t.Node | undefined = node; n; n = this.parents.get(n)) if (n === outer) return true;
    return false;
  }

  /** The blocks around a node from the function's own inwards, up to the first loop or inner function: a `let` has to stand outside those. */
  private pathTo(node: t.Node, owner: Owner): { block: t.BlockStatement; statement: t.Statement }[] {
    let path: { block: t.BlockStatement; statement: t.Statement }[] = [];
    for (let n = node; n !== owner.fn; ) {
      const up = this.parents.get(n);
      if (!up) return [];
      if (t.isBlockStatement(up)) path.unshift({ block: up, statement: n as t.Statement });
      if (LOOPS.has(up.type) || (t.isFunction(up) && up !== owner.fn)) path = [];
      n = up;
    }
    return path;
  }

  /** Writes one write that a local goes with, after everything in it is written. */
  written(node: t.CallExpression, write: { cell: string; value: t.Expression }, place: Place): void {
    for (const own of this.plans.values()) {
      const plan = own.get(write.cell);
      if (!plan?.name || !plan.writes.has(node)) continue;
      const name = plan.name;
      let statement = this.parents.get(node);
      while (statement && t.isExpression(statement)) statement = this.parents.get(statement);
      const alone = t.isExpressionStatement(statement) && unwrap(statement.expression) === node ? statement : null;
      if (plan.before === null) {
        const local = t.identifier(name);
        if (needsType(write.value)) local.typeAnnotation = t.tsTypeAnnotation(t.tsTypeQuery(t.identifier(write.cell)));
        this.instead.set(alone!, [t.variableDeclaration('const', [t.variableDeclarator(local, write.value)]), t.expressionStatement(writeCell(write.cell, t.identifier(name)))]);
        continue;
      }
      const start = this.before.get(plan.before) ?? [];
      if (!start.some((s) => t.isVariableDeclaration(s) && t.isIdentifier(s.declarations[0]!.id, { name }))) {
        start.push(t.variableDeclaration('let', [t.variableDeclarator(t.identifier(name), t.identifier(write.cell))]));
        this.before.set(plan.before, start);
      }
      const set = t.assignmentExpression('=', t.identifier(name), write.value);
      if (alone) this.instead.set(alone, [t.expressionStatement(set), t.expressionStatement(writeCell(write.cell, t.identifier(name)))]);
      else place.replace(writeCell(write.cell, set));
    }
  }

  /** A statement that is the whole body of an `if` or a loop: two need a block. */
  settleAlone(statement: t.ExpressionStatement, place: Place): void {
    const own = this.instead.get(statement);
    if (own) place.replace(t.blockStatement(own));
  }

  /** Puts the new statements of a block in, after all in it is written. */
  settle(block: t.BlockStatement): void {
    block.body = block.body.flatMap((s) => {
      const own = this.instead.get(s) ?? [s];
      const [first] = own;
      if (first && first !== s && s.leadingComments) first.leadingComments = s.leadingComments;
      return [...(this.before.get(s) ?? []), ...own];
    });
  }
}

/** Code whose type, left alone, is not the cell's: `[]`, `{ kind: 'open' }`, `null`, a function with parameters. */
function needsType(value: t.Expression): boolean {
  const v = unwrap(value);
  if (t.isConditionalExpression(v)) return needsType(v.consequent) || needsType(v.alternate);
  if (t.isLogicalExpression(v)) return needsType(v.left) || needsType(v.right);
  return t.isObjectExpression(v) || t.isArrayExpression(v) || t.isNullLiteral(v) || t.isFunction(v) || t.isIdentifier(v, { name: 'undefined' });
}
