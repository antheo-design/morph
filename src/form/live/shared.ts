import * as t from '@babel/types';
import { asNeutral } from '../calls.js';
import { asWrite, latestOf, writeCell } from '../names.js';
import { allNames, copy, freeNames, freshName } from '../rename.js';
import { declaringScope, NO_SCOPE, unwrap, type Scope } from '../scope.js';
import type { FormComponent, FormHook, FormNode, NameKind } from '../types.js';
import { walkComponent, walkHook, type CodeVisitor, type Place } from '../walk.js';
import { changeInside, LIST_CHANGES, type Change } from './changes.js';
import { spreadIdle } from './idle.js';
import { ANY, either, entryOf, givenTo, leads, memberOfOrigin, named, originOf, othersOf, OWN, shows, UNCLEAR, type Binding, type Hop, type Known, type Origin, type Part } from './origins.js';
import { itemOf, only, type Shape } from './shapes.js';
import type { LiveSite } from './site.js';
import { codeKey } from '../same.js';
import { isCall, isFunc, isMember, keyOf, member, memberKey, standsAt } from './tree.js';

/** A change of an object of the state: which cell it is in, the object that changes, and where that is written. */
export interface InPlace {
  cell: string;
  object: Hop[];
  /** the member of it that gets another value; empty when the object itself is another one afterwards */
  keys?: string[];
  at: t.Node;
}

/** What is known about the changes made in place, once a whole component has been read. */
export interface Changes {
  made: InPlace[];
  /** where a value comes from */
  origin(node: t.Expression): Origin;
  /** whether a value is text, a number and the like, or a function: nothing that can be changed from inside */
  plain(node: t.Expression): boolean;
}

/** One change, as it is written: `item.done = true`, `item.tags.push(x)`. */
interface Written {
  node: t.Node;
  /** the object that is changed */
  object: t.Expression;
  keys: string[];
  change: Change;
}

interface Read {
  binding: Binding;
  /** what is read of it: `item.at.x` is `['at', 'x']` */
  path: string[];
  order: number;
  piece: number;
  fn: t.Node | null;
}

interface Done extends InPlace {
  order: number;
  piece: number;
  fn: t.Node | null;
}

/** Another place that keeps an object of a cell. */
interface Link {
  holder: string;
  /** where in the holder's value; empty when it is the whole value */
  at: Hop[];
  part: Part;
}

/**
 * Changes made to an object of the state through a name for it. `item.done = true`, where `item` is an entry of the
 * cell `items`, becomes a write of `items` with that entry replaced by a changed copy:
 *
 *     $write(items, $latest(items).map((kept) => (kept === item ? { ...kept, done: true } : kept)))
 *
 * In Vue and Svelte the object itself changes, so whoever else has it sees the change; in the form only the cell does. The two are
 * the same as long as nobody looks at the old object afterwards. That is checked: another cell that keeps the object, a
 * local name read after the change, a second change through the same name. What fails a check is reported, not written.
 */
export class SharedChanges {
  private readonly bindings = new WeakMap<Scope, Map<string, Binding>>();
  private readonly pendingParams = new WeakMap<t.Node, Origin[]>();
  private readonly pendingItems = new WeakMap<t.Node, Origin>();
  private readonly eachCall = new WeakSet<t.Node>();
  private readonly seenAsValue = new WeakSet<t.Node>();
  private readonly grouped = new WeakMap<t.Node, { changes: Written[]; statements: t.Statement[] }>();
  private readonly inGroup = new WeakSet<t.Node>();
  /** pieces of code whose value nobody reads */
  private readonly idle = new WeakSet<t.Node>();
  /** what the parameters of the component's own functions are given, over all calls */
  private params = new Map<string, Origin[][]>();
  private results = new Map<string | t.Node, Origin[]>();
  private values = new Map<string, Origin[]>();
  private links: Link[] = [];
  private reads: Read[] = [];
  private readonly done: Done[] = [];
  private handedOn: { part: Part; at: t.Node }[] = [];
  /** the same, given once to a composable or a context, which look at it again and again */
  private keptOutside: Part[] = [];
  private unclearLinks = new Map<string, t.Node>();
  private awaits: { fn: t.Node | null; order: number }[] = [];
  private writes: { cell: string; piece: number; order: number }[] = [];
  private before: { params: Map<string, Origin[][]>; results: Map<string | t.Node, Origin[]>; values: Map<string, Origin[]> } = { params: new Map(), results: new Map(), values: new Map() };
  private fns: t.Node[] = [];
  private loops = 0;
  private order = 0;
  private piece = 0;
  private change = false;

  constructor(private readonly s: LiveSite) {}

  component(c: FormComponent): void {
    this.run((v) => walkComponent(c, v));
  }

  hook(h: FormHook): void {
    this.run((v) => walkHook(h, v));
  }

  /** The changes made in place, and what a watcher has to know to tell whether it sees them. */
  readonly changes: Changes = {
    made: this.done,
    origin: (node) => this.origin(node, NO_SCOPE),
    plain: (node) => this.known.plain(node, NO_SCOPE),
  };

