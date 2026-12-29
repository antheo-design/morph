import * as t from '@babel/types';
import { atOf } from '../../../form/at.js';
import { asLatest, asWrite, latestOf, writeCell } from '../../../form/names.js';
import { copy } from '../../../form/rename.js';
import { childrenOf, isTypeOnly, unwrap } from '../../../form/scope.js';
import type { At, FormComponent, FormHook, FormSource, FormStep } from '../../../form/types.js';
import { walkCode, walkComponent, walkHook, type CodeVisitor, type Place } from '../../../form/walk.js';
import { Carries } from './carry.js';
import { Facts, type Derived } from './facts.js';
import { Flow, type Owner, type Read, type Write } from './flow.js';
import { capital, type Names } from './names.js';
import { isPure } from './pure.js';
import type { State } from './state.js';

export interface Asked {
  names: Names;
  file: string;
  source: FormSource;
  /** says a difference that is left, with its place */
  note(code: string, message: string, at: At): void;
  /** says what React has no way to do; the file is not written then */
  refuse(code: string, message: string, at: At): void;
}

/** A read of a cell, prop or value of a hook that may not have the value of now: the read itself, or a derived value's own. */
export interface Need {
  name: string;
  node: t.Node;
  state: State;
  owner: Owner;
}

/**
 * Makes live code mean the same in React, where code sees the values of its render. Every read the flow (flow.ts) found late
 * gets the simplest form that is exact:
 *
 *   setCount((prev) => prev + 1)               a write worked out from the value it replaces
 *   const nextOpen = !open; setOpen(nextOpen)  a read after a write of the same function (carry.ts)
 *   openRef.current, set by changeOpen         a read after somebody else's write, or once time has passed
 *   onCloseRef.current                         a prop or a hook's value read later
 *
 * A derived value is worked out again from its sources, each read in one of these ways.
 */
export function remedy(of: FormComponent | FormHook, asked: Asked): void {
  new Remedy(of, asked).apply();
}

/** Longer code than this is not written twice: it becomes a function. */
const SHORT = 14;

class Remedy {
  private readonly facts: Facts;
  private readonly flow: Flow;
  private readonly carries: Carries;
  /** cells with a ref beside them */
  private readonly mirrored = new Map<string, { ref: string; change: string }>();
  /** other names with a ref that is brought up to date after every render */
  private readonly latest = new Map<string, string>();
  /** derived values worked out by a function */
  private readonly functions = new Map<string, string>();
  /** writes whose value is worked out on the spot, not by an updater */
  private readonly eager = new Set<t.CallExpression>();
  private readonly reassigned: ReadonlySet<string>;

  constructor(
    private readonly of: FormComponent | FormHook,
    private readonly asked: Asked,
  ) {
    this.facts = new Facts(of, asked.source);
    this.flow = new Flow(this.facts);
    this.carries = new Carries((v) => this.walk(v), asked.names);
    this.reassigned = this.carries.reassigned;
    this.decide();
  }

  // What each read needs

  private decide(): void {
    for (;;) {
      const before = this.size();
      const needs = [...this.flow.reads.values()].filter((r) => !this.updates(r)).flatMap((r) => this.needs(r.name, r));
      const groups = new Map<Owner, Map<string, Need[]>>();
      for (const n of needs) {
        if (this.facts.kind(n.name) !== 'cell') {
          if (n.state.later) this.follow(n.name);
        } else if (!this.mirrored.has(n.name)) {
          const own = groups.get(n.owner) ?? new Map<string, Need[]>();
          groups.set(n.owner, own.set(n.name, [...(own.get(n.name) ?? []), n]));
        }
      }
      for (const [owner, cells] of groups) {
        for (const [cell, reads] of cells) {
          const carry = this.mirrored.has(cell) ? null : this.carries.plan(owner, cell, reads);
          if (!carry) this.mirror(cell);
          else carry.writes.forEach((w) => this.eager.add(w));
        }
      }
      for (const w of this.flow.writes.values()) if (this.mirrored.has(w.cell) || !this.canUpdate(w)) this.eager.add(w.node);
      if (this.size() === before) return;
    }
  }

