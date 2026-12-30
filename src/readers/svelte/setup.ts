import * as t from '@babel/types';
import { capitalize } from '../../form/live/attributes.js';
import { only, type Shape } from '../../form/live/shapes.js';
import { called, id, isFunc, isStill, isUndefined, keyOf, member, standsAt, type Func } from '../../form/live/tree.js';
import { isElementType, typeArgument } from '../../form/live/types.js';
import { isCheap, isPure, onlyCurrent, renamed, shapesOf, typeOf, widened, withMissing, withoutNull } from '../../form/live/values.js';
import { copy } from '../../form/rename.js';
import { isTypeOnly, namesOf, unwrap } from '../../form/scope.js';
import { Contexts } from './contexts.js';
import { Effects } from './effects.js';
import { hookArguments, meaningOfHook } from './hook-calls.js';
import { resultUnused } from './idle.js';
import { checkOutsiders } from './libraries.js';
import { readsState } from './live.js';
import type { FormImport } from '../../form/types.js';
import type { Filled, Scan } from './scan.js';
import { SCRIPT, type Site } from './site.js';
import { isStore, storeOf, subscribed } from './stores.js';
import { changesValue } from './uses.js';

export const NOTHING = (): void => undefined;

/**
 * One statement of a script, read in three rounds over the whole: making it gives its names their meaning, `shape` works
 * out what kind of value each holds, and `read` writes the steps. A function near the top may use a state made further
 * down, so nothing is rewritten before every name is known.
 */
export interface Reading {
  shape?: () => void;
  read: () => void;
}

type Took = (...more: (t.Node | null | undefined)[]) => void;

/** The code Svelte runs once for each component (`<script>`) or each call of a function with runes. */
export class Setup {
  readonly effects: Effects;
  readonly contexts: Contexts;
  private readonly refs: ReadonlyMap<string, Filled[]>;
  /** elements a parent reaches (`ref = $bindable(null)`), by the name in the script */
  protected readonly given = new Set<string>();

  constructor(
    protected readonly s: Site,
    protected readonly scan: Scan | null,
    /** the imports of the file's form, for what a step needs beside them */
    private readonly imports: FormImport[] = [],
  ) {
    this.effects = new Effects(s);
    this.contexts = new Contexts(s);
    const refs = new Map<string, Filled[]>();
    for (const r of scan?.refs ?? []) {
      const node = unwrap(r.code);
      const name = t.isIdentifier(node) ? node.name : t.isMemberExpression(node) && t.isIdentifier(node.object) && !node.computed && t.isIdentifier(node.property, { name: 'current' }) ? `${node.object.name}.current` : null;
      if (name) refs.set(name, [...(refs.get(name) ?? []), r]);
    }
    this.refs = refs;
  }

  read(statements: t.Statement[]): void {
    const readings = this.hoisted(statements).map((x) => this.statement(x));
    for (const r of readings) r.shape?.();
    for (const r of readings) r.read();
    checkOutsiders(this.s);
  }

  /** `let data = load(); function load() {…}`: a function is there before the first line runs, wherever it is written. */
  private hoisted(statements: t.Statement[]): t.Statement[] {
    const place = (n: t.Node): number => n.loc?.start.index ?? 0;
    const isEarly = (x: t.Statement): boolean => t.isFunctionDeclaration(x) && !!x.id && this.s.uses.of(x.id.name).some((u) => !u.template && !u.later && place(u.node) < place(x));
    return statements.some(isEarly) ? [...statements.filter((x) => t.isFunctionDeclaration(x)), ...statements.filter((x) => !t.isFunctionDeclaration(x))] : statements;
  }