  private run(walk: (v: CodeVisitor) => void): void {
    let any = this.s.code.inPlace.size > 0;
    walk({ enter: (node) => void (any ||= this.changesSomething(node)) });
    if (!any) return;
    // what a function is given depends on what other functions are given, so look until nothing new is learned
    for (let round = 0, before = ''; round < 5; round++) {
      this.start();
      walk(this.visitor());
      this.before = { params: this.params, results: this.results, values: this.values };
      const now = describe(this.params) + describe(this.values) + [...this.results].map(([k, v]) => (typeof k === 'string' ? k + v.map(originText).join() : v.map(originText).join())).join();
      if (now === before) break;
      before = now;
    }
    this.start();
    this.change = true;
    walk(this.visitor());
    this.check();
  }

  private start(): void {
    this.params = new Map();
    this.results = new Map();
    this.values = new Map();
    this.links = [];
    this.reads = [];
    this.done.length = 0;
    this.handedOn = [];
    this.keptOutside = [];
    this.awaits = [];
    this.unclearLinks = new Map();
    this.fns = [];
    this.loops = this.order = this.piece = 0;
    this.writes = [];
  }

  private changesSomething(node: t.Node): boolean {
    const w = this.written(node);
    return w !== null && !this.isBox(w.object);
  }

  /** `count.current = 1`: a box is written, not changed from inside. */
  private isBox(node: t.Node): boolean {
    const n = unwrap(node);
    if (isMember(n)) return this.s.table.boxes.has(codeKey(n));
    return t.isIdentifier(n) && ['box', 'element'].includes(this.s.table.kinds.get(n.name) ?? '');
  }

  // What is known while walking.

  private get fn(): t.Node | null {
    return this.fns.at(-1) ?? null;
  }

  private readonly known: Known = {
    kind: (name): NameKind | undefined => this.s.table.kinds.get(name),
    binding: (name, scope): Binding | null => {
      const where = declaringScope(scope, name);
      return (where && this.bindings.get(where)?.get(name)) ?? null;
    },
    value: (name): Origin => either(this.before.values.get(name) ?? []),
    result: (fn): Origin => either(this.results.get(fn) ?? this.before.results.get(fn) ?? []),
    plain: (node, scope): boolean => only(this.shapeOf(node, scope), 'string', 'number', 'boolean', 'nothing', 'function'),
  };

  private origin(node: t.Node, scope: Scope): Origin {
    return originOf(node, scope, this.known);
  }

  private shapeOf(node: t.Expression, scope: Scope): Shape {
    const locals = new Map<string, Shape>();
    for (const name of freeNames(node)) {
      const b = this.known.binding(name, scope);
      if (b?.origin.is === 'part') locals.set(name, this.shapeAt(b.origin));
    }
    return this.s.shapes.of(node, locals);
  }

  private shapeAt(p: Part): Shape {
    const start = this.s.table.shapes.get(p.cell) ?? ({ is: 'unknown' } as const);
    return p.hops.reduce<Shape>((shape, h) => (typeof h === 'string' ? this.s.shapes.member(shape, h) : itemOf(shape)), start);
  }

  /** Declares the names of a pattern, each with the part of the value it takes. */
  private bind(pattern: t.Node | null, origin: Origin, scope: Scope): void {
    for (const [name, o] of taken(pattern, origin, (fallback) => this.origin(fallback, scope))) {
      const where = declaringScope(scope, name);
      if (!where) continue;
      const names = this.bindings.get(where) ?? new Map<string, Binding>();
      this.bindings.set(where, names);
      const binding: Binding = { name, origin: o, fn: this.fn, loops: this.loops, order: this.order };
      binding.origin = named(o, binding);
      names.set(name, binding);
    }
  }

  // The walk.

  private visitor(): CodeVisitor {
    return {
      step: (step) => {
        this.piece++;
        if ((step.kind === 'cell' || step.kind === 'box') && step.init) {
          const { init, name, kind } = step;
          this.later.set(init, (scope) => this.keeps(name, kind, init, scope));
        }
        if (step.kind === 'function') {
          this.pendingParams.set(step.node, this.paramsOf(step.name));
          this.nameOf.set(step.node, step.name);
          if (this.s.idle.has(step.name)) this.idle.add(step.node);
        }
        if (step.kind === 'derived') this.later.set(step.value, (scope) => add(this.values, step.name, this.origin(step.value, scope)));
        if (step.kind === 'taken') {
          this.later.set(step.value, (scope) => {
            for (const [name, o] of taken(step.pattern, this.origin(step.value, scope), () => OWN)) add(this.values, name, o);
          });
        }
      },
      node: (node, scope) => this.enterNode(node, scope),
      label: (name, scope) => {
        if (!this.known.binding(name, scope)) this.bind(t.identifier(name), UNCLEAR, scope);
      },
      enter: (node, place) => this.enter(node, place),
      leave: (node, place) => this.leave(node, place),
      name: (node, place) => t.isIdentifier(node) && this.name(node, place),
    };
  }

