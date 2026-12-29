import * as t from '@babel/types';
import type { At, FormAttr, FormComponent, FormEvent, FormNode, FormSource } from '../form/types.js';
import { besideMarkup } from '../form/live/types.js';
import { askedOfBooleans, type Reading, shownText } from './attrs.js';
import { Facts } from './facts.js';
import { type Kit, Unfollowed } from './kit.js';
import type { Declared } from './kinds.js';
import type { Runner } from './run.js';
import { quote } from './say.js';
import { Env, type Given, newVar, Scope, type UnitScope } from './scope.js';
import { readsUntold } from './follow.js';
import { bare } from './forms.js';
import { CALLBACK_METHODS, MOVING_GLOBALS, NEW_EACH_TIME, READING_FUNCTIONS, READING_METHODS } from './standard.js';
import { State } from './state.js';
import { everyPart, isThrows, type Term } from './term.js';

export type NodeOf<K extends FormNode['kind']> = Extract<FormNode, { kind: K }>;

/** Markup a component was given, with the names it can see. */
interface Handed {
  nodes: FormNode[];
  args: string[];
  where: Where;
}

/** The place some markup stands at: the names it can see, and what holds there. */
export interface Where {
  scope: Scope;
  /** what was given to the component whose markup is read in place; null in a component that is looked at by itself */
  handed: ReadonlyMap<string, Handed> | null;
  env: Env;
  st: State;
  /** how many lists it is inside of */
  depth: number;
}

/** One thing a list of markup shows, once groups, known conditions and neighbouring texts are out of the way. */
export type Item =
  | { kind: 'text'; text: Term; at: At; node: FormNode }
  /** a condition the facts do not settle */
  | { kind: 'when'; node: NodeOf<'when'>; test: Term; where: Where }
  /** working out what to show throws here */
  | { kind: 'fails'; at: At; node: FormNode }
  /** something the checker cannot work out */
  | { kind: 'unclear'; at: At; node: FormNode; reason: string }
  | { kind: 'node'; node: Exclude<FormNode, { kind: 'text' | 'value' | 'when' | 'group' }>; key: Term | null; where: Where };

export interface Definitions {
  /** the component a name stands for in a file, when its form is at hand */
  find(name: string, file: UnitScope): { component: FormComponent; file: UnitScope } | null;
}

/** Objects of the page whose members change without the component knowing. */
const MOVING_OBJECTS = new Set(['document', 'window', 'location', 'history', 'localStorage', 'sessionStorage', 'performance', 'screen']);

/** Whether a part of a value is another one by the time it is read again, with nothing said to the component. */
function moves(p: Term): boolean {
  if (p.t === 'sym') return p.role === 'box' || p.role === 'element' || (p.role === 'global' && (MOVING_GLOBALS.has(p.name) || NEW_EACH_TIME.has(p.name)));
  const page = (x: Term | null): boolean => x?.t === 'sym' && x.role === 'global' && MOVING_OBJECTS.has(x.name);
  if (p.t === 'get') return page(p.object) || NEW_EACH_TIME.has(browserPath(p.object, p.key)) || browserPath(p.object, p.key) === 'navigator.onLine';
  if (p.t !== 'call') return false;
  const name = p.self ? browserPath(p.self, p.fn) : p.fn.t === 'sym' && p.fn.role === 'global' ? p.fn.name : '';
  if (NEW_EACH_TIME.has(name)) return name !== 'new Date' || !p.args.length;
  if (READING_FUNCTIONS.has(name) || page(p.self)) return true;
  if (p.fn.t !== 'const') return false;
  // a function called for each item at once
  const called = CALLBACK_METHODS.has(String(p.fn.value)) ? p.args : [];
  return (p.self !== null && READING_METHODS.has(String(p.fn.value))) || called.some((a) => a.t === 'closure' && readsUntold(a.closure.node, a.closure.env.scope));
}

/** `Date.now` for a member of an object of the browser. */
const browserPath = (object: Term, key: Term): string => (object.t === 'sym' && object.role === 'global' && key.t === 'const' ? `${object.name}.${String(key.value)}` : '');

