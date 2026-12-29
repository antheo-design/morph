import * as t from '@babel/types';
import { allNames, copy, freeNames, freshName } from '../../form/rename.js';
import { namesOf, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import type { At, FormStep } from '../../form/types.js';
import { asLatest, asWrite } from '../../form/names.js';
import { codeKey } from '../../form/same.js';
import { ON_CLEANUP } from './code.js';
import { contextOf } from './contexts.js';
import { givesOf } from './gives.js';
import { live, runsAtOnce } from './live.js';
import { withSetters } from './setters.js';
import { withCleanup } from '../../form/live/cleanup.js';
import { only } from '../../form/live/shapes.js';
import type { Site } from './site.js';
import { called, constant, id, isFunc, isMember, isUndefined, member, membersOf, standsAt, statement, type Func } from '../../form/live/tree.js';
import { readWhole } from '../../form/live/named-only.js';
import type { Changes } from '../../form/live/shared.js';
import { checkWatched, type Watched } from './watched.js';

type Effect = Extract<FormStep, { kind: 'effect' }>;
const SCRIPT = { world: 'script' } as const;

const LIFE = new Set(['onMounted', 'onBeforeMount', 'onUnmounted', 'onBeforeUnmount', 'onScopeDispose', 'onUpdated', 'onBeforeUpdate']);
const WATCHERS = new Set(['watch', 'watchEffect', 'watchPostEffect']);
/** Hooks of the developer tools: they change nothing on the page. */
const FOR_TOOLS = new Set(['onRenderTracked', 'onRenderTriggered']);

/** What a watcher looks at. */
interface Source {
  /** the values it compares one by one. `whole`: part of an object that is watched as such, and is one and the same before and after */
  follows: { value: t.Expression; deep: boolean; whole: boolean }[];
  /** they are kept side by side in a list */
  several: boolean;
  /** what its callback is given, made from those values: the ones of now, or the ones seen last */
  gives: (value: (i: number) => t.Expression) => t.Expression;
  /** the callback is given exactly what is kept */
  same: boolean;
  /** a list of sources: before the first run the value from before is an empty list, not undefined */
  list: boolean;
}

interface Options {
  immediate: boolean;
  once: boolean;
  deep: boolean;
  flush: 'pre' | 'post';
}

/**
 * Watchers and lifecycle hooks, read as effects. In the form an effect runs once at the start and again when something
 * in `deps` is new, and what it returns is its cleanup. Vue's kinds differ in when they first run, so a watcher that
 * waits for the first change keeps the last value it saw in a box and does nothing while it is the same.
 */
export class Effects {
  /** what each watcher looks at, checked once every change is known */
  private readonly watched: Watched[] = [];
  /** the effects made of hooks that run once the page is there, by what they wait for */
  private readonly hooks = new Map<FormStep, 'mounted' | 'updated'>();
  /** what onBeforeMount does */
  private readonly beforeMount: FormStep[] = [];

  constructor(private readonly s: Site) {}

  /** Whether this gives back a function that stops it. */
  handles(vue: string): boolean {
    return WATCHERS.has(vue);
  }

  /** Reads the call as effects; false when it is none. `stopped`: the box that says the watcher was ended. */
  read(vue: string, call: t.CallExpression, stopped: Stop | null): boolean {
    const { report } = this.s;
    if (FOR_TOOLS.has(vue)) {
      report.leftOut(call);
      return true;
    }
    if (LIFE.has(vue)) {
      report.took(call, call.callee);
      this.life(vue, call);
      return true;
    }
    if (WATCHERS.has(vue)) {
      const effect = this.watcher(vue, call, stopped, false);
      if (effect) this.add(effect);
      return true;
    }
    if (vue === 'watchSyncEffect') {
      report.loseAll('vue-watch-sync', 'This runs in the middle of the code that changes the value; the form has effects that run once that code is done.', call);
      return true;
    }
    if (vue === 'provide') {
      this.provide(call);
      return true;
    }
    if (/^on[A-Z]/.test(vue)) {
      report.loseAll('vue-lifecycle', `${vue} has no counterpart in the form.`, call);
      return true;
    }
    return false;
  }

  /** Says which watchers would miss a change that the form shows them. */
  close(changes: Changes): void {
    this.fold();
    for (const step of this.s.steps) {
      if (usesName(step, ON_CLEANUP)) this.s.report.lose('vue-cleanup', 'A cleanup is registered here outside the code of a watcher, so which watcher it belongs to cannot be told.', step.at);
    }
    this.order();
    this.shallow(changes);
    for (const w of this.watched) checkWatched(w, changes, this.s.steps, this.s.table, this.s.report);
  }

  /** `watchEffect(() => { items.value; save() })`: it follows the ref and not what is in the list, as a watcher without `deep`. */
  private shallow(changes: Changes): void {
    const { report, table } = this.s;
    const changed = new Set(changes.made.map((c) => c.cell));
    const inEntries = new Set(changes.made.flatMap((c) => (c.object.length ? [c.cell] : [])));
    const isLater = (n: t.Node, parent: t.Node | null): boolean => asLatest(n) !== null || (t.isFunction(n) && !runsAtOnce(n, parent));
    for (const step of this.s.steps) {
      if (step.kind !== 'effect' || step.deps !== 'tracked') continue;
      for (const { cell, how } of readWhole(step.body, (n) => (t.isIdentifier(n) && changed.has(n.name) && table.kinds.get(n.name) === 'cell' ? n.name : null), isLater)) {
        if (how === 'named') report.lose('vue-watch-shallow', `Something inside ${cell} is changed in place, and this only names it, so Vue does not run it then; the form would. Read what it is about, or write a new value.`, step.at);
        else if (how === 'through') {
          if (inEntries.has(cell)) report.trust('vue-watch-through', `This goes through ${cell}, whose entries are changed from inside. Vue runs it again where it read what is changed, and the form for every change.`, step.at);
        } else report.trust('vue-watch-handed', `The function ${cell} is handed to here is taken to look at what is in it. Vue runs this for a change inside ${cell} only then.`, step.at);
      }
    }
  }

  /**
   * Vue runs the watchers of one moment in the order their sources changed, the form in the order they are written. That
   * can only be told apart where two of them, following different things, do something to the same thing.
   */
  private order(): void {
    const { steps, report } = this.s;
    const all = steps.filter((x): x is Effect => x.kind === 'effect' && x.deps !== 'mount' && x.deps !== 'every');
    const touched = new Map(all.map((e) => [e, this.touches(e.body)]));
    for (const [i, e] of all.entries()) {
      const before = all.slice(0, i).find((b) => b.when === e.when && !(Array.isArray(b.deps) && Array.isArray(e.deps) && codeKey(t.arrayExpression(b.deps)) === codeKey(t.arrayExpression(e.deps))) && [...touched.get(b)!].some((n) => touched.get(e)!.has(n)));
      if (before) report.trust('vue-watch-order', `This watcher and the one on line ${before.at.line} both act on ${[...touched.get(before)!].find((n) => touched.get(e)!.has(n))}. When both run in one go, Vue starts with the one whose source changed first, the form with the one written first.`, e.at);
    }
  }

  /** The cells and boxes a watcher writes and the props it calls. */
  private touches(body: t.BlockStatement): Set<string> {
    const { table, lastSeen } = this.s;
    const out = new Set<string>();
    walkCode(copy(body), {
      enter(n) {
        const write = asWrite(n);
        if (write) out.add(write.cell);
        if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && t.isIdentifier(n.callee) && ['prop', 'hook', 'context'].includes(table.kinds.get(n.callee.name) ?? '')) out.add(n.callee.name);
        if (t.isAssignmentExpression(n) && t.isMemberExpression(n.left) && t.isIdentifier(n.left.object) && !lastSeen.has(n.left.object.name) && table.kinds.get(n.left.object.name) === 'box') out.add(n.left.object.name);
      },
    });
    return out;
  }

  private provide(call: t.CallExpression): void {
    const { s } = this;
    const [key, value] = call.arguments;
    s.report.took(call, call.callee);
    const context = t.isExpression(key) ? contextOf(key, s) : null;
    if (!context || !t.isExpression(value)) return s.report.loseAll('vue-provide-key', 'What is provided here is named by an expression, so who takes it cannot be told.', call);
    s.report.leftOut(key);
    const wanted = new Map([...s.composables.elsewhere.underContext(context.name).written].map((key) => [key, null]));
    const given = withSetters(value, live(value, s), givesOf(value, s), wanted, s);
    s.composables.gave({ context: context.name }, value, given.gives, s);
    s.steps.push({ kind: 'provide', context: context.name, value: given.value, at: s.report.at(call) });
  }

  /** The setup is done here, and Vue runs onBeforeMount. */
  done(): void {
    this.s.steps.push(...this.beforeMount.splice(0));
  }

  /**
   * A watcher that waits for the page (`flush: 'post'`) comes before the hooks that do, wherever it is written: it is in
   * the queue from the moment the setup or the change asks for it, and they are added when the page was drawn.
   */
  private add(watcher: Effect): void {
    const { steps } = this.s;
    const starts = watcher.deps === 'tracked' || !watcher.body.body.some((x) => t.isIfStatement(x) && comparesLast(x.test));
    const later = watcher.when === 'before-paint' ? steps.filter((x) => this.hooks.get(x) === 'updated' || (starts && this.hooks.get(x) === 'mounted')) : [];
    for (const x of later) steps.splice(steps.indexOf(x), 1);
    steps.push(watcher, ...later);
  }

  private hook(waits: 'mounted' | 'updated', deps: 'mount' | 'every', body: t.BlockStatement, at: At): void {
    this.push('before-paint', deps, body, at);
    this.hooks.set(this.s.steps.at(-1)!, waits);
  }

  private push(when: Effect['when'], deps: Effect['deps'], body: t.BlockStatement, at: At): void {
    this.s.steps.push({ kind: 'effect', when, deps, body, at });
  }

  private life(vue: string, call: t.CallExpression): void {
    const { s } = this;
    const at = s.report.at(call);
    const arg = t.isExpression(call.arguments[0]) ? call.arguments[0] : null;
    if (!arg) return s.report.loseAll('vue-lifecycle', `${vue} needs a function.`, call);
    const node = unwrap(arg);
    // `onMounted(() => { watch(…) })`: the watcher starts once the elements are there
    if (vue === 'onMounted' && isFunc(node) && this.mountedWatchers(node)) return;
    const body = this.bodyOf(arg, []);
    switch (vue) {
      case 'onMounted':
        return this.hook('mounted', 'mount', body, at);
      case 'onBeforeMount':
        this.beforeMount.push({ kind: 'run', statements: standalone(body), at });
        return;
      case 'onUnmounted':
      case 'onBeforeUnmount':
      case 'onScopeDispose':
        return this.push('before-paint', 'mount', t.blockStatement([t.returnStatement(standsAt(t.arrowFunctionExpression([], body), node))]), at);
      default: {
        // after each update, and not after the first time it is drawn
        const box = s.table.claim('drawn', 'box');
        s.steps.push({ kind: 'box', name: box, init: t.booleanLiteral(false), type: null, at });
        const first = t.ifStatement(t.unaryExpression('!', current(box)), t.blockStatement([statement(t.assignmentExpression('=', current(box), t.booleanLiteral(true))), t.returnStatement()]));
        if (vue === 'onBeforeUpdate') s.report.lose('vue-before-update', 'onBeforeUpdate sees the page as it was before the change; the form has effects that run after it.', call);
        s.report.trust('vue-updated', `Vue runs ${vue} after something the component shows has changed, the form after each time the component is drawn.`, call);
        this.hook('updated', 'every', t.blockStatement([first, ...body.body]), at);
      }
    }
  }

  /** Reads `onMounted(() => { watch(…); watch(…) })`; false when there is anything else in it. */
  private mountedWatchers(fn: Func): boolean {
    const { s } = this;
    if (fn.async || fn.params.length) return false;
    const inner: t.Expression[] = t.isBlockStatement(fn.body) ? fn.body.body.map((x) => (t.isExpressionStatement(x) ? unwrap(x.expression) : t.identifier(''))) : [unwrap(fn.body)];
    const watchers = inner.filter((x): x is t.CallExpression => t.isCallExpression(x) && WATCHERS.has(s.vue(x.callee) ?? ''));
    if (!inner.length || watchers.length !== inner.length) return false;
    s.report.took(fn, fn.body, ...(t.isBlockStatement(fn.body) ? fn.body.body : []));
    for (const w of watchers) {
      const effect = this.watcher(s.vue(w.callee)!, w, null, true);
      if (effect) s.steps.push(effect);
    }
    return true;
  }

  /**
   * `mounted`: it is made in onMounted, so its first run already finds the elements. Only that one: without
   * `flush: 'post'` the later ones still come before the page shows the change, as those of any other watcher do.
   */
  private watcher(vue: string, call: t.CallExpression, stopped: Stop | null, mounted: boolean): Effect | null {
    const { s } = this;
    const { report } = s;
    const [first, second, third] = call.arguments;
    const at = report.at(call);
    report.took(call, call.callee);
    const follows = vue !== 'watch';
    const options = this.options(follows ? second : third, call, vue === 'watchPostEffect');
    if (!options || !t.isExpression(first)) return null;
    const checks: t.Statement[] = [];
    if (stopped) checks.push(t.ifStatement(current(stopped.box), t.returnStatement()));

    const when = options.flush === 'post' ? 'before-paint' : 'before-update';
    const FIRST_AFTER = "The first run of this watcher finds the elements, the later ones come before they are changed; give it flush: 'post'.";

    if (follows) {
      const body = this.stoppable(this.bodyOf(first, [], 0, checks), stopped, call);
      if (mounted && when === 'before-update' && this.readsElement(body)) report.lose('vue-watch-timing', FIRST_AFTER, call);
      return { kind: 'effect', when, deps: 'tracked', body, at };
    }

    const source = this.source(first);
    if (!source) {
      report.loseAll('vue-watch-source', 'What this watches is not a ref, a function that gives a value, or a list of those.', first);
      return null;
    }
    if (!t.isExpression(second)) {
      report.loseAll('vue-watch-callback', 'watch needs a function to run here.', call);
      return null;
    }
    const values = source.follows.map((f) => f.value);
    const { several } = source;
    const seen = (): t.Expression => (several ? t.arrayExpression(values.map((v) => copy(v))) : copy(values[0]!));
    const callback = unwrap(second);
    const wantsOld = !isFunc(callback) || (callback.params.length > 1 && usesParam(callback, 1));
    this.watched.push({ follows: source.follows.map((f) => ({ value: f.value, deep: f.deep || options.deep, old: wantsOld && !f.whole })), at: call });
    const before: t.Statement[] = [...checks];
    let old: t.Expression = id('undefined');
    if (!options.immediate || wantsOld) {
      const base = values.length === 1 && t.isIdentifier(values[0]) ? values[0].name : 'seen';
      const last = s.table.claim(`last${base.charAt(0).toUpperCase()}${base.slice(1)}`, 'box');
      s.lastSeen.add(last);
      s.steps.push({ kind: 'box', name: last, init: options.immediate ? (source.list ? t.arrayExpression([]) : null) : seen(), type: null, at });
      if (!options.immediate) {
        // it waits for the first change
        const same = values.map((v, i): t.Expression => t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('is')), [copy(v), several ? member(current(last), t.numericLiteral(i)) : current(last)]));
        before.push(t.ifStatement(same.reduce((a, b) => t.logicalExpression('&&', a, b)), t.returnStatement()));
      }
      if (wantsOld) {
        const previous = freshName('previous', new Set([...allNames(callback), ...s.table.taken]));
        old = source.same ? id(previous) : source.gives((i) => (several ? member(id(previous), t.numericLiteral(i)) : id(previous)));
        if (freeNames(old).has(previous)) before.push(constant(previous, current(last)));
      }
      before.push(statement(t.assignmentExpression('=', current(last), seen())));
    }
    if (options.once) {
      const done = s.table.claim('done', 'box');
      s.steps.push({ kind: 'box', name: done, init: t.booleanLiteral(false), type: null, at });
      before.unshift(t.ifStatement(current(done), t.returnStatement()));
      before.push(statement(t.assignmentExpression('=', current(done), t.booleanLiteral(true))));
    }
    const body = this.stoppable(this.bodyOf(second, [source.gives((i) => copy(values[i]!)), old], 2, before), stopped, call);
    if (options.immediate && mounted !== (when === 'before-paint') && this.readsElement(body)) report.lose('vue-watch-timing', mounted ? FIRST_AFTER : 'The first run of this watcher comes before the elements exist, the later ones after they changed; start it in onMounted.', call);
    return { kind: 'effect', when, deps: values, body, at };
  }

  /** Whether code looks at the page. A ref that was handed in (`target.current`) may hold an element too. */
  private readsElement(body: t.Node): boolean {
    const { kinds } = this.s.table;
    let looks = [...freeNames(body)].some((n) => kinds.get(n) === 'element' || n === 'document');
    walkCode(copy(body), {
      enter(n) {
        if (t.isMemberExpression(n) && t.isIdentifier(n.object) && t.isIdentifier(n.property, { name: 'current' }) && ['prop', 'hook', 'context'].includes(kinds.get(n.object.name) ?? '')) looks = true;
      },
    });
    return looks;
  }

  /** Whether the code of a watcher can register a cleanup, which has to run at the moment the watcher is stopped. */
  cleans(vue: string, call: t.CallExpression): boolean {
    const [at, param] = vue === 'watch' ? [1, 2] : [0, 0];
    const fn = call.arguments[at] ? unwrap(call.arguments[at]) : null;
    if (!isFunc(fn)) return false;
    let registers = fn.params.length > param;
    t.traverseFast(fn.body, (n) => {
      if (t.isCallExpression(n) && this.s.vue(n.callee) === 'onWatcherCleanup') registers = true;
    });
    return registers;
  }

  /** The body of a watcher that can be stopped: its cleanup is kept where the code that stops it can run it. */
  private stoppable(body: t.BlockStatement, stopped: Stop | null, call: t.CallExpression): t.BlockStatement {
    if (!stopped || !givesCleanup(body)) return body;
    if (!stopped.undo) {
      this.s.report.lose('vue-watch-stopped', 'Stopping this watcher runs its cleanup at that moment, and the form has no place that keeps it.', call);
      return body;
    }
    const { undo } = stopped;
    const keep = (value: t.Expression): t.Statement => statement(t.assignmentExpression('=', current(undo), value));
    const release = t.returnStatement(t.arrowFunctionExpression([], t.blockStatement(released(undo))));
    const last = body.body.at(-1);
    const before = body.body.slice(0, -1);
    if (t.isReturnStatement(last) && last.argument && !givesCleanup(t.blockStatement(before))) return t.blockStatement([...before, keep(last.argument), release]);
    return t.blockStatement([keep(t.callExpression(t.arrowFunctionExpression([], body), [])), release]);
  }

  private options(node: t.CallExpression['arguments'][number] | undefined, call: t.CallExpression, post: boolean): Options | null {
    const { report } = this.s;
    const out: Options = { immediate: false, once: false, deep: false, flush: post ? 'post' : 'pre' };
    if (!node) return out;
    const object = unwrap(node as t.Expression);
    const members = t.isObjectExpression(object) ? membersOf(object) : null;
    if (!members) {
      report.loseAll('vue-watch-options', 'The options of this watcher are not written out here.', call);
      return null;
    }
    report.took(node, object);
    for (const [key, m] of members) {
      const value = t.isObjectProperty(m) ? unwrap(m.value as t.Expression) : null;
      report.took(m, m.key, value);
      if ((key === 'immediate' || key === 'once' || key === 'deep') && t.isBooleanLiteral(value)) out[key] = value.value;
      else if (key === 'deep' && t.isNumericLiteral(value)) out.deep = value.value > 0;
      else if (key === 'flush' && t.isStringLiteral(value) && (value.value === 'pre' || value.value === 'post')) out.flush = value.value;
      else if (key === 'onTrack' || key === 'onTrigger') report.leftOut(m);
      else {
        const sync = key === 'flush' && t.isStringLiteral(value, { value: 'sync' });
        report.loseAll(sync ? 'vue-watch-sync' : 'vue-watch-options', sync ? 'This runs in the middle of the code that changes the value; the form has effects that run once that code is done.' : `The option ${key} of this watcher is not a plain yes or no.`, call);
        return null;
      }
    }
    return out;
  }

  /** What a watcher looks at, as values of the form. */
  private source(node: t.Expression, inList = false): Source | null {
    const { s } = this;
    const n = unwrap(node);
    if (t.isArrayExpression(n) && !inList) {
      const parts = n.elements.map((e) => (t.isExpression(e) ? this.source(e, true) : null));
      if (!parts.every((p) => p !== null)) return null;
      s.report.took(node, n);
      const starts = parts.map((_, i) => parts.slice(0, i).reduce((sum, p) => sum + p.follows.length, 0));
      return {
        follows: parts.flatMap((p) => p.follows),
        several: true,
        gives: (value) => t.arrayExpression(parts.map((p, i) => p.gives((j) => value(starts[i]! + j)))),
        same: parts.every((p) => p.same),
        list: true,
      };
    }
    const one = (value: t.Expression): Source => ({ follows: [{ value, deep: false, whole: false }], several: false, gives: (v) => v(0), same: true, list: false });
    const m = s.code.meaning(n, SCRIPT);
    if (m?.is === 'ref') {
      s.code.tookChain(node);
      return one(s.code.read({ is: 'place', cell: m.cell, path: m.path ?? [] }, n)!);
    }
    if (m?.is === 'getter') {
      s.code.tookChain(node);
      return one(copy(m.value));
    }
    if (m?.is === 'object' || (m?.is === 'place' && m.cell.deep)) {
      // the props, or a reactive object: each member counts, and what is inside it unless it belongs to the parent
      const members = m.is === 'object' ? [...m.members.values()] : [m];
      const follows = members.flatMap((x) => {
        const value = s.code.read(x, n);
        return value ? [{ value, deep: !(x.is === 'place' && x.cell.kind === 'prop'), whole: true }] : [];
      });
      s.code.tookChain(node);
      const whole = s.code.read(m, n);
      return follows.length && whole ? { follows, several: follows.length > 1, gives: () => copy(whole), same: false, list: false } : null;
    }
    if (!isFunc(n) || n.async || n.params.length) return null;
    s.report.took(node, n, t.isBlockStatement(n.body) ? n.body : null, t.isBlockStatement(n.body) ? n.body.body[0] : null);
    const value = s.code.rewrite(copy(called(n)), SCRIPT);
    const inner = unwrap(value);
    // a list made on the spot is a new one when a part of it is, so its parts are compared one by one
    const parts = t.isArrayExpression(inner) && !inList ? inner.elements : [];
    if (parts.length && parts.every((e): e is t.Expression => t.isExpression(e) && this.stays(e))) {
      s.report.took(inner);
      return { follows: parts.map((e) => ({ value: e, deep: false, whole: false })), several: true, gives: (v) => t.arrayExpression(parts.map((_, i) => v(i))), same: true, list: false };
    }
    if (this.stays(value)) return one(value);
    // anything else is worked out once for each change of what it reads, as Vue does, and compared after that
    const name = s.table.claim('watched', 'derived', s.shapes.of(value));
    s.steps.push({ kind: 'derived', name, value, memo: true, type: null, at: s.report.at(n) });
    return one(id(name));
  }

  /** Whether working a value out again gives the same one while nothing it reads has changed: no new object is made. */
  private stays(node: t.Expression): boolean {
    if (only(this.s.shapes.of(node), 'string', 'number', 'boolean', 'nothing')) return true;
    const n = unwrap(node);
    if (isMember(n)) return t.isExpression(n.object) && this.stays(n.object) && (!n.computed || (t.isExpression(n.property) && this.stays(n.property)));
    if (t.isConditionalExpression(n)) return this.stays(n.consequent) && this.stays(n.alternate);
    if (t.isLogicalExpression(n)) return this.stays(n.left) && this.stays(n.right);
    return t.isIdentifier(n);
  }

  /**
   * The body of an effect: `first`, then what the function does with its parameters set to `values`. The parameter at
   * `cleanupAt` is the function that registers a cleanup.
   */
  private bodyOf(node: t.Expression, values: t.Expression[], cleanupAt = -1, first: t.Statement[] = []): t.BlockStatement {
    const { s } = this;
    const fn = unwrap(node);
    if (!isFunc(fn)) {
      const callee = s.code.rewrite(copy(node), SCRIPT);
      return t.blockStatement([...first, statement(t.callExpression(callee, trimmed(values)))]);
    }
    s.report.took(node, fn, t.isFunctionExpression(fn) ? fn.id : null);
    const work = s.code.rewrite(copy(fn), { ...SCRIPT, unused: true });
    const params: t.Statement[] = [];
    let register: string | null = null;
    work.params.forEach((p, i) => {
      if (i === cleanupAt && t.isIdentifier(p)) {
        register = p.name;
        s.report.leftOut(fn.params[i]);
        return;
      }
      const value = values[i];
      if (!value || i > cleanupAt) {
        s.report.loseAll('vue-callback-argument', 'Nothing is given to this function for this parameter.', fn.params[i]!);
        return;
      }
      const names = namesOf(p);
      if (!names.some((n) => freeNames(work.body).has(n))) return void s.report.leftOut(fn.params[i]);
      params.push(t.variableDeclaration('const', [t.variableDeclarator(p as t.LVal, copy(value))]));
    });
    const own = t.isBlockStatement(work.body) ? work.body.body : [statement(work.body)];
    if (t.isBlockStatement(fn.body)) s.report.took(fn.body);
    const names = new Set([...(register ? [register] : []), ON_CLEANUP]);
    const done = withCleanup(own, names, work.async, s.table.taken, work, (...nodes) => s.report.took(...nodes), 'Vue');
    if ('why' in done) {
      s.report.lose('vue-cleanup', done.why, fn);
      return t.blockStatement([...first, ...params, ...own]);
    }
    return t.blockStatement([...first, ...params, ...done.body]);
  }

  /**
   * `let cleanup; onMounted(() => { …; cleanup = stop }); onUnmounted(() => cleanup?.())` is one effect that returns its
   * cleanup, written over three statements. It is read as that when the variable is used for nothing else.
   */
  private fold(): void {
    const { steps, table } = this.s;
    for (const box of [...steps]) {
      if (box.kind !== 'box' || box.init) continue;
      const users = steps.filter((x) => x !== box && usesName(x, box.name));
      const [start, end] = users;
      if (users.length !== 2 || start?.kind !== 'effect' || end?.kind !== 'effect' || start.deps !== 'mount' || end.deps !== 'mount' || start.when !== end.when) continue;
      if (!callsOnly(end.body, box.name)) continue;
      const body = returnInstead(start.body, box.name, (n) => this.s.report.took(n));
      if (!body) continue;
      start.body = body;
      this.s.report.leftOut(end.body);
      steps.splice(steps.indexOf(end), 1);
      steps.splice(steps.indexOf(box), 1);
      table.kinds.delete(box.name);
    }
  }
}