  /** What to look at once a piece of code has been walked, with the scope it stands in. */
  private readonly later = new WeakMap<t.Node, (scope: Scope) => void>();
  private readonly nameOf = new WeakMap<t.Node, string>();
  private readonly paths = new WeakMap<t.Node, string[]>();

  private paramsOf(name: string): Origin[] {
    const calls = this.before.params.get(name) ?? [];
    const count = Math.max(0, ...calls.map((c) => c.length));
    return Array.from({ length: count }, (_, i) => either(calls.map((c) => c[i] ?? OWN)));
  }

  private enterNode(node: FormNode, scope: Scope): void {
    this.piece++;
    const handler = (fn: t.Expression, given: Origin[]): void => {
      if (isFunc(unwrap(fn))) this.pendingParams.set(unwrap(fn), given);
      else if (t.isIdentifier(fn) && this.known.kind(fn.name) === 'function') {
        this.seenAsValue.add(fn);
        add(this.params, fn.name, given);
      }
    };
    if (node.kind === 'each' && node.item) this.pendingItems.set(node.item, entryOf(this.origin(node.list, scope)));
    // an element gives its handlers an event; a component may give them anything
    if (node.kind === 'element' || node.kind === 'component') node.events.forEach((e) => this.idle.add(unwrap(e.handler)));
    if (node.kind === 'element') node.events.forEach((e) => handler(e.handler, []));
    // and its ref function the element itself, which is no part of any state
    if (node.kind === 'element' && node.ref) handler(node.ref, []);
    if (node.kind === 'component') {
      node.events.forEach((e) => handler(e.handler, [UNCLEAR, UNCLEAR, UNCLEAR]));
      node.props.forEach((p) => p.value !== true && handler(p.value, [UNCLEAR, UNCLEAR, UNCLEAR]));
    }
  }

  private enter(node: t.Node, place: Place): void {
    this.order++;
    this.followPath(node);
    spreadIdle(node, this.idle);
    if (place.parent === null && place.key === 'item') this.bind(node, this.pendingItems.get(node) ?? OWN, place.scope);
    if (place.key === 'params' && t.isFunction(place.parent)) {
      const given = this.pendingParams.get(place.parent) ?? [];
      const index = place.parent.params.indexOf(node as t.Identifier);
      this.bind(node, t.isRestElement(node) ? either(given.slice(index)) : (given[index] ?? OWN), place.scope);
    }
    if (t.isVariableDeclaration(node) && this.pendingItems.has(node)) this.bind(node.declarations[0]?.id ?? null, this.pendingItems.get(node)!, place.scope);
    if (t.isForOfStatement(node) || t.isForInStatement(node)) {
      this.pendingItems.set(node.left, t.isForOfStatement(node) ? entryOf(this.origin(node.right, place.scope)) : OWN);
    }
    if (t.isLoop(node)) this.loops++;
    if (isCall(node)) this.enterCall(node, place);
    if (t.isBlockStatement(node)) this.group(node.body, place.scope);
    if (t.isFunction(node)) {
      if (!this.fns.length) this.piece++;
      this.fns.push(node);
    }
  }

  /**
   * Remembers which member of a local name is read. The name a change goes through is read as a whole: the form finds the
   * entry to replace by it, so it has to be the one that is in the list.
   */
  private followPath(node: t.Node): void {
    const changed = this.written(node);
    const root = changed ? rootNode(changed.object) : null;
    if (root) this.paths.set(root, []);
    const path: string[] = [];
    let n: t.Node = node;
    while (isMember(n) && memberKey(n) !== null) {
      path.unshift(memberKey(n)!);
      n = unwrap(n.object);
    }
    if (path.length && t.isIdentifier(n) && !this.paths.has(n)) this.paths.set(n, path);
  }

  private enterCall(node: t.CallExpression | t.OptionalCallExpression, place: Place): void {
    for (const { fn, given, each } of givenTo(node, place.scope, this.known)) {
      if (each) this.eachCall.add(fn);
      if (isFunc(fn)) this.pendingParams.set(fn, given);
      else if (t.isIdentifier(fn)) {
        this.seenAsValue.add(fn);
        add(this.params, fn.name, given);
      }
    }
    const callee = unwrap(node.callee as t.Expression);
    const given = (): Origin[] => node.arguments.map((a) => this.origin(t.isSpreadElement(a) ? a.argument : a, place.scope));
    if (isFunc(callee)) this.pendingParams.set(callee, given());
    if (!t.isIdentifier(callee)) return;
    if (asNeutral(node, 'initial')) for (const o of given()) this.keptOutside.push(...(o.is === 'part' ? [o] : o.is === 'own' ? o.holds.map((h) => h.part) : []));
    const kind = declaringScope(place.scope, callee.name) && this.known.binding(callee.name, place.scope) ? undefined : this.known.kind(callee.name);
    if (kind === 'function') {
      this.seenAsValue.add(callee);
      add(this.params, callee.name, given());
    } else if (kind === 'prop' || kind === 'hook' || kind === 'context') node.arguments.forEach((a) => t.isExpression(a) && this.hands(a, place.scope));
    else if (kind === undefined) this.givesToHelper(callee.name, node, given());
  }

