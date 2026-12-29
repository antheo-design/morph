import * as t from '@babel/types';
import { copy } from '../../form/rename.js';
import { codeKey } from '../../form/same.js';
import { inScope, isTypeOnly, namesOf, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import { placeIn } from './code.js';
import type { Facts } from './composables.js';
import { REF_OR_DEFAULT, givesOf, heldIn, meaningOfGives, mistakenForNothing, settled, shapeOfGives, type Gives } from './gives.js';
import { setterOf, withSetters } from './setters.js';
import { leavesOpen, meaningOfType } from './type-meaning.js';
import { contextOf, fallbackOf, sharedFallback } from './contexts.js';
import { Effects, released } from './effects.js';
import { resultUnused } from './idle.js';
import { live, memberOf, readsState } from './live.js';
import type { Cell, Meaning } from '../../form/live/meaning.js';
import { capitalize } from './names.js';
import { only, type Shape } from '../../form/live/shapes.js';
import type { Site } from './site.js';
import { bareName } from '../../form/live/table.js';
import { TemplateRefs } from './template-refs.js';
import { called, funcOf, id, isFunc, isStill, isUndefined, keyOf, member, membersOf, standsAt, type Func } from '../../form/live/tree.js';
import { isElementType, isTold, typeArgument, type Typed } from '../../form/live/types.js';
import type { Changes } from '../../form/live/shared.js';
import { chainOf, changesInside, replaces } from '../../form/live/uses.js';
import { isCheap, isPure, onlyCurrent, renamed, shapesOf, typeOf, widened, withMissing, withoutNull } from '../../form/live/values.js';

const SCRIPT = { world: 'script' } as const;
const NOTHING = (): void => undefined;

/**
 * One statement of a setup, read in three rounds over the whole: `declare` gives its names their meaning, `shape` works
 * out what kind of value each holds, and `read` writes the steps. A function near the top may use a ref made further
 * down, so nothing is rewritten before every name is known.
 */
export interface Reading {
  shape?: () => void;
  read: () => void;
}

/**
 * The code Vue runs once for each instance (`<script setup>`, a composable, `setup()`). What a statement is follows from
 * that: a constant keeps the value it had when the component was set up, unless it is a ref, a computed or a function.
 */
export class Setup {
  protected readonly effects: Effects;
  /** calls that were read as a whole, so that what is inside them is no call of its own */
  protected readonly whole = new WeakSet<t.Node>();

  constructor(
    protected readonly s: Site,
    protected readonly refs: TemplateRefs = new TemplateRefs(null, []),
  ) {
    this.effects = new Effects(s);
  }

  read(statements: t.Statement[]): void {
    const readings = statements.map((x) => this.statement(x));
    for (const r of readings) r.shape?.();
    for (const [i, r] of readings.entries()) {
      r.read();
      this.placed(statements[i]!);
    }
    this.effects.done();
  }

  /** What can only be told once every step is there. */
  close(changes: Changes): void {
    this.effects.close(changes);
  }

  private statement(x: t.Statement): Reading {
    const { report } = this.s;
    if (isTypeOnly(x)) return { read: NOTHING };
    if (t.isImportDeclaration(x)) return { read: NOTHING };
    if (t.isEmptyStatement(x)) return { read: () => report.took(x) };
    if (t.isFunctionDeclaration(x) && x.id) {
      const { name } = x.id;
      const node = standsAt(t.functionExpression(null, x.params as t.FunctionExpression['params'], x.body, x.generator, x.async), x);
      node.returnType = x.returnType ?? null;
      node.typeParameters = x.typeParameters ?? null;
      return this.func(name, node, x, () => report.took(x, x.id));
    }
    if (t.isVariableDeclaration(x)) {
      const parts = x.declarations.map((d) => this.variable(d, x.kind));
      return {
        shape: () => parts.forEach((p) => p.shape?.()),
        read: () => {
          report.took(x);
          parts.forEach((p) => p.read());
        },
      };
    }
    if (t.isClassDeclaration(x) || t.isTSEnumDeclaration(x)) {
      return { read: () => report.loseAll('vue-class-in-setup', 'A class or enum is declared anew for each component here; put it in a file or a plain <script>.', x) };
    }
    if (t.isExpressionStatement(x)) {
      const call = unwrap(x.expression);
      const vue = t.isCallExpression(call) ? this.s.vue(call.callee) : null;
      const macro = vue ? this.macro(vue, call as t.CallExpression, null) : null;
      return macro ? { shape: macro.shape, read: () => (report.took(x), macro.read()) } : { read: () => this.expression(x) };
    }
    return { read: () => this.run(x) };
  }

  private expression(x: t.ExpressionStatement): void {
    const { s } = this;
    const node = unwrap(x.expression);
    if (t.isAwaitExpression(node)) return s.report.loseAll('vue-async-setup', 'The setup waits here, so the component shows only when that is done (Suspense); the form has components that show at once.', x);
    if (t.isCallExpression(node)) {
      const vue = s.vue(node.callee);
      if (vue && this.effects.read(vue, node, null)) return s.report.took(x);
      const facts = vue ? null : this.composable(node);
      if (facts) {
        s.report.took(x);
        return this.hook([], null, node, facts, x);
      }
      if (!vue && this.fromPackage(node)) return;
    }
    this.run(x);
  }

  private run(x: t.Statement): void {
    const { s } = this;
    const statement = s.code.rewrite(copy(x), { ...SCRIPT, unused: true });
    s.steps.push({ kind: 'run', statements: [statement], at: s.report.at(x) });
  }

  /** The macros of a component (`defineProps`); a composable has none. */
  protected macro(_vue: string, _call: t.CallExpression, _into: t.VariableDeclarator | null): Reading | null {
    return null;
  }

  /** Props gathered to be handed on (forwarding.ts); a composable has none. */
  protected handed(_call: t.CallExpression, _into: t.VariableDeclarator, _took: () => void): Reading | null {
    return null;
  }

  private func(name: string, node: Func, at: t.Node, took: () => void): Reading {
    const { s } = this;
    const fills = this.refs.fills(name, s.uses.of(name).length);
    if (fills) {
      // a function that only keeps an element for a ref, given as `:ref`: the ref itself
      s.table.mean(name, { is: 'lost' });
      let kept: string | null = null;
      return {
        shape: () => {
          const m = s.table.meaning(fills, 'script');
          kept = m?.is === 'ref' || (m?.is === 'place' && !m.path.length && (m.cell.kind === 'box' || m.cell.kind === 'element')) ? m.cell.name : null;
          if (kept) s.table.mean(name, { is: 'value', value: id(kept) });
        },
        read: () => {
          if (!kept) return s.report.loseAll('vue-ref-function', `${name} keeps an element in ${fills}, which is no ref and no variable of the component.`, at);
          took();
          s.report.leftOut(node);
          node.params.forEach((p) => s.report.leftOut(p));
          s.report.leftOut(node.body);
        },
      };
    }
    let shape: Shape | null = null;
    const claimed = s.table.claim(name, 'function', { is: 'function', gives: (args) => (shape?.is === 'function' ? shape.gives(args) : { is: 'unknown' }) });
    s.table.mean(name, { is: 'plain', name: claimed });
    return {
      read: () => {
        took();
        const unused = resultUnused(s.uses.of(name), s);
        if (unused) s.idle.add(claimed);
        const fn = s.code.rewrite(copy(node), { ...SCRIPT, unused });
        shape = s.shapes.of(fn);
        s.steps.push({ kind: 'function', name: claimed, node: fn, at: s.report.at(at) });
      },
    };
  }

  private variable(d: t.VariableDeclarator, kind: string): Reading {
    const { s } = this;
    const { report, code, table } = s;
    const init = d.init ? unwrap(d.init) : null;
    const name = t.isIdentifier(d.id) ? d.id.name : null;
    const took = (...more: (t.Node | null | undefined)[]): void => report.took(d, name ? d.id : null, ...more);
    const lost = (code2: string, message: string): Reading => {
      for (const n of namesOf(d.id)) table.mean(n, { is: 'lost' });
      return { read: () => report.loseAll(code2, message, d) };
    };
    if (t.isAwaitExpression(init)) return lost('vue-async-setup', 'The setup waits here, so the component shows only when that is done (Suspense); the form has components that show at once.');
    if (t.isCallExpression(init)) {
      const vue = s.vue(init.callee);
      const handed = this.handed(init, d, took);
      if (handed) return handed;
      if (vue) {
        const macro = this.macro(vue, init, d);
        if (macro) return { shape: macro.shape, read: () => (took(), macro.read()) };
        const made = this.made(vue, init, d, name, took, lost);
        if (made) return made;
        if (this.effects.handles(vue) && name) return { shape: undefined, ...this.handle(vue, init, d, name, took) };
      }
      const facts = vue ? null : this.composable(init);
      if (facts) return this.result(d, init, facts, took);
      if (!vue && this.packageHook(init)) return lost('vue-package-composable', this.packageHook(init)!);
    }
    const replaced = namesOf(d.id).some((n) => s.uses.of(n).some(replaces));
    if (name && isFunc(init) && !replaced) return this.func(name, init, d, () => took());

    // another name for something that is known already
    if (init && !replaced && kind === 'const') {
      const alias = this.alias(d, init, took);
      if (alias) return alias;
    }
    const options = init && !replaced ? this.optionsTaken(d, init, took) : null;
    if (options) return options;
    if (name && init && !replaced && t.isObjectExpression(init)) {
      const object = this.objectWithRefs(name, init, took);
      if (object) return object;
    }
    const current = name && init && !replaced && kind === 'const' ? onlyCurrent(init) : null;
    if (current) {
      // `const timer = { current: null }` is what a ref of React is, also when it is handed on whole
      const form = table.claim(name!, 'box');
      table.mean(name!, { is: 'plain', name: form });
      const type = t.isTSTypeLiteral(typeOf(d.id)) ? (typeOf(d.id) as t.TSTypeLiteral).members.find((m): m is t.TSPropertySignature => t.isTSPropertySignature(m) && keyOf(m) === 'current') : null;
      return {
        read: () => {
          took(d.init, init, current, current.key);
          s.steps.push({ kind: 'box', name: form, init: code.rewrite(copy(current.value as t.Expression), SCRIPT), type: type?.typeAnnotation?.typeAnnotation ?? null, at: report.at(d) });
        },
      };
    }
    if (name && (kind !== 'const' || (init && this.isMutable(init) && s.uses.of(name).some(changesInside)))) {
      const form = table.claim(name, 'box');
      const cell: Cell = { name: form, kind: 'box', write: { by: 'cell' }, deep: true };
      table.mean(name, { is: 'place', cell, path: [] });
      const type = typeOf(d.id);
      if (replaced && s.uses.of(name).some((u) => u.template)) {
        return lost('vue-let-in-template', `The template reads ${name}, a plain variable that changes; Vue shows its new value only when something else makes it draw again. Make it a ref.`);
      }
      return {
        read: () => {
          took();
          s.steps.push({ kind: 'box', name: form, init: d.init ? code.rewrite(copy(d.init), SCRIPT) : null, type, at: report.at(d) });
        },
      };
    }
    if (!init) return lost('vue-setup-value', 'This declares a name without a value.');
    if (!name) return replaced || kind !== 'const' ? lost('vue-let-pattern', 'Names taken out of a value by a pattern are changed later; declare each of them on its own.') : this.takenOnce(d, d.init!, took);
    return this.constant(name, d, d.init!, took);
  }

  /** A value worked out while the component is set up, and never again. */
  private constant(name: string, d: t.VariableDeclarator, init: t.Expression, took: () => void): Reading {
    const { s } = this;
    const type = typeOf(d.id);
    let value: t.Expression | null = null;
    const follows = readsState(init, s);
    const form = s.table.claim(name, follows ? 'cell' : 'derived');
    s.table.mean(name, { is: 'place', cell: { name: form, kind: follows ? 'cell' : 'derived', write: { by: 'nobody', why: 'it is a constant' }, deep: false }, path: [] });
    return {
      shape: () => {
        value = s.code.rewrite(copy(init), SCRIPT);
        s.table.shapes.set(form, type ? s.shapes.ofType({ type, file: s.file }) : s.shapes.of(value));
      },
      read: () => {
        took();
        const at = s.report.at(d);
        if (follows) s.steps.push({ kind: 'cell', name: form, init: value, lazy: !isStill(value!), type, at });
        else if (only(s.shapes.of(value!), 'string', 'number', 'boolean', 'nothing') && isPure(value!)) s.steps.push({ kind: 'derived', name: form, value: value!, memo: false, type, at });
        else s.steps.push({ kind: 'derived', name: form, value: value!, memo: true, type, deps: 'mount', at });
      },
    };
  }

  /** `const { a, b } = value`, taken apart once. */
  private takenOnce(d: t.VariableDeclarator, init: t.Expression, took: () => void): Reading {
    const { s } = this;
    const follows = readsState(init, s);
    const names = namesOf(d.id);
    if (!follows) {
      const pattern = this.pattern(d.id as t.LVal, names, 'derived', (form) => ({ is: 'plain', name: form }));
      return {
        shape: () => {
          const shape = s.shapes.of(s.code.rewrite(copy(init), SCRIPT));
          shapesOf(pattern, shape, s);
        },
        read: () => {
          took();
          s.report.leftOut(d.id);
          s.steps.push({ kind: 'taken', pattern: s.code.rewrite(pattern, SCRIPT), names: namesOf(pattern), value: s.code.rewrite(copy(init), SCRIPT), at: s.report.at(d) });
        },
      };
    }
    // the values of the first moment: a cell for each name, that nobody writes
    const cells: { form: string; key: string; at: t.Node; fallback: t.Expression | null }[] = [];
    if (t.isObjectPattern(d.id) && isStillSource(init) && d.id.properties.every((p) => t.isObjectProperty(p) && keyOf(p) !== null && t.isIdentifier(t.isAssignmentPattern(p.value) ? p.value.left : p.value))) {
      for (const p of d.id.properties as t.ObjectProperty[]) {
        const local = (t.isAssignmentPattern(p.value) ? p.value.left : p.value) as t.Identifier;
        const form = s.table.claim(local.name, 'cell');
        s.table.mean(local.name, { is: 'plain', name: form });
        cells.push({ form, key: keyOf(p)!, at: p, fallback: t.isAssignmentPattern(p.value) ? p.value.right : null });
      }
      return {
        read: () => {
          took();
          s.report.took(d.id);
          for (const c of cells) {
            s.report.leftOut(c.at);
            const value = s.code.rewrite(member(copy(init), c.key), SCRIPT);
            const start = c.fallback ? t.conditionalExpression(t.binaryExpression('===', value, id('undefined')), s.code.rewrite(copy(c.fallback), SCRIPT), copy(value)) : value;
            s.steps.push({ kind: 'cell', name: c.form, init: start, lazy: !isStill(start), type: null, at: s.report.at(c.at) });
          }
          s.report.leftOut(d.init);
        },
      };
    }
    for (const n of names) s.table.mean(n, { is: 'lost' });
    return { read: () => s.report.loseAll('vue-setup-pattern', 'Values that change are taken apart here once, when the component is set up, in a way the form has no step for; take them one by one.', d) };
  }

  private pattern(node: t.LVal, names: string[], kind: 'derived' | 'hook', mean: (form: string) => Meaning): t.LVal {
    const { s } = this;
    const forms = new Map(names.map((n): [string, string] => [n, s.table.claim(n, kind)]));
    for (const [n, form] of forms) s.table.mean(n, mean(form));
    return renamed(copy(node), forms);
  }

  private isMutable(init: t.Expression): boolean {
    return t.isObjectExpression(init) || t.isArrayExpression(init) || t.isNewExpression(init) || t.isCallExpression(init);
  }

  /** `const open = props.open` is a value of one moment, but `const count = state.count` for a ref is that ref. */
  private alias(d: t.VariableDeclarator, init: t.Expression, took: () => void): Reading | null {
    const { s } = this;
    const m = s.code.meaning(init, SCRIPT);
    if (!m) return null;
    const same = (): Reading => ({
      read: () => {
        took();
        s.code.tookChain(d.init!);
      },
    });
    if (t.isIdentifier(d.id)) {
      const wholeState = m.is === 'place' && m.cell.deep && m.cell.kind === 'cell' && this.states.has(m.cell);
      if (m.is !== 'ref' && m.is !== 'object' && m.is !== 'attrs' && m.is !== 'slots' && m.is !== 'getter' && m.is !== 'emit' && !wholeState) return null;
      s.table.mean(d.id.name, m);
      return same();
    }
    if (!t.isObjectPattern(d.id) || m.is !== 'object') return null;
    // refs taken out of an object keep being those refs; a plain value is read once
    const taken: [string, Meaning][] = [];
    for (const p of d.id.properties) {
      const key = t.isObjectProperty(p) ? keyOf(p) : null;
      const inner = key === null ? null : m.members.get(key);
      if (!t.isObjectProperty(p) || !t.isIdentifier(p.value) || !inner || (inner.is !== 'ref' && inner.is !== 'plain' && inner.is !== 'object')) return null;
      if (inner.is === 'plain' && s.table.kinds.get(inner.name) !== 'function') return null;
      taken.push([p.value.name, inner]);
    }
    for (const [name, inner] of taken) s.table.mean(name, inner);
    return {
      read: () => {
        took();
        s.report.leftOut(d.id);
        s.code.tookChain(d.init!);
      },
    };
  }

  /**
   * `const { delay = 200, enabled } = options` in a composable, where some of the options may be refs. What the caller
   * gives is live in the form, and a plain value given once stays the same, so each name follows its option.
   */
  private optionsTaken(d: t.VariableDeclarator, init: t.Expression, took: () => void): Reading | null {
    const { s } = this;
    const m = s.code.meaning(init, SCRIPT);
    if (!t.isObjectPattern(d.id) || m?.is !== 'object' || s.table.kinds.get(m.what) !== 'prop' || ![...m.members.values()].every((x) => ('cell' in x ? x.cell.name === m.what : x.is === 'object'))) return null;
    const taken: { form: string; from: Meaning; fallback: t.Expression | null; at: t.ObjectProperty }[] = [];
    for (const p of d.id.properties) {
      const key = t.isObjectProperty(p) ? keyOf(p) : null;
      const value = t.isObjectProperty(p) ? p.value : null;
      const local = t.isAssignmentPattern(value) ? value.left : value;
      const from = key === null ? null : m.members.get(key);
      if (!t.isObjectProperty(p) || !t.isIdentifier(local) || !from || (from.is !== 'ref' && from.is !== 'place')) return null;
      const form = s.table.claim(local.name, 'derived');
      const cell: Cell = { name: form, kind: 'derived', write: { by: 'nobody', why: 'it was taken out of the options once' }, deep: false };
      if (from.cell.kind === 'element' || from.cell.holds) return null;
      if (t.isAssignmentPattern(value) && mistakenForNothing(from, s.shapes)) {
        for (const n of namesOf(d.id)) s.table.mean(n, { is: 'lost' });
        return { read: () => s.report.loseAll('vue-ref-default', REF_OR_DEFAULT, d) };
      }
      s.table.mean(local.name, from.is === 'ref' ? { is: 'ref', cell } : { is: 'place', cell, path: [] });
      taken.push({ form, from, fallback: t.isAssignmentPattern(value) ? value.right : null, at: p });
    }
    const valueOf = ({ from, fallback, at }: (typeof taken)[number]): t.Expression => {
      const given = (): t.Expression => s.code.read(from.is === 'ref' ? placeIn(from) : from, at)!;
      return fallback ? t.conditionalExpression(t.binaryExpression('===', given(), t.identifier('undefined')), s.code.rewrite(copy(fallback), SCRIPT), given()) : given();
    };
    return {
      shape: () => taken.forEach((x) => s.table.shapes.set(x.form, s.shapes.of(valueOf(x)))),
      read: () => {
        took();
        s.report.took(d.id);
        s.code.tookChain(init);
        for (const x of taken) {
          s.report.leftOut(x.at.key);
          s.report.took(x.at, x.at.value, t.isAssignmentPattern(x.at.value) ? x.at.value.left : null);
          s.steps.push({ kind: 'derived', name: x.form, value: valueOf(x), memo: false, type: null, at: s.report.at(x.at) });
        }
      },
    };
  }

  /** Cells that stand for a whole `reactive` object, which has no `.value`. */
  private readonly states = new Set<Cell>();

  /** `const form = { name: ref(''), reset() { … } }`: an object that is known by its members, the refs in it as cells. */
  private objectWithRefs(name: string, init: t.ObjectExpression, took: () => void): Reading | null {
    const { s } = this;
    const members = membersOf(init);
    if (!members) return null;
    const isRef = (node: t.Node): boolean => {
      const n = unwrap(node);
      const m = s.code.meaning(n, SCRIPT);
      if (m) return m.is === 'ref' || (m.is === 'object' && [...m.members.values()].some((x) => x.is === 'ref'));
      return t.isCallExpression(n) && ['ref', 'shallowRef', 'computed', 'toRef'].includes(s.vue(n.callee) ?? '');
    };
    if (![...members.values()].some((m) => t.isObjectProperty(m) && isRef(m.value))) return null;
    const out = new Map<string, Meaning>();
    const readings: Reading[] = [];
    for (const [key, m] of members) {
      const fn = funcOf(m);
      const value = t.isObjectProperty(m) ? (m.value as t.Expression) : null;
      const known = value ? s.code.meaning(value, SCRIPT) : null;
      if (known && (known.is === 'ref' || known.is === 'object' || (known.is === 'plain' && s.table.kinds.get(known.name) === 'function'))) {
        out.set(key, known);
        readings.push({ read: () => (s.report.took(m, m.key), s.code.tookChain(value!)) });
        continue;
      }
      // read as `const formName = ref('')` would be, under a name with a dot that no code can write
      const hidden = `${name}.${key}`;
      const one = fn
        ? this.func(hidden, fn, m, () => s.report.took(m, m.key))
        : this.variable(standsAt(t.variableDeclarator(t.identifier(hidden), value), m), 'const');
      const meaning = s.table.meaning(hidden, 'script');
      if (meaning) out.set(key, meaning);
      readings.push({ shape: one.shape, read: () => (s.report.took(m, m.key), one.read()) });
    }
    s.table.mean(name, { is: 'object', what: name, members: out });
    return {
      shape: () => readings.forEach((r) => r.shape?.()),
      read: () => {
        took();
        s.report.took(init);
        readings.forEach((r) => r.read());
      },
    };
  }

  /** What one of Vue's own functions gives, when it is kept under a name. */
  private made(vue: string, call: t.CallExpression, d: t.VariableDeclarator, name: string | null, took: (...more: (t.Node | null | undefined)[]) => void, lost: (code: string, message: string) => Reading): Reading | null {
    const { s } = this;
    const { report, code, table } = s;
    const [first, second] = call.arguments;
    const arg = t.isExpression(first) ? first : null;
    const tookCall = (): void => took(call, call.callee, d.init);
    const typeArg = typeArgument(call);
    const needsName = (): Reading => lost('vue-value-shape', `What ${vue}() gives is taken apart here, which leaves values that no longer change; keep it under one name.`);
    switch (vue) {
      case 'ref':
      case 'shallowRef': {
        if (!name) return needsName();
        const inner = arg ? code.meaning(arg, SCRIPT) : null;
        if (inner?.is === 'ref') {
          table.mean(name, inner);
          return { read: () => (tookCall(), code.tookChain(arg!)) };
        }
        const type = typeArg ?? refTypeOf(d.id);
        const element = this.elementRef(name, arg, type, d);
        if (element === 'state') {
          // the template or a computed follows this element, so it is state that the ref callback sets
          const form = table.claim(name, 'cell');
          table.mean(name, { is: 'ref', cell: { name: form, kind: 'cell', write: { by: 'cell' }, deep: false, element: 0 } });
          return { read: () => (tookCall(), report.leftOut(arg), s.steps.push({ kind: 'cell', name: form, init: arg ? t.nullLiteral() : null, lazy: false, type, at: report.at(d) })) };
        }
        if (element) {
          const form = table.claim(name, 'element');
          table.mean(name, { is: 'ref', cell: { name: form, kind: 'element', write: { by: 'cell' }, deep: false, ...holding(this.refs.holds(name)) } });
          return { read: () => (tookCall(), report.leftOut(arg), s.steps.push({ kind: 'element', name: form, type: type && withoutNull(type), at: report.at(d) })) };
        }
        return this.cell(name, d, arg, type, vue === 'ref', tookCall);
      }
      case 'computed':
        return name ? this.computed(name, d, call, tookCall, lost) : needsName();
      case 'reactive':
      case 'shallowReactive':
        return name && arg ? this.reactive(name, d, arg, typeArg ?? typeOf(d.id), vue === 'reactive', tookCall) : needsName();
      case 'readonly':
      case 'shallowReadonly': {
        const inner = arg ? code.meaning(arg, SCRIPT) : null;
        if (!name || !inner || (inner.is !== 'ref' && inner.is !== 'object' && inner.is !== 'place')) return null;
        table.mean(name, readOnly(inner, name));
        return { read: () => (tookCall(), code.tookChain(arg!)) };
      }
      case 'toRef':
        return this.toRef(name, call, arg, second, tookCall, lost);
      case 'toRefs': {
        const inner = arg ? code.meaning(arg, SCRIPT) : null;
        const members = inner ? this.membersOf(inner, d.id) : null;
        if (!members) return lost('vue-to-refs', 'toRefs is given something whose members are not known here.');
        const refs = new Map([...members].map(([k, m]): [string, Meaning] => [k, m.is === 'place' ? { is: 'ref', cell: m.cell, path: m.path } : m]));
        const object: Meaning = { is: 'object', what: name ?? 'toRefs', members: refs };
        if (name) table.mean(name, object);
        else if (!this.takeRefs(d.id, refs)) return lost('vue-to-refs', 'The refs are taken apart here with a rest or a default; take each by its name.');
        return { read: () => (tookCall(), code.tookChain(arg!), name ? undefined : report.leftOut(d.id)) };
      }
      case 'useTemplateRef': {
        const key = t.isStringLiteral(arg) ? arg.value : null;
        if (!name || key === null) return lost('vue-template-ref', 'The name of the template ref is not written out here.');
        if (s.called !== null) return lost('vue-template-ref', `The template of whichever component calls ${s.called} fills this ref; have the component make the ref and give it to ${s.called}.`);
        const listed = this.refs.kind(key) === 'list';
        const kind = listed ? 'box' : this.elementRef(key, null, null, d, name) === 'state' ? 'cell' : 'element';
        const form = table.claim(name, kind);
        table.mean(name, { is: 'ref', cell: { name: form, kind, write: { by: 'nobody', why: 'Vue keeps it itself' }, deep: false, ...(listed ? { noneYet: true as const } : {}), ...holding(this.refs.holds(key)) } });
        this.refs.name(key, name);
        return {
          read: () => {
            tookCall();
            report.took(arg);
            const at = report.at(d);
            if (listed) this.notFollowed(name, d);
            if (kind === 'cell') s.steps.push({ kind, name: form, init: t.nullLiteral(), lazy: false, type: typeArg, at });
            else if (kind === 'box') s.steps.push({ kind, name: form, init: t.nullLiteral(), type: typeArg, at });
            else s.steps.push({ kind, name: form, type: typeArg && withoutNull(typeArg), at });
          },
        };
      }
      case 'useId': {
        if (!name) return needsName();
        const form = table.claim(name, 'id', { is: 'string' });
        table.mean(name, { is: 'plain', name: form });
        return { read: () => (tookCall(), s.steps.push({ kind: 'id', name: form, at: report.at(d) })) };
      }
      case 'useAttrs':
        if (!name) return lost('vue-attrs-pattern', 'The attributes are taken apart here once; read them from the object, which stays up to date.');
        table.mean(name, { is: 'attrs', name: this.attrsName(name) });
        return { read: tookCall };
      case 'useSlots':
        if (!name) return needsName();
        table.mean(name, { is: 'slots' });
        return { read: tookCall };
      case 'inject':
        return this.inject(name, d, call, typeArg, tookCall, lost);
      default:
        return null;
    }
  }

  /** The name the gathered attributes have; a component says here that it uses them. */
  protected attrsName(name: string): string {
    this.s.report.lose('vue-attrs-in-composable', 'useAttrs reads the attributes of the component that calls this; the form has them in a component only.', this.s.uses.of(name)[0]?.node ?? id(name));
    return name;
  }

  /** What a ref that may hold an element is: an element ref, state that the view follows, or neither. */
  private elementRef(name: string, arg: t.Expression | null, type: t.TSType | null, at: t.Node, local = name): 'element' | 'state' | null {
    const { s } = this;
    const empty = !arg || t.isNullLiteral(unwrap(arg)) || isUndefined(unwrap(arg));
    const inTemplate = this.refs.kind(name);
    if (!empty || inTemplate === 'list') return null;
    if (!inTemplate && !(type && isElementType(type))) return null;
    const uses = s.uses.of(local);
    const written = uses.some((u) => {
      const { keys, whole, above } = chainOf(u);
      const [up] = above;
      const write = (keys.length === 1 && keys[0] === 'value' && t.isAssignmentExpression(up) && up.left === whole) || (u.template && replaces(u));
      // `set current(el) { panel.value = el }` in an object that stands for the ref: whoever has it fills the ref
      const handedOn = u.above.some((n) => t.isObjectMethod(n, { kind: 'set' }) && keyOf(n) === 'current');
      return write && !handedOn && ![up, u.above[0]].some((n) => n && this.refs.isCallbackWrite(n));
    });
    if (written) return null;
    // `menu.trigger`: a ref written in an object, which is what the code names
    const [root, within] = uses.length || !local.includes('.') ? [local, null] : [local.slice(0, local.indexOf('.')), local.slice(local.indexOf('.') + 1)];
    if (!uses.some((u) => u.tracked) && !s.composables.elsewhere.isFollowed(s.file, s.uses, root!, s.called, within)) return 'element';
    if (this.refs.passes(name) && (s.uses.watches || !uses.some((u) => u.tracked))) {
      s.report.loseAll('vue-ref-passed-on', `Several elements can fill ${name}, one in place of another. Vue tells a watcher that there is none in between, and the form goes from one to the other at once; give each a ref of its own.`, at);
    }
    // a component stays in a box: what it exposes can be made again each time it is drawn, which would never end as state
    return this.refs.holds(name) === null ? 'state' : 'element';
  }

  /** The elements of a list are kept in a box, so nothing may wait for them to change. */
  private notFollowed(name: string, d: t.VariableDeclarator): void {
    const { report, uses } = this.s;
    if (uses.of(name).some((u) => u.tracked)) report.loseAll('vue-list-ref-followed', `The view or a watcher follows ${name}, the elements of a list; the form keeps those in a box that shows nothing new.`, d);
  }

  private cell(name: string, d: t.VariableDeclarator, arg: t.Expression | null, type: t.TSType | null, deep: boolean, tookCall: () => void): Reading {
    const { s } = this;
    const listed = this.refs.kind(name) === 'list';
    const kind = listed ? 'box' : 'cell';
    const form = s.table.claim(name, kind);
    const none = !arg || t.isNullLiteral(unwrap(arg)) || isUndefined(unwrap(arg));
    s.table.mean(name, { is: 'ref', cell: { name: form, kind, write: { by: 'cell' }, deep, ...(listed && none ? { noneYet: true as const } : {}), ...(type && isElementType(type) ? { element: 0 } : {}) } });
    let init: t.Expression | null = null;
    return {
      shape: () => {
        init = arg ? s.code.rewrite(copy(arg), SCRIPT) : null;
        const start = init ? s.shapes.of(init) : ({ is: 'nothing' } as const);
        s.table.shapes.set(form, type ? withMissing(s.shapes.ofType({ type, file: s.file }), arg === null) : widened(start));
      },
      read: () => {
        tookCall();
        const at = s.report.at(d);
        if (listed) {
          this.notFollowed(name, d);
          s.steps.push({ kind: 'box', name: form, init, type, at });
        } else s.steps.push({ kind: 'cell', name: form, init, lazy: init !== null && !isCheap(init), type, ...(deep && { wraps: true }), at });
      },
    };
  }

  private computed(name: string, d: t.VariableDeclarator, call: t.CallExpression, tookCall: () => void, lost: (code: string, message: string) => Reading): Reading {
    const { s } = this;
    const arg = t.isExpression(call.arguments[0]) ? unwrap(call.arguments[0]) : null;
    const members = t.isObjectExpression(arg) ? membersOf(arg) : null;
    const get = members ? members.get('get') : null;
    const set = members ? members.get('set') : null;
    const getter = isFunc(arg) ? arg : get ? funcOf(get) : null;
    const setter = set ? funcOf(set) : null;
    if (members && ((get && !getter) || (set && !setter))) return lost('vue-computed-shape', 'The getter or setter of this computed is a function declared elsewhere; write it here.');
    if (getter?.params.length) return lost('vue-computed-previous', 'This computed looks at its value from before, which the form has no place for.');
    if (getter?.async) return lost('vue-computed-async', 'This computed gives a promise, not the value it waits for.');
    if (!getter && !(arg && !members)) return lost('vue-computed-shape', 'computed needs a function here.');
    const form = s.table.claim(name, 'derived');
    const writer = setter ? s.table.claim(`set${capitalize(bareName(name))}`, 'function') : null;
    s.table.mean(name, { is: 'ref', cell: { name: form, kind: 'derived', write: writer ? { by: 'call', name: writer } : { by: 'nobody', why: 'it is a computed without a setter' }, deep: false } });
    const type = typeArgument(call) ?? refTypeOf(d.id);
    let value: t.Expression | null = null;
    return {
      shape: () => {
        value = s.code.rewrite(copy(getter ? called(getter) : t.callExpression(arg!, [])), SCRIPT);
        s.table.shapes.set(form, type ? s.shapes.ofType({ type, file: s.file }) : s.shapes.of(value));
      },
      read: () => {
        tookCall();
        const at = s.report.at(d);
        if (getter) s.report.took(getter, t.isBlockStatement(getter.body) ? getter.body : null, t.isBlockStatement(getter.body) ? getter.body.body[0] : null);
        if (members) s.report.took(arg, get, get?.key, set, set?.key);
        for (const [key, m] of members ?? []) {
          if (key === 'get' || key === 'set') continue;
          s.report.loseAll('vue-computed-option', `computed has no option called ${key} that this reader knows.`, m);
        }
        s.steps.push({ kind: 'derived', name: form, value: value!, memo: true, type, at });
        if (writer && setter) {
          const node = s.code.rewrite(copy(setter), { ...SCRIPT, unused: true });
          if (t.isObjectMethod(set)) s.report.took(set.body);
          s.steps.push({ kind: 'function', name: writer, node, at: s.report.at(set!) });
        }
      },
    };
  }

  /**
   * `reactive({ … })`: a cell for each field when the object is only ever used through its fields, one cell for all of it
   * when it is also used as a whole.
   */
  private reactive(name: string, d: t.VariableDeclarator, arg: t.Expression, type: t.TSType | null, deep: boolean, tookCall: () => void): Reading {
    const { s } = this;
    const object = unwrap(arg);
    const fields = t.isObjectExpression(object) ? membersOf(object) : null;
    const refs = fields ? [...fields.values()].filter((m) => t.isObjectProperty(m) && s.code.meaning(m.value, SCRIPT)?.is === 'ref') : [];
    if (fields && [...fields.values()].every((m) => t.isObjectProperty(m)) && this.byFields(name, new Set(fields.keys()))) {
      const members = new Map<string, Meaning>();
      const readings: Reading[] = [];
      const declared = type ? s.shapes.ofType({ type, file: s.file }) : null;
      for (const [key, m] of fields) {
        const value = (m as t.ObjectProperty).value as t.Expression;
        const inner = s.code.meaning(value, SCRIPT);
        if (inner?.is === 'ref') {
          // a ref put into a reactive object is seen through it
          members.set(key, placeIn(inner));
          readings.push({ read: () => (s.report.took(m, m.key), s.code.tookChain(value)) });
          continue;
        }
        const form = s.table.claim(/^[A-Za-z_$][\w$]*$/.test(key) ? key : `${name}Field`, 'cell');
        members.set(key, { is: 'place', cell: { name: form, kind: 'cell', write: { by: 'cell' }, deep }, path: [] });
        let init: t.Expression;
        readings.push({
          shape: () => {
            init = s.code.rewrite(copy(value), SCRIPT);
            s.table.shapes.set(form, declared ? s.shapes.member(declared, key) : widened(s.shapes.of(init)));
          },
          read: () => {
            s.report.took(m, m.key);
            s.steps.push({ kind: 'cell', name: form, init, lazy: !isCheap(init), type: null, ...(deep && { wraps: true }), at: s.report.at(m) });
          },
        });
      }
      s.table.mean(name, { is: 'object', what: name, members });
      return {
        shape: () => readings.forEach((r) => r.shape?.()),
        read: () => {
          tookCall();
          s.report.took(arg, object);
          readings.forEach((r) => r.read());
        },
      };
    }
    if (refs.length) {
      s.table.mean(name, { is: 'lost' });
      return { read: () => s.report.loseAll('vue-ref-in-state', 'A ref is put into a reactive object that is also used as a whole; the form has either the ref or a value of the object.', d) };
    }
    const form = s.table.claim(name, 'cell');
    const cell: Cell = { name: form, kind: 'cell', write: { by: 'cell' }, deep, state: true };
    this.states.add(cell);
    s.table.mean(name, { is: 'place', cell, path: [] });
    let init: t.Expression;
    return {
      shape: () => {
        init = s.code.rewrite(copy(arg), SCRIPT);
        s.table.shapes.set(form, type ? s.shapes.ofType({ type, file: s.file }) : widened(s.shapes.of(init)));
      },
      read: () => {
        tookCall();
        s.steps.push({ kind: 'cell', name: form, init, lazy: !isCheap(init), type, ...(deep && { wraps: true }), at: s.report.at(d) });
      },
    };
  }

  /** Whether every use of a reactive object reads or writes one of its own fields by name. */
  private byFields(name: string, fields: ReadonlySet<string>): boolean {
    const { s } = this;
    return s.uses.of(name).every((u) => {
      const { keys, above } = chainOf(u);
      const [key] = keys;
      if (typeof key === 'string') return fields.has(key);
      const [up] = above;
      const vue = t.isCallExpression(up) ? s.vue(up.callee) : null;
      return vue === 'toRefs' || (vue === 'toRef' && t.isCallExpression(up) && t.isStringLiteral(up.arguments[1]));
    });
  }

  private toRef(name: string | null, call: t.CallExpression, arg: t.Expression | null, second: t.Node | undefined, tookCall: () => void, lost: (code: string, message: string) => Reading): Reading {
    const { s } = this;
    if (!name || !arg) return lost('vue-to-ref', 'toRef is used here in a way that has no reading.');
    const node = unwrap(arg);
    if (t.isExpression(second)) {
      const place = s.code.meaning(memberOf(arg, second), SCRIPT);
      const m: Meaning | null = place?.is === 'place' ? { is: 'ref', cell: place.cell, path: place.path } : place?.is === 'ref' ? place : null;
      if (!m || call.arguments.length > 2) return lost('vue-to-ref', 'toRef names a member that is not known here, or gives it a default.');
      s.table.mean(name, m);
      return { read: () => (tookCall(), s.code.tookChain(arg), s.code.tookChain(second)) };
    }
    const inner = s.code.meaning(node, SCRIPT);
    if (inner?.is === 'ref') {
      s.table.mean(name, inner);
      return { read: () => (tookCall(), s.code.tookChain(arg)) };
    }
    if (isFunc(node) && !node.params.length) {
      // a getter is not kept between reads, so it is a plain value that follows
      const form = s.table.claim(name, 'derived');
      s.table.mean(name, { is: 'ref', cell: { name: form, kind: 'derived', write: { by: 'nobody', why: 'it is made from a getter' }, deep: false } });
      let value: t.Expression;
      return {
        shape: () => {
          value = s.code.rewrite(copy(called(node)), SCRIPT);
          s.table.shapes.set(form, s.shapes.of(value));
        },
        read: () => {
          tookCall();
          s.report.took(node, t.isBlockStatement(node.body) ? node.body : null, t.isBlockStatement(node.body) ? node.body.body[0] : null);
          s.steps.push({ kind: 'derived', name: form, value, memo: false, type: null, at: s.report.at(arg) });
        },
      };
    }
    return this.cell(name, standsAt(t.variableDeclarator(t.identifier(name), call), call), arg, null, true, tookCall);
  }

  /** The members a value is known by, or the ones a pattern asks a reactive object for. */
  private membersOf(m: Meaning, pattern: t.Node): ReadonlyMap<string, Meaning> | null {
    if (m.is === 'object') return m.members;
    if (m.is !== 'place') return null;
    if (t.isObjectPattern(pattern)) {
      const keys = pattern.properties.map((p) => (t.isObjectProperty(p) ? keyOf(p) : null));
      return keys.every((k) => k !== null) ? new Map(keys.map((k): [string, Meaning] => [k!, { ...m, path: [...m.path, k!] }])) : null;
    }
    const shape = this.s.table.shapes.get(m.cell.name);
    return shape?.is === 'object' && shape.members ? new Map([...shape.members.keys()].map((k): [string, Meaning] => [k, { ...m, path: [...m.path, k] }])) : null;
  }

  private takeRefs(pattern: t.Node, members: ReadonlyMap<string, Meaning>): boolean {
    if (!t.isObjectPattern(pattern)) return false;
    for (const p of pattern.properties) {
      const key = t.isObjectProperty(p) ? keyOf(p) : null;
      const m = key === null ? null : members.get(key);
      if (!t.isObjectProperty(p) || !t.isIdentifier(p.value) || !m) return false;
      this.s.table.mean(p.value.name, m);
    }
    return true;
  }

  private inject(name: string | null, d: t.VariableDeclarator, call: t.CallExpression, type: t.TSType | null, tookCall: () => void, lost: (code: string, message: string) => Reading): Reading {
    const { s } = this;
    const [key, fallback, factory] = call.arguments;
    const context = key && t.isExpression(key) ? contextOf(key, s) : null;
    if (factory && !t.isBooleanLiteral(factory)) return lost('vue-inject-fallback', 'Whether the value inject falls back to is made by a function is not written out here; give true or false.');
    if (!context) return lost('vue-inject-key', 'What is injected here is named by an expression, so which provider it comes from cannot be told.');
    const typed: Typed | null = type ? { type, file: s.file } : context.type;
    const told = typed !== null && isTold(typed, s.files);
    const { written } = s.composables.elsewhere.underContext(context.name);
    const own = fallbackOf(call);
    // a fallback that is an object has no functions that set the refs in it
    const writes = (own === null || t.isNullLiteral(own)) && written.size > 0;
    // a type says which parts are refs, and not what sets one of them, nor how one with an element is kept
    const open = !told || leavesOpen(typed, s.files);
    if (open && s.composables.isApart(context.name, told)) return lost('vue-given-apart', `Some components provide a ref in ${context.name} where others provide none, or an element that is kept in another way; provide the same everywhere.`);
    const gives = open || writes ? s.composables.providedAs(context.name, told ? typed : null) : null;
    const form = s.table.claim(name ?? context.value, 'context', typed && told ? s.shapes.ofType(typed) : gives ? shapeOfGives(gives) : { is: 'unknown' });
    const cell: Cell = { name: form, kind: 'context', write: { by: 'nobody', why: 'it belongs to the component that provides it, and nothing beside it there sets it' }, deep: false, ...(told || gives ? {} : { vague: `Nothing says what ${context.name} holds` }) };
    const byType = told ? meaningOfType(cell, typed, s.files, []) : null;
    const meant = byType ? settled(byType, gives) : gives && !told ? heldIn(cell, gives) : typed ? meaningOfType(cell, typed, s.files, []) : null;
    const known = meant?.is === 'place' ? null : meant;
    // where the places that ask do not agree on it, it is worked out here
    const alone = own !== null && (!t.isIdentifier(key) || !sharedFallback(key.name, s.file, s.composables));
    // an object of refs is one of their values in the form, so a name for such an object is as good as the provided one
    const given = alone && (known === null || known.is === 'ref' || t.isNullLiteral(own) || s.code.meaning(own, SCRIPT)?.is === 'object') ? s.table.claim(`given${capitalize(form)}`, 'context') : null;
    if (given) s.table.kinds.set(form, 'derived');
    const meaning: Meaning = known ?? { is: 'place', cell, path: [] };
    if (cell.vague !== undefined) s.report.trust('vue-inject-type', `Nothing says what ${context.name} holds; it is taken to hold plain values, not refs.`, call);
    let taken: (() => void) | null = null;
    if (name) s.table.mean(name, meaning);
    else if (known?.is === 'object' && this.takeRefs(d.id, known.members)) taken = () => s.report.leftOut(d.id);
    else if (known) return lost('vue-setup-pattern', `${context.name} holds refs, and it is taken apart here with a rest, a default or a name it does not have; take each by its name.`);
    else {
      const names = namesOf(d.id);
      const pattern = this.pattern(d.id as t.LVal, names, 'derived', (n) => ({ is: 'place', cell: { ...cell, name: n, kind: 'derived' }, path: [] }));
      taken = () => {
        s.report.leftOut(d.id);
        s.steps.push({ kind: 'taken', pattern: s.code.rewrite(pattern, SCRIPT), names: namesOf(pattern), value: id(form), at: s.report.at(d) });
      };
    }
    return {
      read: () => {
        tookCall();
        s.report.leftOut(key);
        const at = s.report.at(d);
        s.steps.push({ kind: 'context', name: given ?? form, context: context.name, at });
        if (given) {
          const value = known?.is === 'object' ? live(own!, s) : s.code.rewrite(copy(own!), SCRIPT);
          s.steps.push({ kind: 'derived', name: form, value: t.conditionalExpression(t.binaryExpression('===', id(given), id('undefined')), value, id(given)), memo: true, type: null, at });
          s.report.trust('vue-inject-undefined', `A provider of ${context.name} that gives undefined is taken for no provider; Vue tells them apart.`, call);
        } else if (alone) s.report.loseAll('vue-inject-fallback', 'inject is given an object of refs here for when nobody provides one; the form has no refs to fall back to.', call);
        s.report.leftOut(fallback);
        s.report.leftOut(factory);
        taken?.();
      },
    };
  }

  /** `const stop = watch(…)`: calling the name ends the watcher. */
  private handle(vue: string, call: t.CallExpression, d: t.VariableDeclarator, name: string, took: () => void): Reading {
    const { s } = this;
    const uses = s.uses.of(name);
    const stops = uses.length > 0;
    const form = stops ? s.table.claim('stopped', 'box') : null;
    const undo = form && this.effects.cleans(vue, call) ? s.table.claim('undo', 'box') : null;
    const stop = undo ? s.table.claim(name, 'function') : null;
    if (stop) s.table.mean(name, { is: 'plain', name: stop });
    else if (form) s.table.mean(name, { is: 'stop', box: form });
    return {
      read: () => {
        took();
        s.report.took(d.init, d.id);
        const at = s.report.at(d);
        if (form) s.steps.push({ kind: 'box', name: form, init: t.booleanLiteral(false), type: null, at });
        if (undo) s.steps.push({ kind: 'box', name: undo, init: t.nullLiteral(), type: null, at });
        this.effects.read(vue, call, form ? { box: form, undo } : null);
        if (stop) s.steps.push({ kind: 'function', name: stop, node: t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(t.assignmentExpression('=', member(id(form!), 'current') as t.MemberExpression, t.booleanLiteral(true))), ...released(undo!)])), at });
      },
    };
  }

  private composable(call: t.CallExpression): Facts | null {
    return t.isIdentifier(call.callee) ? this.s.composables.facts(this.s.file, call.callee.name) : null;
  }

  private packageHook(call: t.CallExpression): string | null {
    const { s } = this;
    const does = s.composables.setUps.call(s.file, call);
    if (does.is === 'maybe') return does.why;
    if (does.is === 'yes') return 'What this composable sets up is not known yet where it is called: it calls itself.';
    return null;
  }

  /**
   * A composable has a step of its own: called inside another expression, a branch or a function, there is no place for
   * what it sets up.
   */
  private placed(x: t.Statement): void {
    const { s } = this;
    const direct = new Set((t.isVariableDeclaration(x) ? x.declarations.map((d) => d.init) : t.isExpressionStatement(x) ? [x.expression] : []).map((n) => n && unwrap(n)));
    let depth = 0;
    walkCode(x, {
      enter: (n, { scope }) => {
        if (t.isFunction(n)) depth++;
        if (s.report.isLost(n) || this.whole.has(n)) return false;
        if (!t.isCallExpression(n) || s.vue(n.callee) !== null || (t.isIdentifier(n.callee) && inScope(scope, n.callee.name))) return undefined;
        const does = s.composables.setUps.call(s.file, n);
        if (does.is === 'package' && !depth) s.report.trust('vue-package-call', `${codeKey(n.callee)} comes from ${does.from}, whose code is not here; it is taken as an ordinary function that sets nothing up in the component.`, n);
        if (direct.has(n)) return undefined;
        if (does.is === 'yes' || (does.is === 'maybe' && !depth)) s.report.loseAll('vue-composable-place', `${codeKey(n.callee)} is called inside other code here; call it on its own while the component is set up, and use what it gives.`, n);
        return undefined;
      },
      leave(n) {
        if (t.isFunction(n)) depth--;
      },
    });
  }

  private fromPackage(call: t.CallExpression): boolean {
    const why = this.packageHook(call);
    if (why) this.s.report.loseAll('vue-package-composable', why, call);
    return why !== null;
  }

  /** `const { x, y } = useMouse(el)`. */
  private result(d: t.VariableDeclarator, call: t.CallExpression, facts: Facts, took: () => void): Reading {
    const { s } = this;
    const { gives } = facts;
    const from = (call.callee as t.Identifier).name;
    const local = t.isIdentifier(d.id) ? d.id.name : null;
    let pattern: t.LVal | null = null;
    const names: string[] = [];
    // the functions that set what this file writes: the member each is, and its name here
    const setters: [string, string][] = [];
    const claim = (name: string, g: Gives, key = ''): string => {
      const form = s.table.claim(name, 'hook', shapeOfGives(g));
      const setter = g.is === 'ref' && g.set && facts.writes.has(key) ? s.table.claim(`set${capitalize(bareName(name))}`, 'hook') : null;
      names.push(form, ...(setter ? [setter] : []));
      if (setter) setters.push([(g as { set: string }).set, setter]);
      s.table.mean(name, meaningOfGives(g, form, from, setter));
      return form;
    };
    if (local && gives.is === 'ref' && gives.set) {
      const value = t.identifier(claim(local, gives));
      pattern = standsAt(t.arrayPattern([value, ...setters.map(([, name]) => t.identifier(name))]), d.id);
    } else if (local) pattern = standsAt(t.identifier(claim(local, gives)), d.id);
    else if (t.isObjectPattern(d.id) && gives.is === 'object' && d.id.properties.every((p) => t.isObjectProperty(p) && t.isIdentifier(p.value) && gives.members.has(keyOf(p) ?? ''))) {
      pattern = t.objectPattern(
        (d.id.properties as t.ObjectProperty[]).map((p) => {
          const key = keyOf(p)!;
          const form = claim((p.value as t.Identifier).name, gives.members.get(key)!, key);
          return standsAt(t.objectProperty(t.identifier(key), t.identifier(form), false, key === form), p);
        }),
      );
      pattern.properties.push(...setters.map(([key, name]) => t.objectProperty(t.identifier(key), t.identifier(name), false, key === name)));
    } else if (t.isArrayPattern(d.id) && gives.is === 'list' && d.id.elements.every((e, i) => !e || (t.isIdentifier(e) && gives.items[i]))) {
      const elements: (t.Identifier | null)[] = d.id.elements.map((e, i) => (e ? t.identifier(claim((e as t.Identifier).name, gives.items[i]!, String(i))) : null));
      for (const [at, name] of setters) {
        while (elements.length < Number(at)) elements.push(null);
        elements[Number(at)] = t.identifier(name);
      }
      pattern = t.arrayPattern(elements);
    } else {
      for (const n of namesOf(d.id)) s.table.mean(n, { is: 'lost' });
      return { read: () => s.report.loseAll('vue-composable-result', `What ${from} gives is taken apart here in a way that does not name each part, or names one that ${from} does not give.`, d) };
    }
    const target = pattern;
    return {
      read: () => {
        took();
        s.report.leftOut(d.id);
        s.report.took(d.init);
        this.hook(names, target, call, facts, d);
      },
    };
  }

  /** An argument with a function for each ref in it that the composable writes. */
  private withWhatSets(a: t.Expression, value: t.Expression, gives: Gives, facts: Facts, index: number): t.Expression[] {
    const { s } = this;
    const sets = facts.sets[index] ?? new Map<string, string>();
    if (!sets.size || isUndefined(unwrap(a)) || t.isNullLiteral(unwrap(a))) return [value];
    const lost = (key: string): void =>
      s.report.loseAll('vue-given-ref', `${facts.name} writes ${key ? `the ref ${key} in what it is given here` : 'the ref it is given here'}, and from here nothing can be told that sets it.`, a);
    if (sets.has('')) {
      const set = gives.is === 'ref' && !gives.element ? setterOf(s.code.meaning(unwrap(a), SCRIPT), a, s) : null;
      if (!set) lost('');
      return set ? [value, set] : [value];
    }
    const given = withSetters(a, value, gives, sets, s);
    given.missing.forEach(lost);
    return [given.value];
  }

  private hook(names: string[], pattern: t.LVal | null, call: t.CallExpression, facts: Facts, at: t.Node): void {
    const { s } = this;
    s.report.took(call, call.callee);
    const args = call.arguments.flatMap((a, i): t.CallExpression['arguments'] => {
      if (!t.isExpression(a)) return [s.code.rewrite(copy(a), SCRIPT)];
      const node = unwrap(a);
      if (facts.takes[i] === 'getter' && isFunc(node)) {
        s.report.took(a, node, t.isBlockStatement(node.body) ? node.body : null, t.isBlockStatement(node.body) ? node.body.body[0] : null);
        return [s.code.rewrite(copy(called(node)), SCRIPT)];
      }
      const gives = givesOf(a, s);
      if (facts.open[i]) s.composables.gave({ facts, index: i }, a, gives, s);
      return this.withWhatSets(a, live(a, s, facts.asks[i]), gives, facts, i);
    });
    s.steps.push({ kind: 'hook', names, pattern, call: standsAt(t.callExpression(copy(call.callee), args), call), at: s.report.at(at) });
  }
}

/** `const x: Ref<T>`: T. */
function refTypeOf(node: t.Node): t.TSType | null {
  const type = typeOf(node);
  if (!t.isTSTypeReference(type)) return null;
  return (type.typeParameters ?? (type as { typeArguments?: t.TSTypeParameterInstantiation }).typeArguments)?.params[0] ?? null;
}

function isStillSource(node: t.Expression): boolean {
  return isStill(unwrap(node));
}

function holding(holds: Cell['holds'] | null): Pick<Cell, 'holds'> {
  return holds ? { holds } : {};
}

function readOnly(m: Meaning, name: string): Meaning {
  const write = { by: 'nobody', why: `${name} is read only` } as const;
  if (m.is === 'ref' || m.is === 'place') return { ...m, cell: { ...m.cell, write } };
  if (m.is === 'object') return { ...m, members: new Map([...m.members].map(([k, v]): [string, Meaning] => [k, readOnly(v, name)])) };
  return m;
}

