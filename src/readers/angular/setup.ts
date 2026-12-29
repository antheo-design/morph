import * as t from '@babel/types';
import type { Cell, Meaning } from '../../form/live/meaning.js';
import { bind, only, type Shape } from '../../form/live/shapes.js';
import { called, id, isCall, isFunc, isMember, isStill, isUndefined, keyOf, memberKey, propertyName, standsAt, type Func } from '../../form/live/tree.js';
import { typeArgument } from '../../form/live/types.js';
import { isCheap, isPure, renamed, typeOf, widened, withMissing } from '../../form/live/values.js';
import { writeCell } from '../../form/names.js';
import { copy, substitute } from '../../form/rename.js';
import { isTypeOnly, namesOf, unwrap } from '../../form/scope.js';
import { elementOf, tookFunction } from './code.js';
import { Effects } from './effects.js';
import { hookArguments, meaningOfHook } from './hook-calls.js';
import { followedIn, givesValue, isRead, readsState } from './reads.js';
import type { HookFacts } from './project.js';
import { SCRIPT, type Site } from './site.js';

/**
 * One declaration, read in three rounds over the whole: making it gives its name a meaning, `shape` works out what kind of
 * value it holds, and `read` writes the steps. A function near the top may use a signal made further down, so nothing is
 * rewritten before every name is known.
 */
export interface Reading {
  shape?: () => void;
  read: () => void;
}

export const NOTHING: Reading = { read: () => undefined };

/** A name that is declared: a member of a class or a constant of a function, and the place that says what it means. */
export interface Named {
  name: string;
  at: t.Node;
  mean(meaning: Meaning): void;
}

/** What a class sets up in its fields and its constructor, or a function with signals in its body. */
export class Setup {
  readonly effects: Effects;

  constructor(protected readonly s: Site) {
    this.effects = new Effects(s);
  }

  // Declarations.

  /** One name with its first value. `took` marks what declares it as read. */
  protected value(to: Named, init: t.Expression | null, type: t.TSType | null, took: () => void): Reading {
    const { s } = this;
    const node = init ? unwrap(init) : null;
    const tookInit = (...more: t.Node[]): void => (took(), s.report.took(init, node, ...more));
    if (t.isCallExpression(node)) {
      const api = s.names.api(node.callee);
      const tookCall = (): void => {
        tookInit(node.callee);
        if (isMember(node.callee)) s.report.took(node.callee.object, node.callee.property);
      };
      if (api) {
        const made = this.made(api, node, to, type, tookCall);
        if (made) return made;
      }
      if (this.isEffect(node)) return { read: () => (took(), s.report.took(init), void this.effects.read(node)) };
      if (this.hook(node)) return this.result(to, node, () => tookInit());
      const [box] = s.own.given(node, 'elementBox') ?? [];
      const element = box && isFunc(unwrap(box)) ? elementOf(s.code.meaning(called(unwrap(box) as Func), SCRIPT)) : null;
      if (box && element) {
        // a ref of React, given to a function as it is
        to.mean({ is: 'plain', name: element });
        return {
          read: () => {
            tookInit();
            s.own.tookCall(node);
            tookFunction(unwrap(box) as Func, box, s.report);
            s.code.tookChain(called(unwrap(box) as Func));
          },
        };
      }
    }
    const [first] = (node && s.own.given(node, 'lazyBox')) ?? [];
    const made = first && isFunc(unwrap(first)) ? called(unwrap(first) as Func) : null;
    if (node && first && made && t.isExpression(made)) {
      const form = s.table.claim(to.name, 'box');
      to.mean({ is: 'plain', name: form });
      return {
        read: () => {
          tookInit();
          s.own.tookCall(node);
          tookFunction(unwrap(first) as Func, first, s.report);
          s.steps.push({ kind: 'box', name: form, init: s.code.rewrite(copy(made), SCRIPT), type, at: s.at(to.at) });
        },
      };
    }
    const replaced = s.uses.isReplaced(to.name);
    if (isFunc(node) && !replaced) return this.func(to, node, () => tookInit());
    if (this.isCounter(node)) {
      const form = s.table.claim(to.name, 'id', { is: 'string' });
      to.mean({ is: 'plain', name: form });
      return {
        read: () => {
          took();
          s.report.leftOut(init);
          s.steps.push({ kind: 'id', name: form, at: s.at(to.at) });
        },
      };
    }
    if (replaced || s.uses.isChanged(to.name) || node === null) return this.box(to, init, type, took);
    return this.constant(to, init!, type, took);
  }

