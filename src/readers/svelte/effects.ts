import * as t from '@babel/types';
import { constant, id, isFunc, isStill, standsAt, undefinedValue, type Func } from '../../form/live/tree.js';
import { parts } from '../../form/live/shapes.js';
import { copy } from '../../form/rename.js';
import { codeKey } from '../../form/same.js';
import { unwrap } from '../../form/scope.js';
import { readWhole } from '../../form/live/named-only.js';
import type { Changes } from '../../form/live/shared.js';
import type { FormStep } from '../../form/types.js';
import { keepForCleanups } from './cleanups.js';
import { readsState } from './live.js';
import { SCRIPT, type Site } from './site.js';
import { runsAtOnce } from './uses.js';

type Effect = Extract<FormStep, { kind: 'effect' }>;

/** What Svelte runs beside the markup: `$effect`, the life of a component, and code told not to follow what it reads. */
export class Effects {
  /** what `afterUpdate` runs, which comes after what `onMount` does wherever it is written */
  private readonly last: Effect[] = [];

  constructor(private readonly s: Site) {}

  /** the effects whose cleanup sees the values from before a change */
  private readonly effects: { step: Effect; at: t.Node; fn: Func }[] = [];

  /** Puts the steps in place that come after all others, and looks at the cleanups once every function is known. */
  settle(): void {
    this.s.steps.push(...this.last);
    keepForCleanups(this.effects, this.s);
  }

  /**
   * `$effect(() => { items; save(); })` follows the variable and not what is in the list, so `items.push(x)` does not run it.
   * In the form a change inside is a new list, for which it would run.
   */
  close(changes: Changes): void {
    const { s } = this;
    const changed = new Set(changes.made.map((c) => c.cell));
    const inEntries = new Set(changes.made.flatMap((c) => (c.object.length ? [c.cell] : [])));
    const cellOf = (whole: t.Node): string | null => {
      const m = s.code.meaning(whole, SCRIPT);
      return m?.is === 'place' && m.cell.deep && changed.has(m.cell.name) ? m.cell.name : null;
    };
    const isApart = (n: t.Node, parent: t.Node | null): boolean => (t.isFunction(n) && !runsAtOnce(n, parent)) || (t.isCallExpression(n) && (s.names.api(n.callee) === 'untrack' || s.names.rune(n.callee) === '$state.snapshot'));
    const functionOf = (whole: t.Node): string | null => {
      const m = t.isIdentifier(whole) ? s.code.meaning(whole, SCRIPT) : null;
      return m?.is === 'place' && m.cell.kind === 'prop' && parts(s.shapes.of(whole as t.Identifier)).some((k) => k.is === 'function' || k.is === 'unknown') ? m.cell.name : null;
    };
    for (const { step, at, fn } of this.effects) {
      if (step.deps === 'mount') continue;
      const [given] = readWhole(fn, functionOf, isApart).filter((w) => w.how === 'handed');
      if (given) s.report.trust('svelte-effect-function', `This effect hands ${given.cell} on. If that is a function, the parent is taken to give the same one at every draw, as Svelte does; one written in the markup of the parent is another one each time in the form, and the effect would run again.`, at);
      for (const { cell, how } of readWhole(fn, cellOf, isApart)) {
        if (how === 'named') s.report.loseAll('svelte-effect-shallow', `This effect only names ${cell}, so Svelte runs it for a new value and not for a change inside; in the form both are a new value. Read what it is about (${cell}.length, or $state.snapshot(${cell})), or give ${cell} a new value where it changes.`, at);
        else if (how === 'through') {
          if (inEntries.has(cell)) s.report.trust('svelte-effect-through', `This effect goes through ${cell}, whose entries are changed from inside. Svelte runs it again where it read what is changed, and the form for every change.`, at);
        } else s.report.trust('svelte-effect-shallow', `The function ${cell} is handed to here is taken to look at what is in it. Svelte runs this effect for a change inside ${cell} only then.`, at);
      }
    }
  }