/** `Object.is(n, lastN.current)`, alone or for each of several values: the watcher waits for the first change. */
function comparesLast(test: t.Expression): boolean {
  if (t.isLogicalExpression(test, { operator: '&&' })) return comparesLast(test.left);
  return t.isCallExpression(test) && t.isMemberExpression(test.callee) && t.isIdentifier(test.callee.object, { name: 'Object' }) && t.isIdentifier(test.callee.property, { name: 'is' });
}

/** The boxes a watcher is stopped through: whether it is, and what it has to undo then. */
export interface Stop {
  box: string;
  undo: string | null;
}

/** Runs what a stopped watcher kept, once. */
export function released(undo: string): t.Statement[] {
  return [statement(t.optionalCallExpression(current(undo), [], true)), statement(t.assignmentExpression('=', current(undo), t.nullLiteral()))];
}

/** The statements of a function's body, to stand on their own; one that returns early stays a function called on the spot. */
export function standalone(body: t.BlockStatement): t.Statement[] {
  let returns = false;
  t.traverseFast(copy(body), (n) => {
    // a return inside a function of the body is that function's
    if (t.isFunction(n)) n.body = t.blockStatement([]);
    else if (t.isReturnStatement(n)) returns = true;
  });
  return returns ? [statement(t.callExpression(t.arrowFunctionExpression([], body), []))] : body.body;
}