  /** A helper of the project that changes what it is given: `sortInPlace(items.value)`. */
  private givesToHelper(name: string, node: t.CallExpression | t.OptionalCallExpression, given: Origin[]): void {
    if (!this.change || !given.some((o) => o.is === 'part' && !o.copied)) return;
    const found = this.s.files.find(this.s.file, name);
    if (found?.in !== 'files' || !('declared' in found)) return;
    const { node: declared } = found.declared;
    const fn = t.isVariableDeclarator(declared) ? (declared.init && unwrap(declared.init)) : declared;
    if (!t.isFunctionDeclaration(fn) && !isFunc(fn)) return;
    given.forEach((o, i) => {
      const p = fn.params[i];
      const target = t.isAssignmentPattern(p) ? p.left : p;
      if (o.is !== 'part' || o.copied || !t.isIdentifier(target) || !changesName(fn.body, target.name)) return;
      this.s.report.lose(this.s.report.code('shared-change'), `${name} changes what it is given, and that is part of ${o.cell}; have it give back a new value and write that.`, node);
    });
  }

  private leave(node: t.Node, place: Place): void {
    this.order++;
    if (t.isLoop(node)) this.loops--;
    if (t.isFunction(node)) this.fns.pop();
    if (t.isAwaitExpression(node)) this.awaits.push({ fn: this.fn, order: this.order });
    if (t.isReturnStatement(node) && node.argument && this.fn) this.gives(this.fn, this.origin(node.argument, place.scope));
    if (t.isArrowFunctionExpression(place.parent) && place.key === 'body' && t.isExpression(node)) this.gives(place.parent, this.origin(node, place.scope));
    if (t.isVariableDeclarator(node) && node.init) this.bind(node.id, this.origin(node.init, place.scope), place.scope);
    if (t.isAssignmentExpression(node, { operator: '=' })) this.assigned(node, place.scope);
    const write = asWrite(node);
    if (write) {
      this.keeps(write.cell, 'cell', write.value, place.scope);
      this.writes.push({ cell: write.cell, piece: this.piece, order: this.order });
    }
    const known = this.s.code.inPlace.get(placeOf(node));
    if (write && known?.cell === write.cell) this.note({ ...known, at: node });
    if (t.isBlockStatement(node)) node.body = node.body.flatMap((x) => this.ungroup(x));
    if (!this.inGroup.has(node)) {
      const group = this.grouped.get(node);
      const one = group ? null : this.written(node);
      const changes = group?.changes ?? (one && !this.isBox(one.object) ? [one] : []);
      if (changes.length && this.turn(node, changes, place)) group?.statements.forEach((x) => this.s.report.took(x));
    }
    this.later.get(node)?.(place.scope);
  }

  private gives(fn: t.Node, o: Origin): void {
    add(this.results, fn, o);
    const name = this.nameOf.get(fn);
    if (name) add(this.results, name, o);
  }

  private name(node: t.Identifier, place: Place): void {
    if (place.role === 'declare') return;
    const b = this.known.binding(node.name, place.scope);
    if (b) this.reads.push({ binding: b, path: this.paths.get(node) ?? [], order: this.order, piece: this.piece, fn: this.fn });
    else if (this.known.kind(node.name) === 'function' && !this.seenAsValue.has(node)) add(this.params, node.name, [UNCLEAR, UNCLEAR, UNCLEAR]);
  }

  private assigned(node: t.AssignmentExpression, scope: Scope): void {
    const left = unwrap(node.left);
    if (t.isIdentifier(left)) {
      const b = this.known.binding(left.name, scope);
      const o = this.origin(node.right, scope);
      // `let item = …; item = other`: from here on it may be either
      if (b && !(o.is === 'own' && !o.holds.length)) b.origin = b.origin.is === 'own' && !b.origin.holds.length ? named(o, b) : UNCLEAR;
    }
    if (isMember(left) && this.isBox(left.object) && memberKey(left) === 'current' && t.isIdentifier(left.object)) this.keeps(left.object.name, 'box', node.right, scope);
  }

  /** A cell or box is given a value: which objects of other cells it keeps from now on. */
  private keeps(holder: string, kind: 'cell' | 'box', value: t.Expression, scope: Scope): void {
    if (this.known.plain(value, scope) || this.s.lastSeen.has(holder)) return;
    const o = this.origin(value, scope);
    if (kind === 'box') add(this.values, holder, o.is === 'part' ? UNCLEAR : o);
    if (o.is === 'part' && o.cell !== holder) this.links.push({ holder, at: [], part: o });
    if (o.is === 'own') for (const h of o.holds) if (h.part.cell !== holder) this.links.push({ holder, at: h.at, part: h.part });
    if (o.is === 'unclear') this.unclearLinks.set(holder, value);
  }

