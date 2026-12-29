import * as t from '@babel/types';
import { asNeutral } from '../../../src/form/calls.js';
import { propLocal } from '../../../src/form/names.js';
import type { FormComponent, FormEvent, FormHook, FormNode, FormStep, FormUnit } from '../../../src/form/types.js';
import { shownAttribute } from './attributes.js';
import { CannotPlay, inside, live, type Names, runBody, runStatements, takenBy, valueOf } from './code.js';
import { classes, imported, isLibraryComponent, type World } from './world.js';

/**
 * Runs a form: a React one as React does (every render takes the values it finds and its functions keep them), any other
 * one as Vue, Svelte and Angular do (set up once, code reads the value now, computed values follow what they read). It is
 * written without looking at the engine of Proof and shares no code with it, so the tests can hold one against the other.
 */
type Props = Record<string, unknown>;
type Step<K extends FormStep['kind']> = Extract<FormStep, { kind: K }>;

export interface Shown {
  tag: string;
  attrs: [string, string][];
  handlers: { name: string; capture: boolean; first: FormEvent['first']; run: (e: unknown) => unknown }[];
  children: (Shown | string)[];
  el: object;
}

interface Cell { now: unknown; next: unknown; reduce?: (s: unknown, a: unknown) => unknown }
interface Watched { deps: unknown[] | null; cleanup: unknown }
interface Effect { step: Step<'effect'>; run: () => unknown; deps: unknown[] | null; again: boolean; watched: Watched }

/** What is read while something is worked out, so it can be told whether that is still what it was. */
let reading: Map<object, { get: () => unknown; was: unknown }> | null = null;

const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

/** A value kept until something it was made from has changed. */
function computed(make: () => unknown): () => unknown {
  let kept: { value: unknown; from: Map<object, { get: () => unknown; was: unknown }> } | null = null;
  const source = {};
  const get = (): unknown => {
    const outer = reading;
    if (kept) {
      reading = null;
      const still = [...kept.from.values()].every(({ get: now, was }) => Object.is(now(), was));
      reading = outer;
      if (!still) kept = null;
    }
    if (!kept) {
      const from: typeof reading = (reading = new Map());
      try {
        kept = { value: make(), from };
      } finally {
        reading = outer;
      }
    }
    outer?.set(source, { get, was: kept.value });
    return kept.value;
  };
  return get;
}

export const elementsOf = (all: readonly (Shown | string)[]): Shown[] => all.filter((s): s is Shown => typeof s !== 'string');

/** What a component or a hook keeps from one render to the next. */
class Kept {
  readonly cells = new Map<string, Cell>();
  readonly made = new Map<FormStep, { deps: unknown[] | null; value: unknown }>();
  readonly refs = new Map<string, { current: unknown }>();
  readonly hooks = new Map<FormStep, Kept>();
  readonly effects = new Map<FormStep, Watched>();
  names: Names | null = null;
  provided: Names = {};
  handle: unknown = null;
  /** what a parent gave that the component does not declare, where the framework puts it on the root by itself */
  through: { roots: ReadonlySet<FormNode>; props: () => Props } | null = null;
  constructor(readonly parent: Kept | null, readonly unit: FormUnit) {}
  provides(context: string): { value: unknown } | null {
    return context in this.provided ? { value: this.provided[context] } : (this.parent?.provides(context) ?? null);
  }
}

interface Instance { component: FormComponent; kept: Kept; props: Props }

const declares = (unit: FormUnit, name: string): boolean => unit.module.some((s) => name in t.getOuterBindingIdentifiers(t.isExportNamedDeclaration(s) && s.declaration ? s.declaration : s));

/** The nodes that can be the one root of a view; where there are several side by side, none is. */
function rootsOf(nodes: readonly FormNode[]): FormNode[] {
  const [root, more] = nodes;
  if (!root || more) return [];
  if (root.kind === 'when') return root.branches.flatMap((b) => rootsOf(b.children));
  return root.kind === 'group' || root.kind === 'keyed' ? rootsOf(root.children) : [root];
}

export class Player {
  private readonly arounds = new Map<FormUnit, Names>();
  private readonly instances = new Map<string, Instance>();
  private elements = new Map<string, object>();
  /** the elements this round shows; one that is left out and comes back later is a new element */
  private standing = new Map<string, object>();
  private seen = new Set<string>();
  private refs: { ref: unknown; el: object }[] = [];
  private attached: { ref: unknown; el: object }[] = [];
  private effects: Effect[] = [];
  private changed = true;
  private readonly snapshot: boolean;
  private readonly root: Kept;
  private ended = false;
  shown: (Shown | string)[] = [];