  /** What a function of Angular gives, kept under a name. Null for one that is no declaration (an effect). */
  protected made(api: string, call: t.CallExpression, to: Named, type: t.TSType | null, tookCall: () => void): Reading | null {
    const [first] = call.arguments;
    const arg = t.isExpression(first) ? first : null;
    switch (api) {
      case 'signal':
        if (!this.plainOptions(call, 1)) return this.lost(to, 'angular-signal-options', 'This signal is told in a way of its own when a value is new; the form compares by identity, as React does.');
        return this.cell(to, arg, typeArgument(call) ?? innerType(type), tookCall);
      case 'computed':
        if (arg && this.plainOptions(call, 1)) return this.derived(to, call, arg, type, tookCall);
        break;
      case 'linkedSignal':
        if (arg && this.plainOptions(call, 1)) return this.linked(to, call, arg, type, tookCall);
        break;
      case 'effect':
      case 'afterRenderEffect':
      case 'afterNextRender':
      case 'afterEveryRender':
        return null;
      case 'inject':
        return this.injected(to, call, tookCall);
    }
    return this.lost(to, 'angular-declaration', `${api} of Angular is used here in a way this reader has no reading for.`);
  }

  /** `{ debugName: 'x' }` says nothing of what the component does; `equal` does. */
  protected plainOptions(call: t.CallExpression, at: number): boolean {
    const options = call.arguments[at];
    if (!options) return true;
    const plain = t.isObjectExpression(options) && options.properties.every((p) => t.isObjectProperty(p) && keyOf(p) === 'debugName');
    if (plain) this.s.report.leftOut(options);
    return plain;
  }

  protected lost(to: Named, code: string, message: string): Reading {
    to.mean({ is: 'lost' });
    return { read: () => this.s.report.loseAll(code, message, to.at) };
  }

  protected ref(to: Named, cell: Omit<Cell, 'deep'>): void {
    to.mean({ is: 'ref', cell: { ...cell, deep: false } });
  }

  protected func(to: Named, node: Func, took: () => void): Reading {
    const { s } = this;
    let shape: Shape | null = null;
    const claimed = s.table.claim(to.name, 'function', { is: 'function', gives: (args) => (shape?.is === 'function' ? shape.gives(args) : { is: 'unknown' }) });
    to.mean({ is: 'plain', name: claimed });
    return {
      read: () => {
        took();
        const fn = s.code.rewrite(copy(node), SCRIPT);
        shape = s.shapes.of(fn);
        s.steps.push({ kind: 'function', name: claimed, node: fn, at: s.at(to.at) });
      },
    };
  }

  protected cell(to: Named, arg: t.Expression | null, type: t.TSType | null, took: () => void, also: (form: string) => void = () => undefined): Reading {
    const { s } = this;
    const form = s.table.claim(to.name, 'cell');
    this.ref(to, { name: form, kind: 'cell', write: { by: 'cell' } });
    let init: t.Expression | null = null;
    return {
      shape: () => {
        init = arg ? s.code.rewrite(copy(arg), SCRIPT) : null;
        const start: Shape = init ? s.shapes.of(init) : { is: 'nothing' };
        s.table.shapes.set(form, type ? withMissing(s.shapes.ofType({ type, file: s.file }), arg === null) : widened(start));
      },
      read: () => {
        took();
        s.steps.push({ kind: 'cell', name: form, init, lazy: init !== null && !isCheap(init), type, at: s.at(to.at) });
        also(form);
      },
    };
  }