  private size(): number {
    return this.mirrored.size + this.latest.size + this.eager.size;
  }

  private mirror(cell: string): void {
    if (this.mirrored.has(cell)) return;
    // a state beside a prop of its name has a number, which the printed file does not show
    const base = cell.replace(/\d+$/, '');
    const shown = this.facts.kind(base) === 'prop' ? base : cell;
    this.mirrored.set(cell, { ref: this.asked.names.fresh(`${shown}Ref`), change: this.asked.names.fresh(`change${capital(shown)}`) });
    this.carries.forget(cell);
  }

  private follow(name: string): void {
    const shown = this.facts.kind(name) === 'prop' && this.facts.kind(`${name}2`) === 'cell' ? `${name}Prop` : name;
    if (!this.latest.has(name)) this.latest.set(name, this.asked.names.fresh(`${shown}Ref`));
  }

  /** The late reads behind one read: itself, or those of the values a derived one comes from. */
  private needs(name: string, at: Pick<Read, 'node' | 'state' | 'owner'>): Need[] {
    const step = this.facts.derived.get(name);
    if (step) return this.sourcesOf(step).flatMap((n) => this.needs(n, at));
    return this.isLate(name, at.state) ? [{ name, node: at.node, state: at.state, owner: at.owner }] : [];
  }

  /** The changing names a derived value reads itself. */
  private sourcesOf(step: Derived): string[] {
    if (step.deps === 'mount') return [];
    const names: string[] = [];
    walkCode(step.value, { name: (n, place) => void (place.role === 'read' && this.facts.changes(n.name) && names.push(n.name)) });
    return [...new Set(names)];
  }

  private isLate(name: string, s: State): boolean {
    return s.pending.has(name) || s.later;
  }

  /** The write a read is a part of the new value of, when it is of the same cell and not eager: it is the updater's parameter. */
  private updates(r: Read): boolean {
    const [write] = r.inside;
    return write !== undefined && asWrite(write)?.cell === r.name && !this.eager.has(write);
  }

  /** Whether React may work the new value out itself, later or twice. A write that reads nothing late needs no such thing. */
  private canUpdate(w: Write): boolean {
    const { value } = asWrite(w.node)!;
    const own = [...this.flow.reads.values()].filter((r) => r.inside[0] === w.node && r.name === w.cell);
    if (!own.some((r) => r.latest || this.isLate(r.name, r.state))) return true;
    return isPure(value, (name, node) => {
      if (name === w.cell) return false;
      if (this.reassigned.has(name)) return true;
      const r = this.flow.reads.get(node);
      return r !== undefined && this.needs(name, r).some((n) => !this.carries.of(n)?.fixed);
    });
  }

  // How each read is written

  /** The value a name has at a moment. */
  private valueAt(name: string, at: Pick<Read, 'node' | 'state' | 'owner'>): t.Expression {
    const step = this.facts.derived.get(name);
    if (step) return this.needs(name, at).length ? this.again(step, at) : t.identifier(name);
    if (!this.isLate(name, at.state)) return t.identifier(name);
    const mirror = this.mirrored.get(name);
    if (mirror) return current(mirror.ref);
    if (this.latest.has(name)) return current(this.latest.get(name)!);
    const carry = this.carries.of({ name, owner: at.owner });
    return carry ? carry.read() : t.identifier(name);
  }

  /** A derived value worked out again: its code where that is short, else a call of the function that holds it. */
  private again(step: Derived, at: Pick<Read, 'node' | 'state' | 'owner'>): t.Expression {
    if (sizeOf(step.value) <= SHORT && !this.carries.hides(at.owner, step.value)) {
      return walkCode(copy(step.value), { name: (n, place) => this.put(n, place, this.valueAt(n.name, at)) });
    }
    let fn = this.functions.get(step.name);
    if (!fn) {
      fn = this.asked.names.fresh(`${step.name}Of`);
      this.functions.set(step.name, fn);
    }
    return t.callExpression(t.identifier(fn), this.sourcesOf(step).map((n) => this.valueAt(n, at)));
  }