/** Reads the markup of a form: works out its values, and puts lists of nodes in the one order both sides can be met in. */
export class Items {
  constructor(
    private readonly kit: Kit,
    private readonly runner: Runner,
    private readonly declared: Declared,
    readonly definitions: Definitions,
    /** says what is taken for granted */
    private readonly assume: (sentence: string) => void,
  ) {}

  /** The place of a component's own view. */
  start(scope: Scope, facts = Facts.none): Where {
    const st = new State();
    st.facts = facts;
    st.render = true;
    return { scope, handed: null, env: scope.root, st, depth: 0 };
  }

  given(where: Where, facts: Facts): Where {
    return facts === where.st.facts ? where : { ...where, st: where.st.given(facts) };
  }

  reading(where: Where): Reading {
    return { kit: this.kit, source: where.scope.file.unit.source as FormSource, facts: where.st.facts, declared: this.declared, assume: this.assume };
  }

  /** The value of an expression in the view, which must depend on nothing that changes without the view being told. */
  value(code: t.Expression | true, where: Where): Term {
    if (code === true) return this.kit.true;
    const x = this.runner.values.value(code, where.env, where.st);
    this.steady(x);
    return x;
  }

  /** Fails on a value the frameworks would show at different moments: what a ref holds, the clock, the size of the window. */
  steady(x: Term): void {
    everyPart(x, (p) => {
      if (moves(p)) throw new Unfollowed(`${quote(p)} is read while rendering, and it changes without the view being told`);
    });
  }

  /** A place inside a list, with its item and index. */
  inRow(where: Where, node: NodeOf<'each'>, item: Term, index: Term): Where {
    const inner = this.deeper(where, where.depth + 1);
    if (node.item) this.name(node.item, item, inner);
    if (node.index) this.name(t.identifier(node.index), index, inner);
    this.locals(node.locals, inner);
    return inner;
  }

  /** The same place, with room for names of its own. */
  inside(where: Where): Where {
    return this.deeper(where);
  }

  private deeper(where: Where, depth = where.depth): Where {
    return { ...where, env: new Env(where.scope, where.env), st: where.st.fork(), depth };
  }

  /** Gives the names of a pattern their values, at a place made for them. */
  name(pattern: t.Node, value: Term, where: Where): void {
    this.runner.values.eachTaken(pattern, value, where.env, where.st, null, (name, v) => {
      const local = newVar(name);
      where.env.vars.set(name, local);
      where.st.vars.set(local.id, v);
    });
  }

  private locals(list: readonly t.VariableDeclaration[], where: Where): void {
    for (const l of list) for (const d of l.declarations) this.name(d.id, d.init ? this.value(d.init, where) : this.kit.undefined, where);
  }

  // ---- lists of nodes ----

  /** What a list of nodes shows at a place, in order. */
  list(nodes: readonly FormNode[], where: Where): Item[] {
    return this.joined(
      nodes.flatMap((n): Item[] => {
        try {
          return this.one(n, where);
        } catch (e) {
          if (!(e instanceof Unfollowed)) throw e;
          return [{ kind: 'unclear', at: n.at, node: n, reason: e.message }];
        }
      }),
    );
  }

  /** Text next to text is one text, and an empty one is nothing. */
  joined(items: readonly Item[]): Item[] {
    const out: Item[] = [];
    for (const i of items) {
      const last = out.at(-1);
      if (i.kind === 'text' && last?.kind === 'text') {
        this.kit.by('neighbouring-texts-join');
        out[out.length - 1] = { ...last, text: this.kit.glue([last.text, i.text]) };
      } else out.push(i);
    }
    return out.filter((i) => !(i.kind === 'text' && i.text.t === 'const' && i.text.value === ''));
  }