  /** `linkedSignal(fn)`: state that starts with what the function gives, and starts anew when something it follows changes. */
  private linked(to: Named, call: t.CallExpression, arg: t.Expression, type: t.TSType | null, tookCall: () => void): Reading {
    const { s } = this;
    const fn = unwrap(arg);
    if (!isFunc(fn) || fn.async || fn.params.length) return this.lost(to, 'angular-linked-signal', 'This linkedSignal is given its source and its value apart, or the value it had before, for which the form has no step.');
    const source = called(fn);
    const inner = unwrap(source);
    const told = t.isCallExpression(inner) && s.names.api(inner.callee) === 'untracked' ? inner : null;
    const held = typeArgument(call) ?? innerType(type);
    const took = (): void => {
      tookCall();
      tookFunction(fn, arg, s.report);
    };
    if (told) return this.cell(to, source, held, took);
    let followed: t.Expression[] | null = null;
    const made = this.cell(to, source, held, took, (form) => {
      if (!followed?.length) return;
      const at = s.at(to.at);
      const body = t.blockStatement([t.expressionStatement(writeCell(form, s.code.rewrite(copy(source), SCRIPT)))]);
      s.steps.push({ kind: 'effect', when: 'before-update', deps: followed.map((d) => s.code.rewrite(copy(d), SCRIPT)), body, at });
    });
    return {
      shape: () => {
        const reads = followedIn(source, s);
        if (reads.opaque || reads.element || !reads.always || reads.untracked) s.report.lose('angular-linked-signal', 'What makes this value start anew cannot be told from the code; read every signal it follows each time.', to.at);
        followed = reads.signals;
        made.shape!();
      },
      read: made.read,
    };
  }

  private derived(to: Named, call: t.CallExpression, arg: t.Expression, type: t.TSType | null, tookCall: () => void): Reading {
    const { s } = this;
    const fn = unwrap(arg);
    if (isFunc(fn) && (fn.async || fn.generator)) return this.lost(to, 'angular-async-computed', 'This value is a promise that is worked out again and again, which the form has no step for.');
    const held = typeArgument(call) ?? innerType(type);
    const form = s.table.claim(to.name, 'derived');
    let took = (): void => undefined;
    const source = (): t.Expression => {
      if (!isFunc(fn)) return standsAt(t.callExpression(copy(arg), []), arg);
      const made = this.withoutHeads(fn, (c) => givesValue(c, s));
      took = made?.took ?? (() => tookFunction(fn, arg, s.report));
      return made?.value ?? copy(called(fn));
    };
    this.ref(to, { name: form, kind: 'derived', write: { by: 'nobody', why: 'it is worked out from other values' } });
    let value: t.Expression | null = null;
    const work = (): t.Expression => (value ??= s.code.rewrite(source(), SCRIPT));
    return {
      shape: () => void s.table.shapes.set(form, held ? s.shapes.ofType({ type: held, file: s.file }) : s.shapes.of(work())),
      read: () => {
        tookCall();
        s.steps.push({ kind: 'derived', name: form, value: work(), memo: true, type: held, at: s.at(to.at) });
        s.report.took(arg);
        took();
      },
    };
  }