  protected statement(x: t.Statement): Reading {
    const { report } = this.s;
    if (isTypeOnly(x) || t.isImportDeclaration(x)) return { read: NOTHING };
    if (t.isEmptyStatement(x)) return { read: () => report.took(x) };
    if (t.isFunctionDeclaration(x) && x.id) {
      const node = standsAt(t.functionExpression(null, x.params as t.FunctionExpression['params'], x.body, x.generator, x.async), x);
      node.returnType = x.returnType ?? null;
      node.typeParameters = x.typeParameters ?? null;
      return this.func(x.id.name, node, x, () => report.took(x, x.id));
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
      return { read: () => report.loseAll('svelte-class-in-component', 'A class or enum is declared anew for each component here; put it in a file or in <script module>.', x) };
    }
    return { read: () => (t.isExpressionStatement(x) ? this.expression(x) : this.run(x)) };
  }

  private expression(x: t.ExpressionStatement): void {
    const { s } = this;
    const node = unwrap(x.expression);
    if (t.isAwaitExpression(node)) return s.report.loseAll('svelte-async-script', 'The script waits here, so the component shows only when that is done; the form has components that show at once.', x);
    // `$inspect(x).with(fn)`
    if (t.isCallExpression(node) && t.isMemberExpression(node.callee) && t.isCallExpression(node.callee.object) && s.names.rune(node.callee.object.callee) === '$inspect') {
      s.report.leftOut(x);
      return;
    }
    if (t.isCallExpression(node)) {
      if (this.effects.read(node) || this.contexts.provide(node)) return s.report.took(x);
      if (this.hook(node)) {
        s.report.took(x);
        return this.pushHook([], null, node, x);
      }
    }
    this.run(x);
  }

  protected run(x: t.Statement): void {
    const { s } = this;
    s.steps.push({ kind: 'run', statements: [s.code.rewrite(copy(x), { ...SCRIPT, unused: true })], at: s.report.at(x) });
  }