  private put(node: t.Node, place: Place, value: t.Expression): void {
    if (place.role !== 'read' || (t.isIdentifier(value) && t.isIdentifier(node, { name: value.name }))) return;
    if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
    place.replace(value);
  }

  /**
   * The source runs an effect once, after everything that was written before it; React runs it with the values of its render and
   * then again. One that starts by leaving when the value is not there yet has not done anything the first time.
   */
  private runsAgain(): void {
    for (const [s, names] of this.flow.again) {
      if (s.kind !== 'effect') continue;
      const guards = s.body.body.slice(0, s.body.body.findIndex((x) => !t.isIfStatement(x) && !t.isVariableDeclaration(x)) + 1 || undefined).filter((x) => t.isIfStatement(x));
      const asked = new Set(guards.flatMap((g) => this.facts.readBy((g as t.IfStatement).test)).flatMap((n) => [n, ...this.facts.sources(n)]));
      const left = [...names].filter((n) => !asked.has(n));
      if (left.length) this.asked.note('react-effect-again', `${left.join(' and ')} ${left.length > 1 ? 'are' : 'is'} set just before this effect first runs. The source runs it once with the new value, React with the old one and then again.`, s.at);
    }
  }

  apply(): void {
    const { names } = this.asked;
    this.runsAgain();
    // all at once and after every decision: what a read becomes is worked out on the code as it was
    const values = new Map<t.Node, t.Expression>();
    const reads = [...this.flow.reads.values()];
    // one read by the updater's parameter, and the others of the same new value are too: they are the same value
    const updaters = new Set(reads.filter((r) => this.updates(r) && (r.latest || this.isLate(r.name, r.state))).map((r) => r.inside[0]));
    for (const r of reads) {
      if (!this.updates(r)) {
        this.warn(r);
        values.set(r.node, this.valueAt(r.name, r));
      } else if (updaters.has(r.inside[0])) values.set(r.node, latestOf(r.name));
    }
    this.walk({
      enter: (n, place) => {
        const value = asLatest(n) === null ? undefined : values.get(n);
        if (value) place.replace(value);
      },
      name: (n, place) => {
        const value = values.get(n);
        if (value) this.put(n, place, value);
      },
      leave: (n, place) => {
        const write = asWrite(n);
        if (write && this.flow.writes.has(n as t.CallExpression)) {
          const mirror = this.mirrored.get(write.cell);
          if (mirror) place.replace(t.callExpression(t.identifier(mirror.change), [write.value]));
          else this.carries.written(n as t.CallExpression, write, place);
        } else if (t.isBlockStatement(n)) this.carries.settle(n);
        else if (t.isExpressionStatement(n) && !t.isBlockStatement(place.parent)) this.carries.settleAlone(n, place);
      },
    });
    for (const s of this.of.steps) if (s.kind === 'function' && this.flow.kept.has(s.name) && !s.deps) s.deps = 'mount';
    this.addSteps(names, this.settersInRefs());
  }

  /**
   * React calls a ref's function again whenever it is another function, so one that sets a cell is given as it is and kept.
   * Gives back the cells those are.
   */
  private settersInRefs(): Set<string> {
    const kept = new Set<string>();
    if (!('view' in this.of)) return kept;
    walkComponent(this.of, {
      node: (n) => {
        if ((n.kind !== 'element' && n.kind !== 'component') || !t.isArrowFunctionExpression(n.ref)) return;
        const { body, params } = n.ref;
        const [cell] = [...this.mirrored].find(([, m]) => t.isCallExpression(body) && t.isIdentifier(body.callee, { name: m.change }) && t.isIdentifier(params[0]) && t.isIdentifier(body.arguments[0], { name: params[0].name })) ?? [];
        if (!cell) return;
        kept.add(cell);
        n.ref = t.identifier(this.mirrored.get(cell)!.change);
      },
    });
    return kept;
  }

  /** Nothing in React says what a hook's value became before the next render. */
  private warn(r: Read): void {
    const step = this.facts.derived.get(r.name);
    if (step || r.called || r.state.later || !r.state.pending.has(r.name) || this.facts.kind(r.name) === 'cell') return;
    this.asked.note('react-hook-value-late', `${r.name} is read right after a call of the hook it comes from. The source sees a new value there at once; React has it after the next render.`, atOf(r.node, this.asked.file));
  }