  /**
   * What a function gives whose first steps only read signals into constants: `() => { const open = this.open(); return open ? 1 : 0; }`
   * is `open ? 1 : 0`. Nothing is written while it runs, so a signal read in the middle has the same value. A constant that a
   * function inside keeps for later stays one.
   */
  protected withoutHeads(fn: Func, reads: Parameters<typeof isRead>[1]): { value: t.Expression; took: () => void } | null {
    const { report } = this.s;
    const statements = t.isBlockStatement(fn.body) ? fn.body.body : [];
    const last = statements.at(-1);
    const result = t.isBlockStatement(fn.body) ? (t.isReturnStatement(last) && last.argument ? last.argument : null) : fn.body;
    if (!result || fn.params.length) return null;
    const constants = statements.slice(0, -1).flatMap((x) => (t.isVariableDeclaration(x, { kind: 'const' }) ? x.declarations : [null]));
    if (!constants.every((d): d is t.VariableDeclarator => d !== null && t.isIdentifier(d.id) && !!d.init && isCall(unwrap(d.init)) && isRead(d.init, reads))) return null;
    const names = new Set(constants.map((d) => (d.id as t.Identifier).name));
    let later = false;
    t.traverseFast(result, (n) => {
      if (t.isFunction(n)) t.traverseFast(n, (x) => void (t.isIdentifier(x) && names.has(x.name) && (later = true)));
    });
    if (later) return null;
    let value = copy(result);
    for (const d of [...constants].reverse()) value = substitute(value, (d.id as t.Identifier).name, d.init!);
    return {
      value,
      took: () => {
        report.took(fn, fn.body, ...statements, ...constants, ...constants.map((d) => d.id), result);
        // where a name stood, its value is; a constant nobody reads says nothing
        t.traverseFast(result, (n) => void (t.isIdentifier(n) && names.has(n.name) && report.took(n)));
        constants.forEach((d) => report.leftOut(d.init));
      },
    };
  }

  /** What `inject` gives; only a class and a function called while it is made can ask. */
  protected injected(to: Named, call: t.CallExpression, tookCall: () => void): Reading {
    const { s } = this;
    const [token] = call.arguments;
    const api = t.isExpression(token) ? s.names.api(token) : null;
    if (api === 'ChangeDetectorRef') {
      const meaning: Meaning = { is: 'api', name: 'ChangeDetectorRef' };
      s.code.views.add(meaning);
      to.mean(meaning);
      return { read: () => (tookCall(), s.report.took(token)) };
    }
    if (api === 'DestroyRef') {
      const meaning: Meaning = { is: 'api', name: 'DestroyRef' };
      s.code.lives.add(meaning);
      to.mean(meaning);
      return { read: () => (tookCall(), s.report.took(token)) };
    }
    const context = t.isIdentifier(token) && call.arguments.length === 1 ? s.project.token(s.file, token.name) : null;
    if (context) {
      const form = s.table.claim(to.name, 'context');
      if (context.type) s.table.shapes.set(form, s.shapes.ofType({ type: context.type, file: context.file }));
      to.mean({ is: 'ref', cell: { name: form, kind: 'context', write: { by: 'nobody', why: 'a component around this one provides it' }, deep: false } });
      return {
        read: () => {
          tookCall();
          s.report.took(token);
          s.steps.push({ kind: 'context', name: form, context: (token as t.Identifier).name, at: s.at(to.at) });
        },
      };
    }
    return this.lost(to, 'angular-inject', `${api ?? (t.isIdentifier(token) ? token.name : 'What is asked for here')} is injected, and what stands behind it is nothing the form has a word for.`);
  }

  /** A name that gets other values without a signal: it is written without showing anything new. */
  private box(to: Named, init: t.Expression | null, type: t.TSType | null, took: () => void): Reading {
    const { s } = this;
    const shown = s.uses.of(to.name).find((u) => u.template && !u.handler);
    if (shown) return this.lost(to, 'angular-field-shown', `The template shows ${to.name}, a plain field that changes; Angular shows its new value only when something else makes it look again. Make it a signal.`);
    const form = s.table.claim(to.name, 'box');
    to.mean({ is: 'place', cell: { name: form, kind: 'box', write: { by: 'cell' }, deep: true }, path: [] });
    return {
      read: () => {
        took();
        s.steps.push({ kind: 'box', name: form, init: init ? s.code.rewrite(copy(init), SCRIPT) : null, type, at: s.at(to.at) });
      },
    };
  }

  /** `ng-${nextId++}`, with a counter of the file that nothing else touches: a text no other component of the page has. */
  private isCounter(node: t.Expression | null): boolean {
    const { s } = this;
    const pieces = t.isTemplateLiteral(node) ? node.expressions : t.isBinaryExpression(node, { operator: '+' }) ? [node.left, node.right] : [];
    const [count, ...more] = pieces.filter((p) => t.isUpdateExpression(p));
    return !!count && !more.length && pieces.every((p) => p === count || t.isStringLiteral(p)) && t.isIdentifier(count.argument) && s.counters.has(count.argument.name);
  }