  /** `units`: every file of this side; `unit` is the one with the component. */
  constructor(private readonly units: readonly FormUnit[], unit: FormUnit, private readonly component: FormComponent, private readonly props: () => Props, private readonly world: World, private readonly library: Names) {
    this.snapshot = unit.reads === 'snapshot';
    this.root = new Kept(null, unit);
  }

  /** What code of a file finds around it: the page, the file's imports and its own constants and functions. */
  private around(unit: FormUnit): Names {
    const known = this.arounds.get(unit);
    if (known) return known;
    if (unit.unread.length) throw new CannotPlay('unread code');
    const names = inside(this.world.globals);
    this.arounds.set(unit, names);
    for (const i of unit.imports) {
      if (i.typeOnly || !i.local) continue;
      live(names, i.local, () => {
        for (const u of this.units) if (u !== unit && declares(u, i.imported)) return this.around(u)[i.imported];
        return imported(this.world, i.imported === 'default' ? i.local : i.imported, this.library);
      });
    }
    if (unit.module.length) Object.assign(names, runStatements(unit.module, names));
    return names;
  }

  /** What a file calls by this name: its own, or what another file of this side gives it. */
  private find<K extends 'components' | 'hooks' | 'contexts'>(kind: K, name: string, unit: FormUnit): { found: FormUnit[K][number]; unit: FormUnit } | null {
    const from = unit.imports.find((i) => i.local === name);
    const base = (path: string): string => path.split('/').at(-1)!.replace(/\.\w+$/, '');
    for (const u of [unit, ...this.units]) {
      const named = from && u !== unit && base(u.file) === base(from.from) && from.imported === 'default';
      const found = u[kind].find((x) => (named ? !('isDefault' in x) || x.isDefault || u[kind].length === 1 : x.name === (from?.imported === 'default' ? name : (from?.imported ?? name))));
      if (found) return { found, unit: u };
    }
    return null;
  }

  /** Something the component shows may have changed, for a reason outside of it. */
  touch(): void {
    this.changed = true;
  }

  /** Shows every change made so far and runs the effects that follow from it, until nothing changes any more. */
  settle(): void {
    for (let round = 0; this.changed && !this.ended; round++) {
      if (round > 30) throw new Error('it never settles');
      this.changed = false;
      this.effects = [];
      this.refs = [];
      this.seen = new Set();
      this.standing = new Map();
      this.shown = this.show(this.component, this.props(), 'page', this.root, this.root.unit);
      this.elements = this.standing;
      this.place(this.shown, '');
      for (const [path, i] of this.instances) if (!this.seen.has(path)) this.leave(path, i);
      for (const { ref } of this.attached.filter((a) => !this.refs.some((b) => b.ref === a.ref && b.el === a.el))) this.attach(ref, null);
      for (const r of this.refs.filter((a) => !this.attached.some((b) => b.ref === a.ref && b.el === a.el))) this.attach(r.ref, r.el);
      this.attached = this.refs;
      for (const early of [true, false]) {
        const due = this.effects.filter((e) => (e.step.when === 'after-paint') !== early && e.again);
        for (const e of due) this.stop(e.watched);
        for (const e of due) {
          e.watched.deps = e.deps;
          e.watched.cleanup = e.run();
        }
      }
    }
  }

  end(): void {
    this.ended = true;
    for (const [path, i] of this.instances) this.leave(path, i);
    for (const { ref } of this.attached) this.attach(ref, null);
  }

  handle(): unknown {
    return [...this.instances.values()][0]?.kept.handle ?? null;
  }

  private stop(w: Watched): void {
    const run = w.cleanup;
    w.cleanup = undefined;
    if (typeof run === 'function') (run as () => void)();
  }

  private leave(path: string, i: Instance): void {
    this.instances.delete(path);
    const all = (k: Kept): Watched[] => [...k.effects.values(), ...[...k.hooks.values()].flatMap(all)];
    for (const w of all(i.kept)) this.stop(w);
  }

  private attach(ref: unknown, el: object | null): void {
    if (typeof ref === 'function') (ref as (el: object | null) => void)(el);
    else if (typeof ref === 'object' && ref !== null) (ref as { current: unknown }).current = el;
  }