  protected func(name: string, node: Func, at: t.Node, took: () => void): Reading {
    const { s } = this;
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

  /** The props of a component; a function with runes has none. */
  protected asProps(_d: t.VariableDeclarator, _call: t.CallExpression, _took: Took): Reading | null {
    return null;
  }

  protected lost(d: t.VariableDeclarator, code: string, message: string): Reading {
    for (const n of namesOf(d.id)) this.s.table.mean(n, { is: 'lost' });
    return { read: () => this.s.report.loseAll(code, message, d) };
  }

  /** One variable, and the values of the stores it holds (`$cart`), which are listened to right after it. */
  protected variable(d: t.VariableDeclarator, kind: string): Reading {
    const { s } = this;
    const made = this.declared(d, kind);
    const listens = namesOf(d.id)
      .filter((n) => s.uses.of(`$${n}`).length && !s.table.has(`$${n}`) && !s.names.rune(id(`$${n}`)))
      .map((n) => subscribed(n, d, s, this.imports));
    if (!listens.length) return made;
    return { ...(made.shape ? { shape: made.shape } : {}), read: () => (made.read(), listens.forEach((l) => l.read())) };
  }

  private declared(d: t.VariableDeclarator, kind: string): Reading {
    const { s } = this;
    const { report, table } = s;
    const init = d.init ? unwrap(d.init) : null;
    const name = t.isIdentifier(d.id) ? d.id.name : null;
    const took: Took = (...more) => report.took(d, name ? d.id : null, d.init, ...more);
    if (t.isAwaitExpression(init)) return this.lost(d, 'svelte-async-script', 'The script waits here, so the component shows only when that is done; the form has components that show at once.');
    if (t.isCallExpression(init)) {
      const tookCall = (): void => {
        took(init, init.callee);
        if (t.isMemberExpression(init.callee)) report.took(init.callee.object, init.callee.property);
      };
      const rune = s.names.rune(init.callee);
      if (rune) return this.rune(rune, init, d, name, tookCall);
      const api = s.names.api(init.callee);
      const made = api ? this.made(api, init, d, name, tookCall) : (storeOf(init, d, name, s, tookCall) ?? this.contexts.asked(init, d, name, tookCall));
      if (made) return made;
      if (this.hook(init)) return this.result(d, init, took);
    }
    const reactive = t.isNewExpression(init) && t.isIdentifier(init.callee) ? s.names.api(init.callee) : null;
    if (reactive && t.isNewExpression(init)) return this.collection(reactive, init, d, name, took);
    if (t.isNewExpression(init) && t.isIdentifier(init.callee)) {
      const { name: made } = init.callee;
      // a class with state in it is a function with runes by now (classes.ts), and making one is calling that
      if (s.project.hook(s.file, made)) return this.result(d, standsAt(t.callExpression(init.callee, init.arguments), init), () => took(init));
      const why = s.project.whyStateful(s.file, made);
      if (why) return this.lost(d, 'svelte-class', why);
    }
    const uses = namesOf(d.id).flatMap((n) => s.uses.of(n));
    const replaced = namesOf(d.id).some((n) => s.uses.isReplaced(n));
    if (name && isFunc(init) && !replaced) return this.func(name, init, d, () => took());

    if (name && init && !replaced && isStore(init, s)) return this.constant(name, d, d.init!, took);

    const ref = name ? this.elementOf(name, d, init, took) : null;
    if (ref) return ref;
    if (s.legacy && this.scan && name && (kind !== 'const' || uses.some(changesValue)) && (replaced || uses.some(changesValue)) && uses.some((u) => u.tracked)) {
      // in Svelte 4 every variable of the component that changes is state
      const cell = this.cell(name, d, d.init ?? null, typeOf(d.id), true, took);
      s.code.quiet.add(s.table.cellOf(name)!.name);
      return cell;
    }
    const current = name && init && !replaced && kind === 'const' ? onlyCurrent(init) : null;
    if (current && name) {
      // `const timer = { current: null }` is what a ref of React is, also when it is handed on whole
      const filled = this.refs.get(`${name}.current`);
      const type = t.isTSTypeLiteral(typeOf(d.id)) ? (typeOf(d.id) as t.TSTypeLiteral).members.find((m): m is t.TSPropertySignature => t.isTSPropertySignature(m) && keyOf(m) === 'current') : null;
      const held = type?.typeAnnotation?.typeAnnotation ?? null;
      const isElement = (filled !== undefined && !filled.some((f) => f.inList)) && t.isNullLiteral(unwrap(current.value as t.Expression));
      const form = table.claim(name, isElement ? 'element' : 'box');
      table.mean(name, { is: 'plain', name: form });
      return {
        read: () => {
          took(init, current, current.key);
          if (isElement) {
            report.took(current.value);
            s.steps.push({ kind: 'element', name: form, type: held && withoutNull(held), at: report.at(d) });
          } else s.steps.push({ kind: 'box', name: form, init: s.code.rewrite(copy(current.value as t.Expression), SCRIPT), type: held, at: report.at(d) });
        },
      };
    }
    if (name && (replaced || (init === null && kind !== 'const') || (init && isMutable(init) && uses.some(changesValue)))) return this.box(name, d, took);
    if (!init) return this.lost(d, 'svelte-value', 'This declares a name without a value.');
    if (!name) return replaced ? this.lost(d, 'svelte-let-pattern', 'Names taken out of a value by a pattern are changed later; declare each of them on its own.') : this.takenOnce(d, d.init!, took);
    return this.constant(name, d, d.init!, took);
  }

  /** A variable Svelte does not follow: it is written without showing anything new. */
  private box(name: string, d: t.VariableDeclarator, took: Took): Reading {
    const { s } = this;
    const followed = s.uses.of(name).find((u) => u.tracked === 'shown');
    if (followed && !s.legacy) {
      return this.lost(d, 'svelte-let-in-template', `The template reads ${name}, a plain variable that changes; Svelte shows its new value only when something else makes it draw again. Make it $state.`);
    }
    const form = s.table.claim(name, 'box');
    s.table.mean(name, { is: 'place', cell: { name: form, kind: 'box', write: { by: 'cell' }, deep: true }, path: [] });
    return {
      read: () => {
        took();
        s.steps.push({ kind: 'box', name: form, init: d.init ? s.code.rewrite(copy(d.init), SCRIPT) : null, type: typeOf(d.id), at: s.report.at(d) });
      },
    };
  }

  /**
   * What `bind:this` fills. A variable that only code reads is an element ref. Where the view follows the element, or an
   * effect waits for one that comes and goes, it is state that the element sets.
   */
  private elementOf(name: string, d: t.VariableDeclarator, init: t.Expression | null, took: Took): Reading | null {
    const { s } = this;
    const filled = this.refs.get(name);
    if (!filled && !this.given.has(name)) return null;
    if (init && !t.isNullLiteral(init) && !isUndefined(init)) return null;
    if (filled?.some((f) => f.inList)) return null;
    const uses = s.uses.of(name);
    if (s.uses.isReplaced(name)) return null;
    const type = this.typeOfState(d);
    const shown = uses.some((u) => u.tracked === 'shown') || (uses.some((u) => u.tracked === 'effect') && (filled ?? []).some((f) => f.inBlock));
    const holds = filled?.some((f) => f.component) ? ({ holds: 'component' } as const) : {};
    const form = s.table.claim(name, shown ? 'cell' : 'element');
    s.table.mean(name, { is: 'place', cell: { name: form, kind: shown ? 'cell' : 'element', write: { by: 'cell' }, deep: false, ...(shown ? { element: 0 } : holds) }, path: [] });
    return {
      read: () => {
        took();
        s.report.leftOut(d.init);
        const at = s.report.at(d);
        if (shown) s.steps.push({ kind: 'cell', name: form, init: t.nullLiteral(), lazy: false, type, at });
        else s.steps.push({ kind: 'element', name: form, type: type && withoutNull(type), at });
      },
    };
  }

  /** `let x = $state<T>()`, `let x: T = $state()`, `let x: T`: T. */
  private typeOfState(d: t.VariableDeclarator): t.TSType | null {
    const init = d.init ? unwrap(d.init) : null;
    return (t.isCallExpression(init) ? typeArgument(init) : null) ?? typeOf(d.id);
  }

  private rune(rune: string, call: t.CallExpression, d: t.VariableDeclarator, name: string | null, tookCall: () => void): Reading {
    const { s } = this;
    const [first] = call.arguments;
    const arg = t.isExpression(first) ? first : null;
    switch (rune) {
      case '$props': {
        const props = this.asProps(d, call, tookCall);
        return props ?? this.lost(d, 'svelte-props', 'The props are asked for here outside a component.');
      }
      case '$props.id': {
        if (!name) break;
        const form = s.table.claim(name, 'id', { is: 'string' });
        s.table.mean(name, { is: 'plain', name: form });
        return { read: () => (tookCall(), s.steps.push({ kind: 'id', name: form, at: s.report.at(d) })) };
      }
      case '$state':
      case '$state.raw': {
        if (!name) return this.lost(d, 'svelte-state-pattern', `${rune} gives names taken out by a pattern here; declare each of them on its own.`);
        const element = this.elementOf(name, d, arg ? unwrap(arg) : null, tookCall);
        if (element) return element;
        if (t.isNewExpression(arg && unwrap(arg)) && s.project.isStateful(s.file, nameOfCallee(unwrap(arg!)))) return this.lost(d, 'svelte-class', 'A class with state of its own is kept in state here; the form has state in components and hooks.');
        return this.cell(name, d, arg, this.typeOfState(d), rune === '$state', tookCall);
      }
      case '$derived':
      case '$derived.by':
        if (arg) return this.derived(rune, d, call, arg, name, tookCall);
        break;
    }
    return this.lost(d, 'svelte-rune', `${rune} is used here in a way this reader has no reading for.`);
  }

  protected cell(name: string, d: t.VariableDeclarator, arg: t.Expression | null, type: t.TSType | null, deep: boolean, tookCall: () => void): Reading {
    const { s } = this;
    const form = s.table.claim(name, 'cell');
    s.table.mean(name, { is: 'place', cell: { name: form, kind: 'cell', write: { by: 'cell' }, deep, ...(type && isElementType(type) ? { element: 0 } : {}) }, path: [] });
    let init: t.Expression | null = null;
    return {
      shape: () => {
        init = arg ? s.code.rewrite(copy(arg), SCRIPT) : null;
        const start: Shape = init ? s.shapes.of(init) : { is: 'nothing' };
        s.table.shapes.set(form, type ? withMissing(s.shapes.ofType({ type, file: s.file }), arg === null) : widened(start));
      },
      read: () => {
        tookCall();
        s.steps.push({ kind: 'cell', name: form, init, lazy: init !== null && !isCheap(init), type, ...(deep && { wraps: true }), at: s.report.at(d) });
      },
    };
  }

  private derived(rune: string, d: t.VariableDeclarator, call: t.CallExpression, arg: t.Expression, name: string | null, tookCall: () => void): Reading {
    const { s } = this;
    const fn = rune === '$derived.by' ? unwrap(arg) : null;
    if (t.isCallExpression(fn)) {
      const context = this.contexts.asked(fn, d, name, () => (tookCall(), s.report.took(arg, fn), s.report.leftOut(fn.callee)), true);
      if (context) return context;
    }
    if (isFunc(fn) && (fn.async || fn.generator)) return this.lost(d, 'svelte-async-derived', 'This value is a promise that is worked out again and again, which the form has no step for.');
    if (t.isAwaitExpression(unwrap(arg))) return this.lost(d, 'svelte-async-derived', 'This value waits for a promise, and the component with it; the form has components that show at once.');
    const source = isFunc(fn) ? called(fn) : fn ? standsAt(t.callExpression(arg, []), arg) : arg;
    const tookFn = (): void => {
      if (!isFunc(fn)) return;
      s.report.took(arg, fn, t.isBlockStatement(fn.body) ? fn.body : null, t.isBlockStatement(fn.body) && fn.body.body.length === 1 ? fn.body.body[0] : null);
    };
    let value: t.Expression | null = null;
    // `const { size } = $derived(props)` takes some of the members the props are known by
    const known = !name && s.code.meaning(source, SCRIPT)?.is === 'object';
    const work = (): t.Expression => {
      if (value) return value;
      const whole = s.code.rewrite(copy(source), { ...SCRIPT, follows: true } as typeof SCRIPT);
      return (value = known ? s.code.onlyTaken(d.id, whole) : whole);
    };
    if (!name) {
      const names = namesOf(d.id);
      if (names.some((n) => s.uses.isReplaced(n))) return this.lost(d, 'svelte-derived-written', 'Names taken out of a value that is worked out are given other values later; declare each of them on its own.');
      const pattern = this.pattern(d.id as t.LVal, names, 'derived');
      return {
        shape: () => shapesOf(pattern, s.shapes.of(work()), s),
        read: () => {
          tookCall();
          tookFn();
          s.report.leftOut(d.id);
          s.steps.push({ kind: 'taken', pattern: s.code.rewrite(pattern, SCRIPT), names: namesOf(pattern), value: work(), at: s.report.at(d) });
        },
      };
    }
    const type = typeArgument(call) ?? typeOf(d.id);
    const shape = (form: string) => (): void => void s.table.shapes.set(form, type ? s.shapes.ofType({ type, file: s.file }) : s.shapes.of(work()));
    if (!s.uses.isReplaced(name)) {
      const form = s.table.claim(name, 'derived');
      s.table.mean(name, { is: 'place', cell: { name: form, kind: 'derived', write: { by: 'nobody', why: 'it is worked out from other values' }, deep: false }, path: [] });
      return {
        shape: shape(form),
        read: () => {
          tookCall();
          tookFn();
          s.steps.push({ kind: 'derived', name: form, value: work(), memo: true, type, at: s.report.at(d) });
        },
      };
    }
    // a value that is worked out and can be given another one until it is worked out anew
    const form = s.table.claim(name, 'derived');
    const from = s.table.claim(`${name}Source`, 'derived');
    const over = s.table.claim(`${name}Set`, 'cell');
    const set = s.table.claim(`set${capitalize(name)}`, 'function');
    s.table.mean(name, { is: 'place', cell: { name: form, kind: 'derived', write: { by: 'call', name: set }, deep: false }, path: [] });
    return {
      shape: shape(form),
      read: () => {
        tookCall();
        tookFn();
        const at = s.report.at(d);
        s.report.trust('svelte-derived-written', `${name} is given another value until what it is worked out from changes. The form tells such a change by the value it gives, so one that gives the same value again does not take the other one away.`, d);
        const next = s.fresh('next');
        s.steps.push({ kind: 'derived', name: from, value: work(), memo: true, type, at });
        s.steps.push({ kind: 'cell', name: over, init: t.nullLiteral(), lazy: false, type: null, at });
        const kept = (key: string): t.Expression => member(id(over), key);
        const test = t.logicalExpression('&&', t.binaryExpression('!==', id(over), t.nullLiteral()), t.callExpression(t.memberExpression(id('Object'), id('is')), [kept('of'), id(from)]));
        s.steps.push({ kind: 'derived', name: form, value: t.conditionalExpression(test, kept('value'), id(from)), memo: true, type: null, at });
        const write = t.callExpression(id('$write'), [id(over), t.objectExpression([t.objectProperty(id('of'), id(from)), t.objectProperty(id('value'), id(next))])]);
        s.steps.push({ kind: 'function', name: set, node: t.arrowFunctionExpression([id(next)], t.blockStatement([t.expressionStatement(write)])), at });
      },
    };
  }

  /** What a function of Svelte gives, when it is kept under a name. */
  private made(api: string, call: t.CallExpression, d: t.VariableDeclarator, name: string | null, tookCall: () => void): Reading | null {
    const { s } = this;
    if (api === 'createEventDispatcher' && name) {
      s.table.mean(name, { is: 'emit' });
      return { read: tookCall };
    }
    return this.contexts.asked(call, d, name, tookCall);
  }

  /** `new SvelteSet()`, `new SvelteMap()`: a collection whose changes are shown, kept in a cell like a list. */
  private collection(api: string, made: t.NewExpression, d: t.VariableDeclarator, name: string | null, took: Took): Reading {
    const plain = api === 'SvelteSet' ? 'Set' : api === 'SvelteMap' ? 'Map' : null;
    if (!plain || !name) return this.lost(d, 'svelte-reactivity', `The form has no counterpart for ${api}, whose own fields are followed; keep a plain value in $state.`);
    const start = standsAt(t.newExpression(id(plain, made.callee), made.arguments), made);
    start.typeParameters = made.typeParameters ?? null;
    const args = (made.typeParameters ?? null) as t.TSTypeParameterInstantiation | null;
    const type = args ? t.tsTypeReference(id(plain), args) : null;
    const cell = this.cell(name, d, start, type, true, () => took(made, made.callee));
    this.s.code.collections.add(this.s.table.cellOf(name)!.name);
    return cell;
  }

  private hook(call: t.CallExpression): boolean {
    const { s } = this;
    return t.isIdentifier(call.callee) && !s.table.has(call.callee.name) && s.project.hook(s.file, call.callee.name) !== null;
  }

  /** `const menu = useMenu(…)`, `const { open, toggle } = useMenu(…)` */
  private result(d: t.VariableDeclarator, call: t.CallExpression, took: Took): Reading {
    const { s } = this;
    const { name: hook } = call.callee as t.Identifier;
    const facts = s.project.hook(s.file, hook)!;
    if (t.isIdentifier(d.id)) {
      if (s.uses.isReplaced(d.id.name)) return this.lost(d, 'svelte-hook-replaced', `What ${hook} gives is replaced by something else later.`);
      const form = s.table.claim(d.id.name, 'hook', s.project.shapeOfHook(s.file, hook) ?? undefined);
      s.table.mean(d.id.name, meaningOfHook(form, facts));
      const pattern = id(form, d.id);
      return { read: () => (took(), this.pushHook([form], pattern, call, d)) };
    }
    const live = [...(facts.gives.is === 'members' ? facts.gives.members : [])].filter(([, m]) => m.live).map(([key]) => key);
    const taken = t.isObjectPattern(d.id) ? d.id.properties.map((p) => (t.isObjectProperty(p) ? keyOf(p) : null)) : t.isArrayPattern(d.id) ? d.id.elements.map((e, i) => (e ? String(i) : '')) : [null];
    const stale = facts.gives.is === 'unknown' ? null : taken.find((key) => key === null || live.includes(key));
    if (stale !== undefined) return this.lost(d, 'svelte-hook-taken', `${stale ?? 'Something'} is taken out of what ${hook} gives once, so it stays what it was then; read it from the object to follow it.`);
    const pattern = this.pattern(d.id as t.LVal, namesOf(d.id), 'hook');
    return {
      read: () => {
        took();
        s.report.leftOut(d.id);
        this.pushHook(namesOf(pattern), pattern, call, d);
      },
    };
  }

  private pushHook(names: string[], pattern: t.LVal | null, call: t.CallExpression, at: t.Node): void {
    const { s } = this;
    s.report.took(call, call.callee);
    const args = hookArguments(call, s);
    s.steps.push({ kind: 'hook', names, pattern, call: standsAt(t.callExpression(copy(call.callee), args), call), at: s.report.at(at) });
  }

  /** A value worked out when the component is made, and never again. */
  private constant(name: string, d: t.VariableDeclarator, init: t.Expression, took: Took): Reading {
    const { s } = this;
    const type = typeOf(d.id);
    // `const list = items` for a state that is an object and stays the same one: another name for it
    const alias = s.code.meaning(init, SCRIPT);
    if (alias && (alias.is === 'getter' || alias.is === 'emit' || alias.is === 'object' || alias.is === 'attrs' || alias.is === 'slots')) {
      s.table.mean(name, alias);
      return { read: () => (took(), s.code.tookChain(init)) };
    }
    let value: t.Expression | null = null;
    const follows = readsState(init, s);
    const form = s.table.claim(name, follows ? 'cell' : 'derived');
    s.table.mean(name, { is: 'place', cell: { name: form, kind: follows ? 'cell' : 'derived', write: { by: 'nobody', why: 'it is a constant' }, deep: false }, path: [] });
    return {
      shape: () => {
        value = s.code.rewrite(copy(init), SCRIPT);
        s.table.shapes.set(form, isStore(init, s) ? { is: 'other' } : type ? s.shapes.ofType({ type, file: s.file }) : s.shapes.of(value));
      },
      read: () => {
        took();
        const at = s.report.at(d);
        if (follows) s.steps.push({ kind: 'cell', name: form, init: value, lazy: !isStill(value!), type, at });
        else if (isPure(value!) && (only(s.shapes.of(value!), 'string', 'number', 'boolean', 'nothing') || isFromHook(value!, s))) s.steps.push({ kind: 'derived', name: form, value: value!, memo: false, type, at });
        else s.steps.push({ kind: 'derived', name: form, value: value!, memo: true, type, deps: 'mount', at });
      },
    };
  }

  /** `const { a, b } = value`, taken apart once. */
  private takenOnce(d: t.VariableDeclarator, init: t.Expression, took: Took): Reading {
    const { s } = this;
    if (!readsState(init, s)) {
      const pattern = this.pattern(d.id as t.LVal, namesOf(d.id), 'derived');
      return {
        shape: () => shapesOf(pattern, s.shapes.of(s.code.rewrite(copy(init), SCRIPT)), s),
        read: () => {
          took();
          s.report.leftOut(d.id);
          s.steps.push({ kind: 'taken', pattern: s.code.rewrite(pattern, SCRIPT), names: namesOf(pattern), value: s.code.rewrite(copy(init), SCRIPT), at: s.report.at(d) });
        },
      };
    }
    const cells = t.isObjectPattern(d.id) && isStill(unwrap(init)) ? simpleMembers(d.id) : null;
    if (!cells) return this.lost(d, 'svelte-pattern', 'Values that change are taken apart here once, when the component is made, in a way the form has no step for; take them one by one.');
    // the values of the first moment: a cell for each name, that nobody writes
    const forms = cells.map((c) => {
      const form = s.table.claim(c.local, 'cell');
      s.table.mean(c.local, { is: 'plain', name: form });
      return { ...c, form };
    });
    return {
      read: () => {
        took();
        s.report.leftOut(d.id);
        for (const c of forms) {
          const value = s.code.rewrite(member(copy(init), c.key), SCRIPT);
          const start = c.fallback ? t.conditionalExpression(t.binaryExpression('===', value, id('undefined')), s.code.rewrite(copy(c.fallback), SCRIPT), copy(value)) : value;
          s.steps.push({ kind: 'cell', name: c.form, init: start, lazy: !isStill(start), type: null, at: s.report.at(c.at) });
        }
        s.report.leftOut(d.init);
      },
    };
  }

  protected pattern(node: t.LVal, names: string[], kind: 'derived' | 'hook'): t.LVal {
    const { s } = this;
    const forms = new Map(names.map((n): [string, string] => [n, s.table.claim(n, kind)]));
    for (const [n, form] of forms) s.table.mean(n, { is: 'plain', name: form });
    return renamed(copy(node), forms);
  }
}

function isMutable(init: t.Expression): boolean {
  return t.isObjectExpression(init) || t.isArrayExpression(init) || t.isNewExpression(init) || t.isCallExpression(init);
}

/** `const setOpen = menu.setOpen`: a member of what a hook gave stays what the hook says it is. */
function isFromHook(node: t.Expression, s: Site): boolean {
  let n: t.Node = unwrap(node);
  if (!t.isMemberExpression(n)) return false;
  while (t.isMemberExpression(n)) n = unwrap(n.object);
  return t.isIdentifier(n) && s.table.kinds.get(n.name) === 'hook';
}

function nameOfCallee(node: t.Expression): string {
  return t.isNewExpression(node) && t.isIdentifier(node.callee) ? node.callee.name : '';
}

/** `{ a, b: c = 1 }` as pairs; null for a pattern with a rest, a computed key or another pattern in it. */
export function simpleMembers(pattern: t.ObjectPattern): { key: string; local: string; fallback: t.Expression | null; at: t.ObjectProperty }[] | null {
  const out: { key: string; local: string; fallback: t.Expression | null; at: t.ObjectProperty }[] = [];
  for (const p of pattern.properties) {
    const key = t.isObjectProperty(p) ? keyOf(p) : null;
    const value = t.isObjectProperty(p) ? p.value : null;
    const local = t.isAssignmentPattern(value) ? value.left : value;
    if (!t.isObjectProperty(p) || key === null || !t.isIdentifier(local)) return null;
    out.push({ key, local: local.name, fallback: t.isAssignmentPattern(value) ? value.right : null, at: p });
  }
  return out;
}