  /** Something outside the component gets this value. */
  private hands(value: t.Expression, scope: Scope): void {
    if (this.known.plain(value, scope)) return;
    const o = this.origin(value, scope);
    if (o.is === 'part') this.handedOn.push({ part: o, at: value });
    if (o.is === 'own') for (const h of o.holds) this.handedOn.push({ part: h.part, at: value });
  }

  // The changes.

  /** The change a node makes to an object, whichever object that is. */
  private written(node: t.Node): Written | null {
    const target = (n: t.Node): { object: t.Expression; key: string | null } | null => {
      const m = unwrap(n);
      return isMember(m) && t.isExpression(m.object) ? { object: m.object, key: memberKey(m) } : null;
    };
    const at = (n: t.Node, change: Change): Written | null => {
      const to = target(n);
      return to && { node, object: to.object, keys: to.key === null ? [] : [to.key], change: to.key === null ? { does: 'call', method: '', args: [] } : change };
    };
    if (t.isAssignmentExpression(node)) {
      const operator = node.operator.slice(0, -1);
      const { right } = node;
      if (operator === '&&' || operator === '||' || operator === '??') return at(node.left, { does: 'set', value: (now) => t.logicalExpression(operator, now, right) });
      return at(node.left, { does: 'set', value: (now) => (operator ? t.binaryExpression(operator as t.BinaryExpression['operator'], now, right) : right) });
    }
    if (t.isUpdateExpression(node)) return at(node.argument, { does: 'set', value: (now) => t.binaryExpression(node.operator === '++' ? '+' : '-', now, t.numericLiteral(1)) });
    if (t.isUnaryExpression(node, { operator: 'delete' })) return at(node.argument, { does: 'delete' });
    if (!isCall(node)) return null;
    const callee = unwrap(node.callee as t.Expression);
    if (!isMember(callee) || !t.isExpression(callee.object)) return null;
    const method = memberKey(callee) ?? '';
    if (t.isIdentifier(callee.object, { name: 'Object' }) && method === 'assign' && t.isExpression(node.arguments[0])) {
      const sources = node.arguments.slice(1).map((a) => t.spreadElement((t.isSpreadElement(a) ? a.argument : a) as t.Expression));
      return { node, object: node.arguments[0], keys: [], change: { does: 'set', value: (now) => t.objectExpression([t.spreadElement(now), ...sources]) } };
    }
    if (LIST_CHANGES.has(method) || ['add', 'set', 'delete', 'clear'].includes(method)) return { node, object: callee.object, keys: [], change: { does: 'call', method, args: node.arguments } };
    return null;
  }

  /** Puts changes of one entry that stand right after each other into one: each write gives the entry a new copy. */
  private group(list: t.Statement[], scope: Scope): void {
    const changeOf = (x: t.Statement | undefined): { w: Written; root: string } | null => {
      const w = t.isExpressionStatement(x) ? this.written(unwrap(x.expression)) : null;
      const root = w && rootOf(w.object);
      return w && root && !w.node.extra?.grouped && !this.isBox(w.object) && declaringScope(scope, root) && !this.known.kind(root) ? { w, root } : null;
    };
    for (let i = 0; i < list.length; i++) {
      const first = changeOf(list[i]);
      if (!first) continue;
      const run = [first.w];
      while (changeOf(list[i + run.length])?.root === first.root) run.push(changeOf(list[i + run.length])!.w);
      if (run.length < 2) continue;
      const together = t.sequenceExpression(run.map((w) => w.node as t.Expression));
      this.grouped.set(together, { changes: run, statements: list.slice(i, i + run.length) });
      run.forEach((w) => this.inGroup.add(w.node));
      list.splice(i, run.length, standsAt(t.expressionStatement(together), list[i]));
    }
  }

  private ungroup(x: t.Statement): t.Statement[] {
    const run = t.isExpressionStatement(x) ? this.grouped.get(x.expression) : undefined;
    if (!run) return [x];
    run.changes.forEach((w) => this.inGroup.delete(w.node));
    return run.statements;
  }

