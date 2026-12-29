import * as t from '@babel/types';
import { withCleanup } from '../../form/live/cleanup.js';
import { id, isCall, isFunc, isMember, keyOf, memberKey, standsAt, type Func } from '../../form/live/tree.js';
import { allNames, copy, freshName, renameInner } from '../../form/rename.js';
import { declaredIn, unwrap } from '../../form/scope.js';
import type { FormStep } from '../../form/types.js';
import { followedIn, givesValue, isRead } from './reads.js';
import { SCRIPT, type Site } from './site.js';

type Effect = Extract<FormStep, { kind: 'effect' }>;

/**
 * What Angular runs beside the template, and when. `effect` of a component runs while the component is checked, before its
 * own template shows the new values. `afterRenderEffect`, `afterNextRender` and `afterEveryRender` run when all of the page
 * has been brought up to date, before the browser paints. An effect runs again when a signal it called has a new value.
 */
export class Effects {
  constructor(private readonly s: Site) {}

  /** Reads a call that is an effect or a cleanup; false for any other. */
  read(call: t.CallExpression): boolean {
    const { s } = this;
    if (this.isOnDestroy(call)) {
      const fn = this.given(call, 'onDestroy');
      if (!fn) return true;
      this.took(call);
      this.leave(fn, call);
      return true;
    }
    const api = s.names.api(call.callee);
    if (api !== 'effect' && api !== 'afterRenderEffect' && api !== 'afterNextRender' && api !== 'afterEveryRender') return false;
    const fn = this.given(call, api);
    if (!fn) return true;
    this.took(call);
    if (api === 'effect' && this.onlyDraws(fn)) return true;
    const when = api === 'effect' ? 'before-update' : 'before-paint';
    if (api === 'afterNextRender' || api === 'afterEveryRender') {
      const body = this.bodyOf(fn, call);
      if (body) this.push(when, api === 'afterNextRender' ? 'mount' : 'every', body, call);
      return true;
    }
    const followed = followedIn(fn.body, s);
    if (followed.element) {
      s.report.loseAll('angular-follows-element', 'This effect runs again when the element comes or goes, which the form has no word for; read the element inside untracked.', call);
      return true;
    }
    let deps: Effect['deps'];
    if (!followed.untracked) deps = 'tracked';
    else if (followed.opaque || !followed.always) {
      s.report.loseAll('angular-effect-follows', 'What this effect follows depends on what it finds while it runs, and part of it is told not to be followed; read every signal it follows at its start.', call);
      return true;
    } else deps = followed.signals.length ? followed.signals.map((d) => s.code.rewrite(copy(d), SCRIPT)) : 'mount';
    const body = this.bodyOf(fn, call);
    if (body) this.push(when, deps, body, call);
    return true;
  }

  /**
   * `void this.drawn(); this.view.markForCheck();`: draws the component again when a signal its template does not read is
   * new. The form shows a value whenever it is another one, so it needs no word for this.
   */
  private onlyDraws(fn: Func): boolean {
    const { s } = this;
    if (!t.isBlockStatement(fn.body)) return false;
    const calls = fn.body.body.map((one) => (t.isExpressionStatement(one) ? unwrap(one.expression) : null));
    const last = calls.pop();
    if (!t.isCallExpression(last) || !isMember(last.callee) || memberKey(last.callee) !== 'markForCheck' || last.arguments.length) return false;
    const view = s.code.meaning(unwrap(last.callee.object as t.Expression), SCRIPT);
    if (!view || !s.code.views.has(view) || !calls.every((one) => t.isUnaryExpression(one, { operator: 'void' }))) return false;
    s.report.leftOut(fn);
    return true;
  }

  /** What runs when the component goes: `ngOnDestroy`, `onDestroy(fn)`. */
  leave(fn: Func, at: t.Node): void {
    const { s } = this;
    const leave = s.code.rewrite(copy(fn), { ...SCRIPT, unused: true });
    this.push('before-paint', 'mount', t.blockStatement([standsAt(t.returnStatement(leave), at)]), at);
  }

  push(when: Effect['when'], deps: Effect['deps'], body: t.BlockStatement, at: t.Node): void {
    this.s.steps.push({ kind: 'effect', when, deps, body, at: this.s.report.at(at) });
  }

  private took(call: t.CallExpression): void {
    this.s.report.took(call);
    this.tookCallee(call.callee);
  }

  private tookCallee(callee: t.Node): void {
    const { s } = this;
    s.report.took(callee);
    if (!isMember(callee)) return;
    s.report.took(callee.property);
    if (isCall(callee.object)) s.report.leftOut(callee.object);
    else s.code.tookChain(callee.object);
  }

  /** `this.destroyRef.onDestroy(…)`, `inject(DestroyRef).onDestroy(…)` */
  private isOnDestroy(call: t.CallExpression | t.OptionalCallExpression): boolean {
    const { s } = this;
    const callee = unwrap(call.callee as t.Expression);
    if (!isMember(callee) || memberKey(callee) !== 'onDestroy') return false;
    const object = unwrap(callee.object);
    if (t.isCallExpression(object)) return s.names.api(object.callee) === 'inject' && t.isExpression(object.arguments[0]) && s.names.api(object.arguments[0]) === 'DestroyRef';
    const m = s.code.meaning(object, SCRIPT);
    return m !== null && s.code.lives.has(m);
  }