export function current(box: string): t.MemberExpression {
  return t.memberExpression(t.identifier(box), t.identifier('current'));
}

function trimmed(values: t.Expression[]): t.Expression[] {
  const out = [...values];
  while (out.length && isUndefined(out.at(-1))) out.pop();
  return out;
}

function usesParam(fn: Func, index: number): boolean {
  const p = fn.params[index];
  return p !== undefined && namesOf(p).some((n) => freeNames(fn.body).has(n));
}

function usesName(step: FormStep, name: string): boolean {
  const pieces = 'body' in step ? [step.body] : 'node' in step ? [step.node] : 'value' in step ? [step.value] : 'init' in step ? (step.init ? [step.init] : []) : 'statements' in step ? step.statements : 'call' in step ? [step.call] : 'members' in step ? [step.members] : [];
  return pieces.some((p) => freeNames(p).has(name));
}

/** `() => cleanup.current?.()` as the whole of an effect's cleanup. */
function callsOnly(body: t.BlockStatement, name: string): boolean {
  const [only] = body.body;
  if (body.body.length !== 1 || !t.isReturnStatement(only) || !isFunc(only.argument)) return false;
  const inner = only.argument.body;
  const run = t.isBlockStatement(inner) ? (inner.body.length === 1 && t.isExpressionStatement(inner.body[0]) ? inner.body[0].expression : null) : inner;
  const isBox = (n: t.Node): boolean => t.isMemberExpression(n) && t.isIdentifier(n.object, { name }) && t.isIdentifier(n.property, { name: 'current' });
  if ((t.isOptionalCallExpression(run) || t.isCallExpression(run)) && !run.arguments.length) return isBox(run.callee);
  return t.isLogicalExpression(run, { operator: '&&' }) && isBox(run.left) && t.isCallExpression(run.right) && isBox(run.right.callee);
}