  /** Reads a call that is an effect; false for any other. */
  read(call: t.CallExpression): boolean {
    const { s } = this;
    const rune = s.names.rune(call.callee);
    const api = rune ? null : s.names.api(call.callee);
    const took = (): void => {
      s.report.took(call, call.callee);
      if (t.isMemberExpression(call.callee)) s.report.took(call.callee.object, call.callee.property);
    };
    switch (rune ?? api) {
      case '$effect':
      case '$effect.pre': {
        const fn = this.given(call, rune!);
        if (!fn) return true;
        took();
        const when = rune === '$effect' ? 'before-paint' : 'before-update';
        const before = s.steps.length;
        const told = this.told(fn);
        if (told) {
          // an effect that is only told what to follow; the rest of it is not followed
          this.push(when, told.deps.length ? told.deps.map((d) => s.code.rewrite(copy(d), SCRIPT)) : 'mount', this.bodyOf(told.body), call);
        } else {
          const followed = this.besideUntracked(fn);
          if (followed) this.push(when, followed.length ? followed.map((d) => s.code.rewrite(copy(d), SCRIPT)) : 'mount', this.bodyOf(fn), call);
          else this.push(when, 'tracked', this.bodyOf(fn, { follows: true }), call);
        }
        for (const step of s.steps.slice(before)) if (step.kind === 'effect') this.effects.push({ step, at: call, fn });
        return true;
      }
      case '$inspect':
        s.report.leftOut(call);
        s.report.trust('svelte-inspect', '$inspect writes to the console while developing and does nothing in a built page, so it is left out.', call);
        return true;
      case 'onMount': {
        const fn = this.given(call, 'onMount');
        if (!fn) return true;
        took();
        this.push('before-paint', 'mount', this.bodyOf(fn), call);
        return true;
      }
      case 'onDestroy': {
        const fn = this.given(call, 'onDestroy');
        if (!fn) return true;
        took();
        const leave = s.code.rewrite(copy(fn), { ...SCRIPT, unused: true });
        this.push('before-paint', 'mount', t.blockStatement([standsAt(t.returnStatement(leave), call)]), call);
        return true;
      }
      case 'beforeUpdate':
      case 'afterUpdate': {
        const fn = this.given(call, api!);
        if (!fn) return true;
        took();
        s.report.trust('svelte-every-update', `${api} runs after every change of the state, also one that shows nothing new; in the form it runs whenever the component is drawn.`, call);
        const step: Effect = { kind: 'effect', when: api === 'beforeUpdate' ? 'before-update' : 'before-paint', deps: 'every', body: this.bodyOf(fn), at: s.report.at(call) };
        if (api === 'beforeUpdate') s.steps.push(step);
        else this.last.push(step);
        return true;
      }
      default:
        return false;
    }
  }

  push(when: Effect['when'], deps: Effect['deps'], body: t.BlockStatement, at: t.Node): void {
    this.s.steps.push({ kind: 'effect', when, deps, body, at: this.s.report.at(at) });
  }

  /** The function an effect is given, written in place or named. */
  private given(call: t.CallExpression, what: string): Func | null {
    const { s } = this;
    const [first] = call.arguments;
    const node = t.isExpression(first) ? unwrap(first) : null;
    if (call.arguments.length !== 1 || !node) {
      s.report.loseAll('svelte-effect-shape', `${what} is given something this reader does not know.`, call);
      return null;
    }
    s.report.took(first);
    if (isFunc(node)) {
      if (node.async && what !== 'onMount' && what !== 'onDestroy') {
        s.report.loseAll('svelte-async-effect', `${what} is given an async function, whose reads after the first await Svelte does not follow; call an async function inside instead.`, call);
        return null;
      }
      return node;
    }
    // `onMount(load)`: a function by its name
    return t.arrowFunctionExpression([], standsAt(t.callExpression(node, []), first));
  }

  /** The body of an effect. What it gives back is its cleanup, as in React. */
  private bodyOf(fn: Func, how: { follows?: boolean } = {}): t.BlockStatement {
    const { s } = this;
    s.report.took(fn, fn.body);
    const rewriting = { ...SCRIPT, ...how };
    if (fn.async) {
      // Svelte gets a promise and looks at nothing in it
      const run = s.code.rewrite(copy(fn), { ...rewriting, unused: true });
      return t.blockStatement([t.expressionStatement(t.unaryExpression('void', t.callExpression(run, [])))]);
    }
    if (t.isBlockStatement(fn.body)) return s.code.rewrite(copy(fn.body), rewriting);
    const body = unwrap(fn.body);
    if (t.isAssignmentExpression(body) || t.isUpdateExpression(body) || t.isUnaryExpression(body)) return s.code.rewrite(t.blockStatement([standsAt(t.expressionStatement(copy(fn.body)), body)]), rewriting);
    const block = s.code.rewrite(t.blockStatement([standsAt(t.returnStatement(copy(fn.body)), body)]), rewriting);
    const [given] = block.body;
    if (t.isReturnStatement(given) && given.argument) block.body = this.givenBack(given.argument, given);
    return block;
  }

  /**
   * `$effect(() => save(n))` gives back whatever the call does. Svelte looks whether that is a function and leaves anything
   * else alone; React would call a number or a list as the cleanup.
   */
  private givenBack(value: t.Expression, at: t.Statement): t.Statement[] {
    const { s } = this;
    const kinds = parts(s.shapes.of(value));
    const mayBe = (is: string): boolean => kinds.some((k) => k.is === is);
    if (!mayBe('function') && !mayBe('unknown')) return [standsAt(t.expressionStatement(value), at)];
    if (!mayBe('unknown')) return [at];
    const stop = s.fresh('stop');
    const isFunction = t.binaryExpression('===', t.unaryExpression('typeof', id(stop)), t.stringLiteral('function'));
    return [constant(stop, value), standsAt(t.returnStatement(t.conditionalExpression(isFunction, id(stop), undefinedValue())), at)];
  }