  /** Writes the changes as one new value of their cell; false when they are left as they are. */
  private turn(node: t.Node, changes: Written[], place: Place): boolean {
    const { scope } = place;
    if (changes.some((c) => this.s.report.isLost(c.node))) return false;
    const lose = (why: string): false => {
      if (this.change) this.s.report.loseAll(this.s.report.code('shared-change'), why, changes[0]!.node);
      return false;
    };
    const parts: Part[] = [];
    for (const c of changes) {
      const o = this.origin(c.object, scope);
      if (o.is === 'unclear') return lose('This changes an object that may be part of the state, and which part cannot be told; write the new value to the state it belongs to.');
      // a copied list is nobody's: changing it changes no state
      if (o.is === 'own' || o.copied || !this.changesThis(c, o)) return false;
      parts.push(o);
    }
    const found = changes.length === 1 ? this.nameFound(changes[0]!, parts) : null;
    const [first] = parts;
    if (!first) return false;
    const cell = this.s.table.cells.get(first.cell);
    if (this.s.table.isInElement(first.cell, first.hops)) return false;
    if (!cell || cell.kind !== 'cell' || cell.write.by !== 'cell') return lose(`This changes an object of ${first.cell} from inside, and that belongs to someone else, who would see the change; ask for the new value instead.`);
    if (!cell.deep) return lose(`This changes ${first.cell} from inside, which ${this.s.report.framework} does not notice by itself.`);
    parts.forEach((p, i) => this.note({ cell: p.cell, object: [...p.hops], keys: changes[i]!.keys, at: changes[i]!.node }));
    if (!this.idle.has(node)) return lose('What this change gives is used again; take the change and the use apart.');
    // every change is made in one copy of the innermost entry they share
    const depth = first.hops.findLastIndex((h) => typeof h !== 'string') + 1;
    const base = first.hops.slice(0, depth);
    const inner = parts.map((p) => p.hops.slice(depth).filter((h): h is string => typeof h === 'string'));
    const why = this.stale(base, changes, scope, found) ?? this.apart(changes, parts, inner, depth, first.cell);
    if (why) return lose(why);
    if (!this.change) return false;
    const names = new Set([...this.s.table.taken, ...allNames(...changes.map((c) => c.node)), ...(found ? [found.name] : [])]);
    const written = this.build(latestOf(first.cell), base, this.shapeAt({ ...first, hops: [] }), names, (start, shapes) => {
      let value = start;
      for (const [i, c] of changes.entries()) {
        const out = changeInside(value, [...inner[i]!, ...c.keys], c.change, shapes);
        if ('why' in out) return out;
        value = out.value;
      }
      return { value };
    });
    if ('why' in written) return lose(written.why);
    changes.forEach((c) => this.s.report.took(c.node, ...chain(c.node)));
    const write = standsAt(writeCell(first.cell, written.value), changes[0]!.node);
    // `list.find(…).done = true`: the entry is looked up once, before the write
    place.replace(found ? standsAt(t.callExpression(t.arrowFunctionExpression([t.identifier(found.name)], write), [changes[0]!.object]), write) : write);
    return true;
  }

  /** Gives an entry that is changed right where it is found a name of its own. */
  private nameFound(c: Written, parts: Part[]): Binding | null {
    const [p] = parts;
    const last = p?.hops.at(-1);
    if (!p || last === undefined || typeof last === 'string' || last.name || p.hops.filter((h) => typeof h !== 'string' && !h.name).length !== 1) return null;
    const binding: Binding = { name: freshName('found', new Set([...this.s.table.taken, ...allNames(c.node)])), origin: OWN, fn: this.fn, loops: this.loops, order: this.order };
    parts[0] = { ...p, hops: [...p.hops.slice(0, -1), { name: binding, under: [] }] };
    return binding;
  }

  /** Whether the method changes what it is called on, as far as its kind is known. */
  private changesThis(c: Written, o: Part): boolean {
    if (c.change.does !== 'call') return true;
    const { method } = c.change;
    const shape = this.shapeAt(o);
    if (!method) return true;
    if (LIST_CHANGES.has(method)) return only(shape, 'list', 'unknown', 'nothing');
    return only(shape, 'set', 'map', 'unknown', 'nothing');
  }

  /** Why the names in this change may no longer hold what they stand for; null when they do. */
  private stale(base: Hop[], changes: Written[], scope: Scope, found: Binding | null): string | null {
    const names = new Set<Binding>();
    for (const e of base) {
      if (typeof e === 'string') continue;
      if (!e.name) return 'Which entry of the list this changes is not held by a name; put it in a constant first.';
      names.add(e.name);
    }
    const root = rootBinding(changes[0]!, scope, this.known);
    if (root) names.add(root);
    for (const b of names) {
      if (b === found) continue;
      // a name of the view belongs to the handler that uses it
      if (b.fn === null ? this.fns.length > 1 : b.fn !== this.fn) return `${b.name} is changed in a function that runs later or more than once, when the list may hold another copy of it; change it where it is found.`;
      if (b.loops !== this.loops) return `${b.name} is changed again and again in a loop; work out the new value first and write it once.`;
      if (this.awaits.some((a) => a.fn === this.fn && (b.fn === null || a.order > b.order))) return `${b.name} is changed after an await, when the list may hold another copy of it; find it again after the await.`;
      const { origin } = b;
      const byPlace = origin.is === 'part' && !origin.hops.some((h) => typeof h !== 'string');
      if (byPlace && this.writes.some((w) => w.cell === origin.cell && w.piece === this.piece && w.order > b.order)) return `${origin.cell} is written between here and the place where ${b.name} was taken from it; read ${b.name} again first.`;
    }
    return null;
  }