  /** A value worked out when the class is made, and never again. */
  private constant(to: Named, init: t.Expression, type: t.TSType | null, took: () => void): Reading {
    const { s } = this;
    const node = unwrap(init);
    if (t.isIdentifier(node) && !s.table.has(node.name) && !isUndefined(node)) {
      // `cn = cn`, `Math = Math`: a name from outside the class, so that the template finds it
      to.mean({ is: 'plain', name: node.name });
      return { read: () => (took(), s.report.took(init, node)) };
    }
    const alias = s.code.meaning(init, SCRIPT);
    if (alias && (alias.is === 'ref' || alias.is === 'getter' || (alias.is === 'object' && alias.whole) || alias.is === 'api' || alias.is === 'plain')) {
      to.mean(alias);
      return { read: () => (took(), s.code.tookChain(init)) };
    }
    const follows = readsState(init, s);
    if (follows) this.early(init, to);
    let value: t.Expression | null = null;
    const form = s.table.claim(to.name, follows ? 'cell' : 'derived');
    to.mean({ is: 'place', cell: { name: form, kind: follows ? 'cell' : 'derived', write: { by: 'nobody', why: 'it is a constant' }, deep: false }, path: [] });
    return {
      shape: () => {
        value = s.code.rewrite(copy(init), SCRIPT);
        s.table.shapes.set(form, type ? s.shapes.ofType({ type, file: s.file }) : s.shapes.of(value));
      },
      read: () => {
        took();
        const at = s.at(to.at);
        if (follows) s.steps.push({ kind: 'cell', name: form, init: value, lazy: !isStill(value!), type, at });
        else if (isPure(value!) && (only(s.shapes.of(value!), 'string', 'number', 'boolean', 'nothing') || isFromHook(value!, s))) s.steps.push({ kind: 'derived', name: form, value: value!, memo: false, type, at });
        else s.steps.push({ kind: 'derived', name: form, value: value!, memo: true, type, deps: 'mount', at });
      },
    };
  }

  /** An input has its value only after the class is made: read while that happens, it gives its default or fails. */
  protected early(node: t.Node, to: Pick<Named, 'at'>): void {
    const { s } = this;
    const reads = followedIn(t.blockStatement([t.expressionStatement(node as t.Expression)]), s);
    for (const x of reads.signals) {
      const m = s.code.meaning(x, SCRIPT);
      if (m?.is === 'place' && m.cell.kind === 'prop') return s.report.lose('angular-input-early', `${m.cell.name} is read here while the class is made, before the parent's value is there; read it in a computed or a linkedSignal.`, to.at);
    }
  }

  // Functions of the project that set something up.

  protected isEffect(call: t.CallExpression): boolean {
    return /^(?:effect|afterRenderEffect|afterNextRender|afterEveryRender)$/.test(this.s.names.api(call.callee) ?? '') || (isMember(call.callee) && memberKey(call.callee) === 'onDestroy');
  }

  protected hook(call: t.CallExpression): boolean {
    const { s } = this;
    return t.isIdentifier(call.callee) && !s.table.has(call.callee.name) && s.project.hook(s.file, call.callee.name) !== null;
  }

  private result(to: Named, call: t.CallExpression, took: () => void): Reading {
    const { s } = this;
    const { name: hook } = call.callee as t.Identifier;
    const facts = s.project.hook(s.file, hook)!;
    if (s.uses.isReplaced(to.name)) return this.lost(to, 'angular-hook-replaced', `What ${hook} gives is replaced by something else later.`);
    const taken = this.takenOf(to, facts);
    if (taken) return { read: () => (took(), this.pushHook(namesOf(taken), taken, call, to.at)) };
    const form = s.table.claim(to.name, 'hook', s.project.shapeOfHook(s.file, hook) ?? undefined);
    to.mean(meaningOfHook(form, facts));
    return { read: () => (took(), this.pushHook([form], id(form, to.at), call, to.at)) };
  }