  private one(node: FormNode, where: Where): Item[] {
    const { kit } = this;
    switch (node.kind) {
      case 'text':
        return [{ kind: 'text', text: kit.const(node.value), at: node.at, node }];
      case 'value':
        return [{ kind: 'text', text: askedOfBooleans(shownText(this.value(node.expr, where), this.reading(where)), this.reading(where)), at: node.at, node }];
      case 'group': {
        if (!node.locals?.length) return this.list(node.children, where);
        const inner = this.deeper(where);
        this.locals(node.locals, inner);
        return this.list(node.children, inner);
      }
      case 'when': {
        const handedOn = this.handedOn(node, where);
        if (handedOn) return this.list(handedOn, where);
        const found = this.branch(node, where);
        if (found.fails) return [{ kind: 'fails', at: node.at, node }];
        if (!found.asks) return found.children ? this.list(found.children, where) : [];
        const written = this.textOf(node, where);
        const text = written && askedOfBooleans(written, this.reading(where));
        return text ? [{ kind: 'text', text, at: node.at, node }] : [{ kind: 'when', node, test: found.asks, where }];
      }
      case 'keyed': {
        const key = this.value(node.key, where);
        const inner = this.list(node.children, where);
        const [only] = inner;
        // the key of the one element inside, when it has none of its own
        if (inner.length === 1 && only!.kind === 'node' && !only!.key) return [{ ...only!, key }];
        // round anything else, one that never changes says nothing about what shows; what it keeps apart is looked at in kept.ts
        if (key.t === 'const') return kit.by('constant-key'), inner;
        return [{ kind: 'node', node, key, where }];
      }
      case 'slot': {
        const handed = where.handed?.get(node.name);
        if (!where.handed) {
          const instead = this.notGiven(node, where);
          if (instead) return this.list(instead, where);
          // something is given or nothing (see takeForGranted): the slot with what stands in for it is a choice between the two
          if (node.fallback.length && !where.env.find(node.name) && kit.orNothing.has(node.name)) {
            kit.by('markup-that-is-nothing');
            return this.one({ kind: 'when', branches: [{ test: t.identifier(node.name), children: [{ ...node, fallback: [] }] }, { test: null, children: node.fallback }], at: node.at }, where);
          }
          return [{ kind: 'node', node, key: null, where }];
        }
        if (!handed) return this.list(node.fallback, where);
        const inner = this.deeper(handed.where);
        handed.args.forEach((a, i) => this.name(t.identifier(a), node.args[i] ? this.value(node.args[i], where) : kit.undefined, inner));
        return this.list(handed.nodes, inner);
      }
      default:
        return [{ kind: 'node', node, key: null, where }];
    }
  }

  /**
   * `<template v-if="$slots.default" #default><slot /></template>`: a component's own markup handed on while there is
   * some, which is that markup.
   */
  private handedOn(node: NodeOf<'when'>, where: Where): FormNode[] | null {
    const [branch, more] = node.branches;
    const [slot, another] = branch?.children ?? [];
    if (!where.scope.file.live || !branch?.test || more || slot?.kind !== 'slot' || another || slot.fallback.length || slot.args.length) return null;
    const test = bare(branch.test);
    if (!t.isIdentifier(test) || where.env.find(test.name)) return null;
    const named = where.scope.lookup(test.name);
    if (named.kind !== 'prop' || !named.prop?.markup || named.prop.type || named.prop.name !== slot.name) return null;
    this.kit.by('markup-that-is-nothing');
    return branch.children;
  }

  /** What stands in for markup a parent gives, where it is known that there is none; null where there may be some. */
  private notGiven(node: NodeOf<'slot'>, where: Where): FormNode[] | null {
    if (where.scope.lookup(node.name).kind !== 'prop' || where.env.find(node.name)) return null;
    const { kit } = this;
    const { facts } = where.st;
    const given = kit.under(this.value(t.identifier(node.name), where), facts);
    // a template writes the words `true` and `false`, and nothing for null and undefined
    const nothing = facts.nil(given) === true || (!where.scope.file.live && !node.fallback.length && kit.truth(kit.isA('boolean', given), facts) === true);
    if (!nothing) return null;
    kit.by('markup-that-is-nothing');
    return node.fallback;
  }

  /**
   * Whether a side that takes a text or markup under one name (`Snippet | string`) shows it the way that fits: the
   * sentence to say when it has not asked which of the two it is.
   */
  unasked(node: NodeOf<'slot'>, where: Where): string | null {
    const named = where.scope.lookup(node.name);
    if (!where.scope.file.live || named.kind !== 'prop' || !named.prop?.markup || !named.prop.type || where.env.find(node.name)) return null;
    const beside = besideMarkup(named.prop.type);
    if (!beside.any) return null;
    const { kit } = this;
    const given = this.value(t.identifier(node.name), where);
    const is = (kind: string): boolean | null => kit.truth(kit.isA(kind, given), where.st.facts);
    if (node.called) return is('function') === true ? null : `calls \`${node.name}\` where it may be a text`;
    if (is('function') !== false) return `shows \`${node.name}\` as a text where it may be markup`;
    return beside.boolean && is('boolean') !== false ? `writes \`${node.name}\` as a word where it may be true or false` : null;
  }