  /** Gives every element its place on the page. */
  private place(all: readonly (Shown | string)[], at: string): void {
    elementsOf(all).forEach((s, i) => {
      this.world.elements.get(s.el)!.name = `${at}/${i}`;
      this.place(s.children, `${at}/${i}`);
    });
  }

  // ---- a component ----

  private show(c: FormComponent, props: Props, path: string, parent: Kept, unit: FormUnit): (Shown | string)[] {
    let i = this.instances.get(path);
    if (i && i.component !== c) {
      this.leave(path, i);
      i = undefined;
    }
    if (!i) this.instances.set(path, (i = { component: c, kept: new Kept(parent, unit), props }));
    i.props = props;
    this.seen.add(path);
    const { kept } = i;
    const own = i;
    if (this.snapshot || !kept.names) {
      const names = inside(this.around(unit));
      for (const p of c.props) {
        let fallback: { value: unknown } | null = null;
        const given = (): unknown => {
          const value = own.props[p.name];
          if (value !== undefined || !p.fallback) return value;
          if (this.snapshot) return valueOf(p.fallback, names);
          return (fallback ??= { value: valueOf(p.fallback, names) }).value;
        };
        this.declare(names, propLocal(p.name), given);
      }
      if (c.rest) {
        const named = new Set(c.props.map((p) => p.name));
        // only React hands content on with the rest of the props; elsewhere it is a slot
        if (!this.snapshot) named.add('children');
        this.declare(names, c.rest, () => Object.fromEntries(Object.entries(own.props).filter(([k]) => !named.has(k))));
      }
      if (c.fallthrough) {
        const named = new Set(['children', ...c.props.map((p) => p.name)]);
        kept.through = { roots: new Set(rootsOf([c.view])), props: () => Object.fromEntries(Object.entries(own.props).filter(([k]) => !named.has(k))) };
      }
      kept.names = names;
      kept.provided = {};
      this.steps(c.steps, names, kept);
    }
    this.watch(c.steps, kept);
    return this.view(c.view, kept.names!, path, kept);
  }

  /** A name whose value is taken now, by React, or read whenever code asks for it, by the others. */
  private declare(names: Names, name: string, get: () => unknown): void {
    if (this.snapshot) names[name] = get();
    else {
      const source = {};
      live(names, name, () => {
        const was = get();
        reading?.set(source, { get, was });
        return was;
      });
    }
  }

  private steps(steps: readonly FormStep[], names: Names, kept: Kept): void {
    this.writes(names, kept);
    for (const s of steps) this.step(s, names, kept);
  }