  /**
   * What an effect follows that has `untrack` somewhere in the middle: the form then lists what is read outside of it.
   * Svelte follows what was read the last time it ran, so a list says the same only when the effect reads all of it every
   * time. Null where there is nothing untracked or that cannot be told; the code itself then says what is wrong.
   */
  private besideUntracked(fn: Func): t.Expression[] | null {
    const { s } = this;
    const reads: t.Expression[] = [];
    let [untracked, told] = [false, true];
    const visit = (node: t.Node, parent: t.Node | null, always: boolean): void => {
      if (!told) return;
      if (t.isCallExpression(node) && s.names.api(node.callee) === 'untrack') {
        untracked = true;
        return;
      }
      if (t.isFunction(node) && parent && !runsAtOnce(node, parent)) return;
      // `total = …` gives the name a value and does not look at it
      if (t.isAssignmentExpression(node, { operator: '=' }) && t.isIdentifier(node.left)) return visit(node.right, node, always);
      // `person.name = …` follows the person and not the name, which a list of values cannot say
      if (t.isAssignmentExpression(node) || t.isUpdateExpression(node)) {
        const target = t.isAssignmentExpression(node) ? node.left : node.argument;
        if (t.isPattern(target) || readsState(target as t.Expression, s)) told = false;
      }
      const chain = chainAt(node);
      if (chain && readsState(chain, s)) {
        const m = s.code.meaning(chain, SCRIPT);
        // only a value of the component is one thing to follow; a function may read anything
        if (m?.is !== 'place' || !always || !isStill(chain)) told = false;
        else if (!reads.some((r) => codeKey(r) === codeKey(chain))) reads.push(chain);
        return;
      }
      const maybe = t.isIfStatement(node) || t.isConditionalExpression(node) || t.isLogicalExpression(node) || t.isLoop(node) || t.isSwitchStatement(node) || t.isTryStatement(node) || t.isOptionalCallExpression(node) || t.isOptionalMemberExpression(node) || (t.isFunction(node) && node !== fn);
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        if ((key === 'property' && t.isMemberExpression(node) && !node.computed) || (key === 'key' && t.isObjectProperty(node) && !node.computed)) continue;
        const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>)[key];
        const first = key === 'test' || key === 'left' || key === 'callee' || key === 'object';
        for (const c of Array.isArray(child) ? child : [child]) if (c) visit(c, node, always && (!maybe || first));
      }
    };
    let leaves = false;
    t.traverseFast(fn.body, (n) => void (t.isIfStatement(n) && t.traverseFast(n, (x) => void ((t.isReturnStatement(x) || t.isThrowStatement(x)) && (leaves = true)))));
    if (leaves) return null;
    visit(fn.body, null, true);
    return untracked && told ? reads : null;
  }

  /**
   * `count; return untrack(() => { … })`: first the values it follows, one by one, then everything it does out of
   * Svelte's sight. This is how an effect with a list of what it follows is written in Svelte.
   */
  private told(fn: Func): { deps: t.Expression[]; body: Func } | null {
    const { s } = this;
    const statements = t.isBlockStatement(fn.body) ? fn.body.body : [standsAt(t.returnStatement(fn.body), fn.body)];
    const last = statements.at(-1);
    const end = t.isReturnStatement(last) ? last.argument : t.isExpressionStatement(last) ? last.expression : null;
    const call = end ? unwrap(end) : null;
    if (!t.isCallExpression(call) || s.names.api(call.callee) !== 'untrack') return null;
    const inner = t.isExpression(call.arguments[0]) ? unwrap(call.arguments[0]) : null;
    if (!isFunc(inner)) return null;
    const deps = statements.slice(0, -1).map((x) => (t.isExpressionStatement(x) && isRead(x.expression) ? x.expression : null));
    if (!deps.every((d): d is t.Expression => d !== null)) return null;
    s.report.took(...statements, end, call, call.callee, call.arguments[0], fn, fn.body);
    return { deps, body: inner };
  }
}

/** `person.address.city`: a name with the members read of it. */
function chainAt(node: t.Node): t.Expression | null {
  if (t.isIdentifier(node)) return node;
  return t.isMemberExpression(node) && !node.computed && chainAt(unwrap(node.object)) ? node : null;
}

/** An expression that only reads: `count`, `items.length`, `enabled() ?? true`, `[a, b]`. */
function isRead(node: t.Expression): boolean {
  let plain = true;
  t.traverseFast(node, (n) => {
    if (t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n) || t.isNewExpression(n) || t.isFunction(n)) plain = false;
    if (t.isCallExpression(n) && n.arguments.length) plain = false;
  });
  return plain;
}