  /** Why several changes of one entry cannot be made at once; null when they can. */
  private apart(changes: Written[], parts: Part[], inner: string[][], depth: number, cell: string): string | null {
    if (parts.some((p, i) => p.hops.length - depth !== inner[i]!.length)) return 'Several entries inside one another are changed here one after the other; write the changed value in one go.';
    const root = rootOf(changes[0]!.object);
    const changed = new Set<string>();
    for (const [i, c] of changes.entries()) {
      if (i && root && this.readsBack(c, root, changed, cell)) return 'A change here is worked out from a value changed right before it; work both out first.';
      changed.add([...inner[i]!, ...c.keys][0] ?? ANY);
    }
    return null;
  }

  /** Whether a change is worked out from what the ones before it changed. */
  private readsBack(c: Written, root: string, changed: ReadonlySet<string>, cell: string): boolean {
    const values: t.Node[] = t.isAssignmentExpression(c.node) ? [c.node.right] : isCall(c.node) ? c.node.arguments : [];
    return values.some((v) => {
      const free = freeNames(v);
      if ([...free].some((n) => n === cell || ['derived', 'function'].includes(this.known.kind(n) ?? ''))) return true;
      let back = false;
      let members = 0;
      let names = 0;
      t.traverseFast(v, (n) => {
        if (t.isIdentifier(n, { name: root })) names++;
        if (!isMember(n) || !t.isIdentifier(n.object, { name: root })) return;
        members++;
        const key = memberKey(n);
        back ||= key === null || changed.has(key) || changed.has(ANY);
      });
      return back || names > members;
    });
  }

  /** `base` with the change made at the end of `hops`. */
  private build(base: t.Expression, hops: Hop[], shape: Shape, taken: Set<string>, last: Last, locals = new Map<string, Shape>()): Built {
    const shapes = { of: (node: t.Node): Shape => this.s.shapes.of(node, locals) };
    const [hop, ...rest] = hops;
    if (hop === undefined) return last(base, shapes);
    if (typeof hop === 'string') {
      let failed: { why: string } | null = null;
      const inner = this.s.shapes.member(shape, hop);
      const out = changeInside(base, [hop], { does: 'set', value: (now) => {
        const next = this.build(now, rest, inner, taken, last, locals);
        if ('why' in next) failed = next;
        return 'why' in next ? now : next.value;
      } }, shapes);
      return failed ?? out;
    }
    if (!only(shape, 'list', 'nothing')) return { why: 'An entry of a value is changed here, and it cannot be told whether the value is a list; give the state a type.' };
    const kept = freshName('kept', taken);
    taken.add(kept);
    const here = new Map([...locals, [kept, itemOf(shape)] as const]);
    const inner = this.build(t.identifier(kept), rest, itemOf(shape), taken, last, here);
    if ('why' in inner) return inner;
    const same = hop.under.reduce<t.Expression>((o, k) => member(o, k), t.identifier(kept));
    const is = t.binaryExpression('===', same, t.identifier(hop.name!.name));
    const map = t.arrowFunctionExpression([t.identifier(kept)], t.conditionalExpression(is, inner.value, t.identifier(kept)));
    return { value: t.callExpression(t.memberExpression(copy(base), t.identifier('map')), [map]) };
  }

  private note(change: InPlace): void {
    this.done.push({ ...change, order: this.order, piece: this.piece, fn: this.fn });
  }

  // What must hold for the form to show the same.

  private check(): void {
    const { report, table } = this.s;
    const told = new Set<string>();
    for (const d of this.done) {
      const { cell, object } = d;
      const lose = (why: string): void => report.loseAll(report.code('shared-change'), why, d.at);
      for (const l of this.links) {
        const owner = table.kinds.get(l.part.cell) === 'prop' ? 'the parent' : l.part.cell;
        if (l.holder === cell && leads(l.at, object) && !(l.part.copied && l.at.length === object.length)) lose(`${cell} was given an object that ${owner} has too, so changing it from inside changes both; give ${cell} a copy, or write a new value.`);
        else if (l.holder !== cell && shows(l.part, cell, object)) lose(`${l.holder} may hold the object that changes here, and would show the change in ${report.framework}; in the form it keeps the old one. Keep its key there, not the object.`);
      }
      for (const r of this.reads) {
        if (r.piece !== d.piece || r.binding.origin.is !== 'part' || !shows(r.binding.origin, cell, object)) continue;
        // another member of the object is the same one before and after
        if (apart([...r.binding.origin.hops, ...r.path], [...object, ...(d.keys ?? [])])) continue;
        const inside = r.fn !== d.fn && !this.around(r.fn, d.fn);
        if (r.order > d.order || (inside && !this.eachCall.has(r.fn!))) lose(`${r.binding.name} is read again after this change. In ${report.framework} it is the changed object, in the form the one from before; read it from ${cell} again.`);
      }
      if (this.keptOutside.some((part) => shows(part, cell, object))) {
        lose(`A composable or a context was given this object of ${cell} once, as it was, and in ${report.framework} it sees the change that is made inside it here; give it something it can read anew, or write a new value.`);
      }
      const given = !told.has(cell) && this.handedOn.some((h) => shows(h.part, cell, object));
      if (given) told.add(cell);
      if (given) report.trust(report.code('changed-copy'), `${cell} is given a changed copy where ${report.framework} changes the object itself. Someone outside the component was given that object; they are taken not to wait for the change.`, d.at);
      const from = this.unclearLinks.get(cell);
      if (from) report.trust(report.code('changed-copy'), `${cell} starts from what a function gave, which is taken to be a value of its own; it is changed from inside later.`, from);
    }
  }