  /** The branch of a condition that shows, or the first question the facts leave open. */
  private branch(node: NodeOf<'when'>, where: Where): { asks?: Term; fails?: true; children?: FormNode[] } {
    const { facts } = where.st;
    for (const b of node.branches) {
      if (!b.test) return { children: b.children };
      const test = this.kit.under(this.value(b.test, where), facts);
      if (isThrows(test)) return { fails: true };
      const asks = this.kit.question(test, facts);
      const truth = this.kit.truth(asks, facts);
      if (truth === null) return { asks };
      if (truth) return { children: b.children };
    }
    return {};
  }

  /** A condition that only chooses between texts, as one text. */
  private textOf(node: NodeOf<'when'>, where: Where): Term | null {
    if (!node.branches.every((b) => onlyText(b.children))) return null;
    const { kit } = this;
    const from = (i: number, at: Where): Term => {
      const b = node.branches[i];
      if (!b) return kit.const('');
      const shown = (w: Where): Term =>
        kit.glue(
          this.list(b.children, w).map((x) => {
            if (x.kind === 'text') return x.text;
            if (x.kind === 'fails') return kit.throws;
            throw new Unfollowed(x.kind === 'unclear' ? x.reason : 'a text holds more than text');
          }),
        );
      if (!b.test) return shown(at);
      const test = kit.under(this.value(b.test, at), at.st.facts);
      if (isThrows(test)) return test;
      const [yes, no] = [at.st.facts.assumeIfAtom(test, true), at.st.facts.assumeIfAtom(test, false)];
      const nothing = kit.const('');
      return kit.choice(test, yes ? shown(this.given(at, yes)) : nothing, no ? from(i + 1, this.given(at, no)) : nothing);
    };
    return from(0, where);
  }

  // ---- components written in place ----

  /** What a component of the same project shows, when all it does is show something; null when it does more. */
  inPlace(item: Item & { kind: 'node' }): Item[] | null {
    const { node, where } = item;
    if (node.kind !== 'component' || node.picks || node.ref || node.motion) return null;
    const def = this.definitions.find(node.name, where.scope.file);
    if (!def || def.component.rest || def.component.forwards || !def.component.steps.every((s) => s.kind === 'derived' || s.kind === 'taken' || s.kind === 'function')) return null;
    const given = new Map<string, Given>();
    const takes = new Set(def.component.props.map((p) => p.name));
    const put = (list: readonly (FormAttr | FormEvent)[]): boolean =>
      list.every((a) => {
        if (a.name === '...' || ('first' in a && a.first.length)) return false;
        // React drops a prop the component does not declare; elsewhere it may land on the root element
        if (!takes.has(a.name)) return !def.component.fallthrough && def.file.unit.source === 'react';
        given.set(a.name, { value: 'handler' in a ? a.handler : a.value, env: where.env, vars: where.st.vars });
        return true;
      });
    if (!put(node.props) || !put(node.events)) return null;
    const handed = new Map<string, Handed>();
    for (const s of node.slots) {
      handed.set(s.name, { nodes: s.children, args: s.args, where });
      // code that asks whether the markup was given finds it there
      given.set(s.name, { value: true, env: where.env, vars: where.st.vars });
    }
    this.kit.by('written-in-place');
    const scope = new Scope(def.file, def.component, new Map(), given, where.scope);
    const st = where.st.fork();
    return this.list([def.component.view], { scope, handed, env: scope.root, st, depth: where.depth });
  }
}

/** Whether nodes show nothing but text, whatever their conditions say. */
function onlyText(nodes: readonly FormNode[]): boolean {
  return nodes.every((n) => n.kind === 'text' || n.kind === 'value' || (n.kind === 'group' && !n.locals?.length && onlyText(n.children)) || (n.kind === 'when' && n.branches.every((b) => onlyText(b.children))));
}