  private writes(names: Names, kept: Kept): void {
    names.$write = (cell: string, value: unknown): void => {
      const c = kept.cells.get(cell);
      if (!c) throw new CannotPlay(`a write to ${cell}`);
      c.next = value;
      if (!Object.is(c.next, c.now)) this.changed = true;
      if (!this.snapshot) c.now = value;
    };
    names.$latest = (cell: string): unknown => {
      const c = kept.cells.get(cell);
      if (!c) throw new CannotPlay(`the latest ${cell}`);
      reading?.set(c, { get: () => c.next, was: c.next });
      return c.next;
    };
    names.$text = (x: unknown): string => (x === null || x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x, null, 2) : String(x));
    names.$class = (...all: unknown[]): string => classes(all);
    names.$items = (x: unknown): unknown[] => (typeof x === 'number' ? Array.from({ length: x }, (_, i) => i + 1) : x === null || x === undefined ? [] : typeof x === 'object' && !(Symbol.iterator in x) ? Object.values(x) : [...(x as Iterable<unknown>)]);
    names.$initial = (x: unknown): unknown => x;
    names.$merge = (attrs: unknown): unknown => ({ $merge: attrs });
    names.$style = (...all: unknown[]): unknown => all;
    for (const n of ['$cell', '$afterView', '$composing', '$looseEqual', '$looseNumber']) live(names, n, () => { throw new CannotPlay(n); });
  }

  private cell(kept: Kept, name: string, first: () => unknown): Cell {
    let c = kept.cells.get(name);
    if (!c) {
      const value = first();
      kept.cells.set(name, (c = { now: value, next: value }));
    }
    if (this.snapshot) c.now = c.next;
    return c;
  }

  /** The value a memo, a callback or a computed value has; `deps` is the list React goes by. */
  private memo(s: FormStep, deps: t.Expression[] | 'mount' | undefined, names: Names, kept: Kept, make: () => unknown): unknown {
    if (!deps) return make();
    const now = deps === 'mount' ? [] : deps.map((d) => valueOf(d, names));
    const old = kept.made.get(s);
    if (old?.deps && same(old.deps, now)) return old.value;
    const value = make();
    kept.made.set(s, { deps: now, value });
    return value;
  }

  private step(s: FormStep, names: Names, kept: Kept): void {
    const given = (e: t.Expression | undefined): boolean => !e || !!valueOf(e, names);
    switch (s.kind) {
      case 'cell':
      case 'reducer': {
        const c = this.cell(kept, s.name, () => (s.init ? valueOf(s.init, names) : undefined));
        this.declare(names, s.name, () => c.now);
        if (s.kind === 'cell') return;
        const reduce = valueOf(s.reduce, names) as (state: unknown, action: unknown) => unknown;
        names[s.dispatch] = (action: unknown) => (names.$write as (n: string, v: unknown) => void)(s.name, reduce(c.next, action));
        return;
      }
      case 'derived': {
        const make = (): unknown => (given(s.given) ? valueOf(s.value, names) : undefined);
        if (this.snapshot) names[s.name] = this.memo(s, s.deps, names, kept, make);
        else if (s.deps) throw new CannotPlay('a memo with a list in a framework that has none');
        else live(names, s.name, computed(make));
        return;
      }
      case 'taken': {
        const make = (): unknown => (given(s.given) ? takenBy(s.pattern, valueOf(s.value, names), names) : {});
        const all = this.snapshot ? make() : null;
        const get = this.snapshot ? () => all : computed(make);
        for (const n of s.names) this.declare(names, n, () => (get() as Names)[n]);
        return;
      }
      case 'element':
      case 'box': {
        let ref = kept.refs.get(s.name);
        if (!ref) kept.refs.set(s.name, (ref = { current: s.kind === 'box' && s.init ? valueOf(s.init, names) : null }));
        names[s.name] = ref;
        return;
      }
      case 'function':
        names[s.name] = this.memo(s, this.snapshot ? s.deps : undefined, names, kept, () => valueOf(s.node, names));
        return;
      case 'id': {
        const made = kept.made.get(s) ?? { deps: null, value: this.world.id() };
        kept.made.set(s, made);
        names[s.name] = made.value;
        return;
      }
      case 'context': {
        const context = this.find('contexts', s.context, kept.unit);
        if (!context) throw new CannotPlay('a context of a library');
        this.declare(names, s.name, () => {
          const from = kept.provides(context.found.name);
          return from ? from.value : context.found.fallback ? valueOf(context.found.fallback, this.around(context.unit)) : undefined;
        });
        return;
      }
      case 'provide':
        this.declare(kept.provided, this.find('contexts', s.context, kept.unit)?.found.name ?? s.context, this.snapshot ? () => valueOf(s.value, names) : computed(() => valueOf(s.value, names)));
        return;
      case 'hook': {
        if (s.call.callee.type !== 'Identifier') throw new CannotPlay('a hook of an object');
        const { name } = s.call.callee;
        const hook = this.find('hooks', name, kept.unit);
        if (!hook) throw new CannotPlay(`the hook ${name}`);
        const make = this.hook(hook, s, names, kept);
        if (!s.pattern) return;
        const pattern = s.pattern;
        const get = this.snapshot ? make : computed(() => takenBy(pattern, make(), names));
        const all = this.snapshot ? takenBy(pattern, make(), names) : null;
        for (const n of s.names) this.declare(names, n, () => (all ?? (get() as Names))[n]);
        return;
      }
      case 'expose':
        kept.handle = valueOf(s.members, names);
        return;
      case 'run':
        Object.assign(names, runStatements(s.statements, names));
        return;
      case 'effect':
        if (s.when === 'before-update') throw new CannotPlay('an effect that runs before-update');
        if (s.when !== 'render') return;
        // a statement of the component itself: React runs it with every render, the others once while they set up
        if (s.deps !== 'every') throw new CannotPlay('an effect that runs with some of the renders');
        if (given(s.given)) runBody(s.body, names);
    }
  }

  /** Runs a hook's own steps; gives what it returns, worked out now or whenever it is asked for. */
  private hook({ found: h, unit }: { found: FormHook; unit: FormUnit }, s: Step<'hook'>, names: Names, kept: Kept): () => unknown {
    let own = kept.hooks.get(s);
    if (!own) kept.hooks.set(s, (own = new Kept(kept, unit)));
    const inner = inside(this.around(unit));
    h.params.forEach((p, i) => {
      const arg = s.call.arguments[i] as t.Expression | undefined;
      const get = (): unknown => (arg ? valueOf(asNeutral(arg, 'initial')?.[0] ?? arg, names) : undefined);
      if (p.type === 'Identifier') return this.declare(inner, p.name, get);
      const all = this.snapshot ? takenBy(p, get(), inner) : null;
      for (const n of Object.keys(t.getBindingIdentifiers(p))) this.declare(inner, n, () => (all ?? takenBy(p, get(), inner))[n]);
    });
    own.names = inner;
    this.steps(h.steps, inner, own);
    return () => (h.returns ? valueOf(h.returns, inner) : undefined);
  }

  /** Finds the effects that are due once the page shows what this render made. */
  private watch(steps: readonly FormStep[], kept: Kept): void {
    const names = kept.names!;
    for (const s of steps) {
      if (s.kind === 'hook') {
        const own = kept.hooks.get(s);
        const hook = s.call.callee.type === 'Identifier' && this.find('hooks', s.call.callee.name, kept.unit);
        if (own && hook) this.watch(hook.found.steps, own);
      }
      if (s.kind !== 'effect' || s.when === 'render' || (s.given && !valueOf(s.given, names))) continue;
      let watched = kept.effects.get(s);
      const first = !watched;
      if (!watched) kept.effects.set(s, (watched = { deps: null, cleanup: undefined }));
      const { deps: list } = s;
      if (list === 'tracked') {
        if (this.snapshot) throw new CannotPlay('a React effect that follows its reads');
        const w = watched as Watched & { get?: () => unknown };
        const before = w.deps;
        const from = before as { get: () => unknown; was: unknown }[] | null;
        const again = first || !from || from.some((x) => !Object.is(x.get(), x.was));
        this.effects.push({ step: s, watched, deps: before, again, run: () => {
          const outer = reading;
          const reads: NonNullable<typeof reading> = (reading = new Map());
          try {
            return runBody(s.body, names);
          } finally {
            reading = outer;
            watched.deps = [...reads.values()];
          }
        } });
        continue;
      }
      const deps = list === 'mount' ? [] : list === 'every' ? null : list.map((d) => valueOf(d, names));
      const again = first || !deps || !watched.deps || !same(deps, watched.deps);
      this.effects.push({ step: s, watched, deps, again, run: () => this.world.follow(runBody(s.body, names)) });
    }
  }

  // ---- what it shows ----

  private view(node: FormNode, names: Names, path: string, kept: Kept): (Shown | string)[] {
    const all = (nodes: readonly FormNode[], scope: Names, at: string): (Shown | string)[] => nodes.flatMap((n, i) => this.view(n, scope, `${at}.${i}`, kept));
    switch (node.kind) {
      case 'text':
        return [node.value];
      case 'value':
        return this.markup(valueOf(node.expr, names), path);
      case 'group':
        return all(node.children, node.locals ? this.locals(node.locals, names) : names, path);
      case 'when': {
        const i = node.branches.findIndex((b) => !b.test || valueOf(b.test, names));
        // React keeps what stands in the same place in either branch; the others make each branch anew
        return i < 0 ? [] : all(node.branches[i]!.children, names, this.snapshot ? path : `${path}?${i}`);
      }
      case 'each': {
        const list = valueOf(node.list, names);
        if (!Array.isArray(list)) throw new TypeError('not a list');
        return list.flatMap((item: unknown, i) => {
          const own = inside(names, { ...(node.item && takenBy(node.item, item, names)), ...(node.index && { [node.index]: i }) });
          const scope = node.locals.length ? this.locals(node.locals, own) : own;
          return all(node.children, scope, `${path}[${node.key ? `key ${String(valueOf(node.key, scope))}` : i}]`);
        });
      }
      case 'keyed':
        return all(node.children, names, `${path}{${String(valueOf(node.key, names))}}`);
      case 'slot': {
        const given = names[propLocal(node.name)];
        if (given === undefined || given === null) return all(node.fallback, names, path);
        return typeof given === 'function' ? (given as (args: unknown[], path: string) => (Shown | string)[])(node.args.map((a) => valueOf(a, names)), path) : this.markup(given, path);
      }
      case 'presence':
        return all(node.children, names, path);
      case 'portal':
        return [this.made('#portal', path, [], [], all(node.children, names, path))];
      case 'html':
        return [this.made('#html', path, [['html', String(valueOf(node.value, names) ?? '')]], [], [])];
      case 'element':
        return [this.element(node, names, path, kept, all(node.children, names, path))];
      case 'component': {
        const picked = node.picks ? valueOf(node.picks, names) : null;
        if (node.picks && !isLibraryComponent(picked)) throw new CannotPlay('a component of the file picked while it runs');
        const called = isLibraryComponent(picked) ? picked.$component : node.name;
        const own = picked ? null : this.find('components', node.name, kept.unit);
        const props = this.given(node, names, path, kept);
        if (own) {
          if (node.ref) throw new CannotPlay('a ref to a component of the file');
          return this.show(own.found, props, path, kept, own.unit);
        }
        const children = node.slots.flatMap((s) => {
          if (s.args.length) throw new CannotPlay('a slot of a library that gives values');
          if (typeof props[s.name] !== 'function') throw new CannotPlay('a slot of a library that a spread takes the place of');
          return [`[${s.name}]`, ...all(s.children, names, `${path}.${s.name}`)];
        });
        // a library puts these on its element, where they are words
        const isWord = (k: string): boolean => /^(aria|data)-/.test(k);
        const attrs = Object.entries(props).filter(([k, v]) => typeof v !== 'function' && v !== undefined && !(v === null && isWord(k)) && !node.slots.some((s) => s.name === k)).map(([k, v]): [string, string] => [k, isWord(k) ? String(v) : this.world.show(v)]);
        return [this.made(called, path, attrs.sort(([a], [b]) => (a < b ? -1 : 1)), [], children)];
      }
    }
  }

  private locals(all: readonly t.VariableDeclaration[], names: Names): Names {
    return all.reduce((scope, d) => d.declarations.reduce((s, x) => inside(s, takenBy(x.id, x.init ? valueOf(x.init, s) : undefined, s)), scope), names);
  }

  /** A value where markup is expected. */
  private markup(v: unknown, path: string): (Shown | string)[] {
    // a template writes true and false as words; a React form has them where markup may be missing
    if (v === null || v === undefined || (typeof v === 'boolean' && this.snapshot)) return [];
    if (Array.isArray(v)) return v.flatMap((x, i) => this.markup(x, `${path}[${i}]`));
    if (typeof v === 'function') return (v as (args: unknown[], path: string) => (Shown | string)[])([], path);
    if (typeof v === 'object') throw new CannotPlay('an object shown as text');
    return [String(v)];
  }

  /** What a component is given, each value read when it is asked for where the framework does so. */
  private given(node: Extract<FormNode, { kind: 'component' }>, names: Names, path: string, kept: Kept): Props {
    const props: Props = {};
    const put = (name: string, get: () => unknown): void => {
      // a later one of the same name takes the place of the one before
      if (this.snapshot) props[name] = get();
      else Object.defineProperty(props, name, { get, enumerable: true, configurable: true });
    };
    const beside = (at: number): void => {
      const here = (x: { after?: number }): boolean => (x.after ?? 0) === at;
      for (const e of node.events.filter(here)) {
        const call = (...args: unknown[]): unknown => (valueOf(e.handler, names) as (...a: unknown[]) => unknown)(...args);
        put(e.name, () => call);
      }
      for (const s of node.slots.filter(here)) {
        const shown = (args: unknown[], where: string): (Shown | string)[] => {
          const own = inside(names, Object.fromEntries(s.args.map((n, i) => [n, args[i]])));
          return s.children.flatMap((n, i) => this.view(n, own, `${where}(${path}).${i}`, kept));
        };
        put(s.name, () => shown);
      }
    };
    node.props.forEach((a, i) => {
      beside(i);
      const get = (): unknown => (a.value === true ? true : valueOf(a.value, names));
      if (a.name !== '...') return put(a.name, get);
      const all = get();
      if (typeof all === 'object' && all !== null) for (const k of Object.keys(all)) put(k, () => ((this.snapshot ? all : get()) as Record<string, unknown>)[k]);
    });
    beside(node.props.length);
    return props;
  }

  private made(tag: string, path: string, attrs: [string, string][], handlers: Shown['handlers'], children: (Shown | string)[]): Shown {
    const id = `${path}<${tag}>`;
    const el = this.elements.get(id) ?? this.world.element(tag);
    this.standing.set(id, el);
    return { tag, attrs, handlers, children, el };
  }

  private element(node: Extract<FormNode, { kind: 'element' }>, names: Names, path: string, kept: Kept, children: (Shown | string)[]): Shown {
    const values = new Map<string, unknown>();
    const handlers: Shown['handlers'] = [];
    const put = (k: string, v: unknown): void => void values.set(k, v);
    const spread = (all: object, joins: boolean): void => {
      for (const [k, v] of Object.entries(all)) {
        const event = /^on([A-Z]\w*?)(Capture)?$/.exec(k);
        if (event) {
          // React has one handler for each event and the last one written counts; a merge keeps them all
          const name = (event[1] === 'DoubleClick' ? 'dblclick' : event[1] === 'Change' && /^(input|textarea)$/.test(node.tag) ? 'input' : event[1]!).toLowerCase();
          if (typeof v !== 'function') continue;
          if (!joins && node.events.some((e) => e.name === name)) throw new CannotPlay('a spread over a handler');
          handlers.push({ name, capture: !!event[2], first: [], run: v as (e: unknown) => unknown });
        } else if (k === 'ref') throw new CannotPlay('a ref in a spread');
        else if (k === 'class' || k === 'className') put('class', joins ? [values.get('class'), v] : v);
        else if (k === 'style' && joins) put('style', [values.get('style'), v]);
        else put(k === 'htmlFor' ? 'for' : k === 'children' ? k : k.toLowerCase(), v);
      }
    };
    for (const a of node.attrs) {
      // a bare attribute is the value true in React, and an empty one everywhere else
      const v = a.value === true ? (kept.unit.source === 'react' ? true : '') : valueOf(a.value, names);
      if (a.name !== '...') put(a.name, v);
      else if (typeof v === 'object' && v !== null) spread('$merge' in v ? ((v.$merge ?? {}) as object) : v, '$merge' in v);
    }
    if (kept.through?.roots.has(node)) spread(kept.through.props(), true);
    // children that ride in the rest of the props are content, not an attribute
    if (values.has('children') && !children.length) children = this.markup(values.get('children'), path);
    values.delete('children');
    const controlled = values.delete('$controlled') || this.snapshot;
    const shown = this.made(node.tag, path, [], [], children);
    const field = this.world.elements.get(shown.el)!;
    if (/^(input|textarea|select)$/.test(node.tag)) {
      // what a field starts with is written once, whatever becomes of it later
      for (const [start, now] of [['defaultValue', 'value'], ['defaultChecked', 'checked']] as const) {
        const v = values.get(start);
        if (values.delete(start) && field[now] === undefined && v !== undefined && v !== null) field[now] = now === 'checked' ? !!v : String(v);
      }
      for (const k of ['value', 'checked'] as const) {
        // React leaves a field alone whose value is not given
        if (!values.has(k) || (this.snapshot && (values.get(k) === undefined || values.get(k) === null))) {
          values.delete(k);
          continue;
        }
        const v = k === 'checked' ? values.get(k) === '' || !!values.get(k) : String(values.get(k) ?? '');
        values.delete(k);
        if (controlled || !(k in field.given) || !Object.is(field.given[k], v)) field[k] = v;
        field.given[k] = v;
      }
      for (const k of ['value', 'checked'] as const) if (field[k] !== undefined) shown.attrs.push([`its ${k}`, String(field[k])]);
    }
    for (const [k, v] of values) {
      const text = shownAttribute(kept.unit.source, k, v);
      if (text !== null) shown.attrs.push([k, text]);
    }
    for (const m of node.motion?.props ?? []) shown.attrs.push([`motion ${m.name}`, this.world.show(valueOf(m.value, names))]);
    shown.attrs.sort(([a], [b]) => (a < b ? -1 : 1));
    if (node.ref) this.refs.push({ ref: valueOf(node.ref, names), el: shown.el });
    const own = node.events.map((e): Shown['handlers'][number] => {
      const taken = this.snapshot ? valueOf(e.handler, names) : null;
      return { name: e.name, capture: e.capture, first: e.first, run: (event) => ((this.snapshot ? taken : valueOf(e.handler, names)) as ((e: unknown) => unknown) | undefined | null)?.(event) };
    });
    shown.handlers = [...own, ...handlers];
    return shown;
  }
}