  private around(outer: t.Node | null, inner: t.Node | null): boolean {
    if (outer === null) return true;
    let found = false;
    if (inner) t.traverseFast(outer, (n) => void (found ||= n === inner));
    return found;
  }
}

type Built = { value: t.Expression } | { why: string };
type Last = (base: t.Expression, shapes: { of(node: t.Node): Shape }) => Built;

/** The local name a change goes through (`item` in `item.tags.push(x)`). */
function rootBinding(c: Written, scope: Scope, k: Known): Binding | null {
  const root = rootOf(c.object);
  return root ? k.binding(root, scope) : null;
}

/** The names of a pattern, each with the part of the value it takes. */
function* taken(pattern: t.Node | null, origin: Origin, of: (node: t.Node) => Origin): Generator<[string, Origin]> {
  if (!pattern) return;
  if (t.isIdentifier(pattern)) yield [pattern.name, origin];
  else if (t.isRestElement(pattern)) yield* taken(pattern.argument, origin, of);
  else if (t.isAssignmentPattern(pattern)) yield* taken(pattern.left, either([origin, of(pattern.right)]), of);
  else if (t.isObjectPattern(pattern)) for (const p of pattern.properties) yield* taken(t.isRestElement(p) ? p.argument : p.value, t.isRestElement(p) ? othersOf(origin) : memberOfOrigin(origin, keyOf(p)), of);
  else if (t.isArrayPattern(pattern)) for (const e of pattern.elements) yield* taken(t.isRestElement(e) ? e.argument : e, t.isRestElement(e) ? (origin.is === 'part' ? { ...origin, copied: true } : origin) : entryOf(origin), of);
}

function add<K, V>(into: Map<K, V[]>, key: K, value: V): void {
  const known = into.get(key);
  if (known) known.push(value);
  else into.set(key, [value]);
}

function rootNode(node: t.Node): t.Identifier | null {
  const n = unwrap(node);
  return t.isIdentifier(n) ? n : isMember(n) ? rootNode(n.object) : null;
}

function rootOf(node: t.Node): string | null {
  return rootNode(node)?.name ?? null;
}

/** Whether two places in a value lie in different members of one object. */
function apart(a: Hop[], b: Hop[]): boolean {
  const at = a.findIndex((h, i) => typeof h === 'string' && typeof b[i] === 'string' && h !== b[i]);
  return at >= 0 && a[at] !== ANY && b[at] !== ANY;
}

function* chainIn(node: t.Node): Generator<t.Node> {
  yield node;
  const n = unwrap(node);
  if (n !== node) yield n;
  if (isMember(n)) {
    yield n.property;
    yield* chainIn(n.object);
  }
}

/** The names and members a change is written on, which the written value has no copy of. */
function chain(node: t.Node): t.Node[] {
  if (t.isAssignmentExpression(node)) return [...chainIn(node.left)];
  if (t.isUpdateExpression(node) || t.isUnaryExpression(node)) return [...chainIn(node.argument)];
  if (isCall(node)) return [...chainIn(node.callee), ...(node.arguments[0] ? [...chainIn(node.arguments[0])] : [])];
  return [];
}

/** Whether a function's body changes what it was given under this name. */
function changesName(body: t.Node, name: string): boolean {
  let found = false;
  t.traverseFast(body, (n) => {
    const target = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) || t.isUnaryExpression(n, { operator: 'delete' }) ? n.argument : null;
    if (target && isMember(unwrap(target)) && rootOf(target) === name) found = true;
    if (isCall(n) && isMember(n.callee) && LIST_CHANGES.has(memberKey(n.callee) ?? '') && rootOf(n.callee.object) === name) found = true;
  });
  return found;
}

export function placeOf(node: t.Node): string {
  return `${node.start ?? -1} ${node.end ?? -1}`;
}

const hopText = (h: Hop): string => (typeof h === 'string' ? h : `[${h.name?.name ?? ''}]`);

function originText(o: Origin): string {
  if (o.is === 'part') return `${o.cell}.${o.hops.map(hopText).join('.')}${o.copied ? '~' : ''}`;
  return o.is === 'own' ? `own(${o.holds.map((h) => `${h.at.map(hopText).join('.')}:${originText(h.part)}`).join()})` : o.is;
}

function describe(map: Map<string, Origin[] | Origin[][]>): string {
  return [...map].map(([k, v]) => `${k}=${v.map((x) => (Array.isArray(x) ? x.map(originText).join() : originText(x))).join('|')}`).join(';');
}