/** The body with `box.current = stop` at its ends turned into `return stop`; null when the box is used in another way. */
function returnInstead(body: t.BlockStatement, name: string, took: (node: t.Node) => void): t.BlockStatement | null {
  let left = 0;
  const turn = (list: t.Statement[]): t.Statement[] =>
    list.map((x, i) => {
      if (t.isIfStatement(x) && (i === list.length - 1 || t.isReturnStatement(list[i + 1]))) {
        const side = (b: t.Statement): t.Statement => (t.isBlockStatement(b) ? { ...b, body: turn(b.body) } : (turn([b])[0] ?? b));
        return { ...x, consequent: side(x.consequent), alternate: x.alternate ? side(x.alternate) : x.alternate };
      }
      const write = t.isExpressionStatement(x) ? unwrap(x.expression) : null;
      const isWrite = t.isAssignmentExpression(write, { operator: '=' }) && t.isMemberExpression(write.left) && t.isIdentifier(write.left.object, { name });
      const last = i === list.length - 1 || (t.isReturnStatement(list[i + 1]) && !(list[i + 1] as t.ReturnStatement).argument);
      if (!isWrite || !last) return x;
      [x, write, write.left].forEach(took);
      return standsAt(t.returnStatement(write.right), x);
    });
  const out = t.blockStatement(turn(body.body));
  // what follows a return is never reached
  out.body = out.body.filter((x, i) => !(i > 0 && t.isReturnStatement(x) && !x.argument && t.isReturnStatement(out.body[i - 1])));
  walkCode(copy(out), { name: (n) => void (n.name === name && left++) });
  return left ? null : out;
}

function givesCleanup(body: t.BlockStatement): boolean {
  let found = false;
  walkCode(copy(body), {
    enter(n) {
      if (t.isFunction(n)) return false;
      if (t.isReturnStatement(n) && n.argument) found = true;
      return undefined;
    },
  });
  return found;
}