  /** `this.state[0]`, `this.menu.open`: a result that is only ever read member by member is a name for each of them in the form. */
  private takenOf(to: Named, { gives, name }: HookFacts): t.LVal | null {
    const { s } = this;
    if (gives.is !== 'members') return null;
    const keys = s.uses.of(to.name).map((u) => (isMember(u.above[0]) && u.above[0].object === u.node ? memberKey(u.above[0]) : null));
    if (!keys.length || !keys.every((k): k is string => k !== null && gives.members.has(k))) return null;
    const members = new Map<string, Meaning>();
    const forms = new Map<string, string>();
    for (const key of [...gives.members.keys()].filter((k) => keys.includes(k))) {
      const form = s.table.claim(gives.list ? `${to.name}${Number(key) || ''}` : key, 'hook');
      forms.set(key, form);
      const cell: Cell = { name: form, kind: 'hook', write: { by: 'nobody', why: 'it belongs to the function that gives it' }, deep: false };
      members.set(key, gives.members.get(key)!.signal ? { is: 'ref', cell } : gives.members.get(key)!.live ? { is: 'place', cell, path: [] } : { is: 'plain', name: form });
    }
    to.mean({ is: 'object', what: to.name, members });
    const pattern = gives.list
      ? t.arrayPattern(Array.from({ length: Math.max(...[...forms.keys()].map(Number)) + 1 }, (_, i) => (forms.has(String(i)) ? id(forms.get(String(i))!) : null)))
      : t.objectPattern([...forms].map(([key, form]) => t.objectProperty(propertyName(key), id(form), false, key === form)));
    const shape = s.project.shapeOfHook(s.file, name);
    if (shape) bind(pattern, shape, s.table.shapes, s.shapes);
    return pattern;
  }

  protected pushHook(names: string[], pattern: t.LVal | null, call: t.CallExpression, at: t.Node): void {
    const { s } = this;
    s.report.took(call, call.callee);
    s.steps.push({ kind: 'hook', names, pattern, call: standsAt(t.callExpression(copy(call.callee), hookArguments(call, s)), call), at: s.at(at) });
  }

  // Statements: the body of a constructor or of a function.

  read(statements: readonly t.Statement[]): void {
    const functions = statements.filter((x) => t.isFunctionDeclaration(x));
    const readings = [...functions, ...statements.filter((x) => !t.isFunctionDeclaration(x))].map((x) => this.statement(x));
    for (const r of readings) r.shape?.();
    for (const r of readings) r.read();
  }

  protected statement(x: t.Statement): Reading {
    const { s } = this;
    const { report } = s;
    if (isTypeOnly(x)) return NOTHING;
    if (t.isEmptyStatement(x)) return { read: () => report.took(x) };
    if (t.isFunctionDeclaration(x) && x.id) {
      const node = standsAt(t.functionExpression(null, x.params as t.FunctionExpression['params'], x.body, x.generator, x.async), x);
      node.returnType = x.returnType ?? null;
      node.typeParameters = x.typeParameters ?? null;
      return this.func(this.local(x.id.name, x), node, () => report.took(x, x.id));
    }
    if (t.isVariableDeclaration(x)) {
      const parts = x.declarations.map((d) => this.variable(d));
      return {
        shape: () => parts.forEach((p) => p.shape?.()),
        read: () => {
          report.took(x);
          parts.forEach((p) => p.read());
        },
      };
    }
    return { read: () => (t.isExpressionStatement(x) ? this.expression(x) : this.run(x)) };
  }

  private local(name: string, at: t.Node): Named {
    return { name, at, mean: (m) => this.s.table.mean(name, m) };
  }