  private addSteps(names: Names, keptSetters: ReadonlySet<string>): void {
    const { of } = this;
    const steps: FormStep[] = [];
    const add = (step: FormStep): void => {
      steps.push(step);
      if ('name' in step) of.names.set(step.name, step.kind === 'box' ? 'box' : 'function');
    };
    const declared = new Set<string>();
    const followed = (at: At): void => {
      for (const [name, ref] of this.latest) {
        const here = of.names.get(name) === 'prop' || of.names.get(name) === 'rest' || steps.some((s) => namesOfStep(s).includes(name));
        if (!here || declared.has(name)) continue;
        declared.add(name);
        add({ kind: 'box', name: ref, init: t.identifier(name), type: null, at });
        steps.push({ kind: 'effect', when: 'before-paint', deps: 'every', body: t.blockStatement([assign(current(ref), t.identifier(name))]), at });
      }
    };
    followed(of.at);
    for (const s of of.steps) {
      const fn = s.kind === 'derived' ? this.functions.get(s.name) : undefined;
      if (s.kind === 'derived' && fn) add({ kind: 'function', name: fn, node: this.workedOut(s, names), at: s.at });
      steps.push(s);
      const mirror = s.kind === 'cell' ? this.mirrored.get(s.name) : undefined;
      if (s.kind === 'cell' && mirror) {
        const next = t.identifier('next');
        next.typeAnnotation = t.tsTypeAnnotation(t.tsTypeQuery(t.identifier(s.name)));
        const body = [assign(current(mirror.ref), t.identifier('next')), t.expressionStatement(writeCell(s.name, t.identifier('next')))];
        add({ kind: 'box', name: mirror.ref, init: t.identifier(s.name), type: null, at: s.at });
        add({ kind: 'function', name: mirror.change, node: t.arrowFunctionExpression([next], t.blockStatement(body)), ...(keptSetters.has(s.name) ? { deps: 'mount' } : {}), at: s.at });
      }
      followed(s.at);
    }
    of.steps.splice(0, of.steps.length, ...steps);
  }

  /** The function that works a derived value out from what it reads, which the value itself is then a call of. */
  private workedOut(s: Derived, names: Names): t.ArrowFunctionExpression {
    const sources = this.sourcesOf(s);
    const params = new Map(sources.map((n) => [n, names.near(`next${capital(n)}`, s.value)]));
    const value = walkCode(copy(s.value), { name: (n, place) => void (params.has(n.name) && this.put(n, place, t.identifier(params.get(n.name)!))) });
    const typed = [...params].map(([n, p]) => {
      const param = t.identifier(p);
      param.typeAnnotation = t.tsTypeAnnotation(t.tsTypeQuery(t.identifier(n)));
      return param;
    });
    s.value = t.callExpression(t.identifier(this.functions.get(s.name)!), sources.map((n) => t.identifier(n)));
    const made = unwrap(value);
    const callee = t.isCallExpression(made) && made.arguments.length === 0 ? unwrap(made.callee) : null;
    return t.arrowFunctionExpression(typed, t.isArrowFunctionExpression(callee) && !callee.async ? callee.body : value);
  }

  private walk(v: CodeVisitor): void {
    if ('view' in this.of) walkComponent(this.of, v);
    else walkHook(this.of, v);
  }
}

const current = (ref: string): t.MemberExpression => t.memberExpression(t.identifier(ref), t.identifier('current'));

const assign = (to: t.LVal, value: t.Expression): t.Statement => t.expressionStatement(t.assignmentExpression('=', to as t.MemberExpression, value));

function namesOfStep(s: FormStep): string[] {
  if ('names' in s) return s.names;
  return 'name' in s ? [s.name] : [];
}

function sizeOf(node: t.Node): number {
  return isTypeOnly(node) ? 0 : 1 + childrenOf(node).reduce((n, x) => n + sizeOf(x), 0);
}