  /** The function an effect is given: written in place, in the one phase of an object, or named. */
  private given(call: t.CallExpression, what: string): Func | null {
    const { s } = this;
    const [first, options] = call.arguments;
    let node = t.isExpression(first) ? unwrap(first) : null;
    if (options && t.isObjectExpression(options) && options.properties.every((p) => t.isObjectProperty(p) && /^(?:injector|debugName|allowSignalWrites|manualCleanup)$/.test(keyOf(p) ?? ''))) s.report.leftOut(options);
    else if (options) node = null;
    if (t.isObjectExpression(node)) {
      const [phase, more] = node.properties;
      if (!more && phase && t.isObjectProperty(phase) && /^(?:earlyRead|write|mixedReadWrite|read)$/.test(keyOf(phase) ?? '') && t.isExpression(phase.value)) {
        s.report.took(node, phase, phase.key);
        node = unwrap(phase.value);
      } else node = null;
    }
    if (!node) {
      s.report.loseAll('angular-effect-shape', `${what} is given something this reader does not know.`, call);
      return null;
    }
    s.report.took(first);
    if (!isFunc(node)) return t.arrowFunctionExpression([], standsAt(t.callExpression(node, []), first));
    if (node.async && what !== 'onDestroy' && what !== 'afterNextRender') {
      s.report.loseAll('angular-async-effect', `${what} is given an async function, whose reads after the first await Angular does not follow; call an async function inside instead.`, call);
      return null;
    }
    return node;
  }

  /** The steps of an effect as the form has them: what it follows is said beside them, and its cleanup is what it gives back. */
  private bodyOf(given: Func, call: t.Node): t.BlockStatement | null {
    const { s } = this;
    const { report } = s;
    const fn = copy(given);
    report.took(given, given.body);
    const [cleanup] = fn.params;
    const names = new Set<string>();
    if (cleanup) {
      if (!t.isIdentifier(cleanup) || fn.params.length > 1) {
        report.loseAll('angular-effect-shape', 'What this effect is given is taken apart here in a way this reader does not know.', call);
        return null;
      }
      names.add(cleanup.name);
      report.took(cleanup);
    }
    const written = t.isBlockStatement(fn.body) ? fn.body.body : [standsAt(t.expressionStatement(fn.body), fn.body)];
    let statements = this.inOne(written);
    // `x.onDestroy(fn)` in what runs once is the cleanup of that
    const leaves = freshName('onDestroy', new Set([...allNames(fn), ...s.table.taken]));
    let registers = false;
    for (const x of statements) {
      t.traverseFast(x, (n) => {
        if (!t.isCallExpression(n) || !this.isOnDestroy(n)) return;
        this.tookCallee(n.callee);
        n.callee = id(leaves, n.callee);
        registers = true;
      });
    }
    if (registers) names.add(leaves);
    // what is only read to be followed does nothing else
    statements = statements.filter((x) => {
      const only = t.isExpressionStatement(x) && isRead(x.expression, (call) => givesValue(call, s)) && !t.isStringLiteral(x.expression);
      if (only) report.leftOut(x);
      return !only;
    });
    const done = withCleanup(statements, names, fn.async, s.table.taken, fn, (...nodes) => report.took(...nodes), 'Angular');
    if ('why' in done) {
      report.loseAll('angular-cleanup', done.why, call);
      return null;
    }
    return s.code.rewrite(t.blockStatement(done.body), SCRIPT);
  }

  /** `const a = this.a(); untracked(() => { … })`: the untracked steps come right after the others, and are the last. */
  private inOne(statements: t.Statement[]): t.Statement[] {
    const { s } = this;
    const last = statements.at(-1);
    const end = t.isExpressionStatement(last) ? unwrap(last.expression) : null;
    if (!last || !t.isCallExpression(end) || s.names.api(end.callee) !== 'untracked') return statements;
    const inner = t.isExpression(end.arguments[0]) ? unwrap(end.arguments[0]) : null;
    if (!isFunc(inner) || inner.async || inner.params.length) return statements;
    s.report.took(last, (last as t.ExpressionStatement).expression, end, end.callee, end.arguments[0], inner, inner.body);
    // both may give a name of theirs the same word
    const before = new Set(declaredIn(statements.slice(0, -1)));
    for (const name of t.isBlockStatement(inner.body) ? declaredIn(inner.body.body) : []) {
      if (before.has(name)) renameInner(inner, name, freshName(name, new Set([...allNames(...statements), ...s.table.taken])));
    }
    return [...statements.slice(0, -1), ...(t.isBlockStatement(inner.body) ? inner.body.body : [standsAt(t.expressionStatement(inner.body), inner.body)])];
  }
}