  private variable(d: t.VariableDeclarator): Reading {
    const { s } = this;
    const took = (): void => s.report.took(d, d.id);
    if (t.isIdentifier(d.id)) return this.value(this.local(d.id.name, d), d.init ?? null, typeOf(d.id), took);
    const init = d.init ? unwrap(d.init) : null;
    const names = namesOf(d.id);
    const refuse = (message: string): Reading => {
      for (const n of names) s.table.mean(n, { is: 'lost' });
      return { read: () => s.report.loseAll('angular-pattern', message, d) };
    };
    if (!init || names.some((n) => s.uses.isReplaced(n))) return refuse('Names taken out of a value by a pattern are changed later; declare each of them on its own.');
    if (!t.isCallExpression(init) || !this.hook(init)) return refuse('Values are taken apart here once, when the component is made; take them one by one.');
    const facts = s.project.hook(s.file, (init.callee as t.Identifier).name)!;
    const gives = facts.gives.is === 'members' ? facts.gives.members : null;
    const taken = t.isObjectPattern(d.id) ? d.id.properties.map((p) => (t.isObjectProperty(p) && t.isIdentifier(p.value) ? [keyOf(p), p.value.name] : null)) : t.isArrayPattern(d.id) ? d.id.elements.flatMap((e, i) => (e ? [t.isIdentifier(e) ? [String(i), e.name] : null] : [])) : [null];
    if (!gives || taken.some((x) => !x || x[0] === null || gives.get(x[0]!)?.live !== false)) return refuse(`What ${facts.name} gives is taken apart here once, so what is read anew each time stays what it was; read it from the object to follow it.`);
    const forms = new Map(taken.map((x): [string, string] => [x![1]!, s.table.claim(x![1]!, 'hook')]));
    for (const x of taken) {
      const [key, name] = x as [string, string];
      const cell: Cell = { name: forms.get(name)!, kind: 'hook', write: { by: 'nobody', why: 'it belongs to the function that gives it' }, deep: false };
      s.table.mean(name, gives.get(key)!.signal ? { is: 'ref', cell } : { is: 'plain', name: cell.name });
    }
    return {
      read: () => {
        took();
        s.report.took(d.init, init);
        s.report.leftOut(d.id);
        const pattern = renamed(copy(d.id) as t.LVal, forms);
        this.pushHook(namesOf(pattern), pattern, init, d);
      },
    };
  }

  private expression(x: t.ExpressionStatement): void {
    const { s } = this;
    const node = unwrap(x.expression);
    if (t.isCallExpression(node)) {
      if (this.effects.read(node)) return s.report.took(x, x.expression);
      if (this.hook(node)) {
        s.report.took(x, x.expression);
        return this.pushHook([], null, node, x);
      }
    }
    this.run(x);
  }

  protected run(x: t.Statement): void {
    const { s } = this;
    const reads = followedIn(x, s);
    if (reads.signals.some((r) => isProp(s.code.meaning(r, SCRIPT)))) s.report.lose('angular-input-early', 'An input is read here while the class is made, before the value of the parent is there; read it in ngOnInit or an effect.', x);
    s.steps.push({ kind: 'run', statements: [s.code.rewrite(copy(x), { ...SCRIPT, unused: true })], at: s.at(x) });
  }
}

const isProp = (m: Meaning | null): boolean => m?.is === 'place' && m.cell.kind === 'prop';

/** `WritableSignal<T>`, `Signal<T>`: T. */
export function innerType(type: t.TSType | null): t.TSType | null {
  return t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && /Signal$/.test(type.typeName.name) && t.isTSTypeParameterInstantiation(type.typeParameters) ? (type.typeParameters.params[0] ?? null) : null;
}

/** `this.menu.setOpen`: a member of what a hook gave stays what the hook says it is. */
function isFromHook(node: t.Expression, s: Site): boolean {
  let n: t.Node = unwrap(node);
  if (!t.isMemberExpression(n)) return false;
  while (t.isMemberExpression(n)) n = unwrap(n.object);
  return t.isIdentifier(n) && s.table.kinds.get(n.name) === 'hook';
}

