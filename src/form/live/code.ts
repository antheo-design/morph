import * as t from '@babel/types';
import { latestOf, writeCell } from '../names.js';
import { allNames, copy, freshName, renameInner } from '../rename.js';
import { inScope, NO_SCOPE, unwrap, type Scope } from '../scope.js';
import { walkCode, type Place as Spot } from '../walk.js';
import { type Change, changeInside, DATE_CHANGES, LIST_CHANGES } from './changes.js';
import { spreadIdle } from './idle.js';
import { boxOf, isSetAt, memberSetter, type Cell, type Key, type Meaning } from './meaning.js';
import { placeOf, type InPlace } from './shared.js';
import type { Shapes } from './shapes.js';
import type { LiveSite } from './site.js';
import { id, isCall, isMember, isStill, isUndefined, member, memberKey, property, standsAt, unread } from './tree.js';

/** Where a name is looked up. A template of Vue sees through refs held at the top level; a script does not. */
export type World = 'script' | 'template';

export interface Names {
  meaning(name: string, world: World): Meaning | null;
  /** every name the component or its file uses in the form, which inner locals must stay clear of */
  taken: ReadonlySet<string>;
}

export interface Rewriting {
  world: World;
  /** names declared around the piece, by a list or slot of the template, and what they stand for */
  locals?: ReadonlyMap<string, Meaning>;
  /** nobody reads what the piece gives back (a handler, a statement) */
  unused?: boolean;
}

export type Target = Extract<Meaning, { is: 'place' }>;

/**
 * Rewrites code of a framework whose state is read as it is at that moment into the form's vocabulary: a read of a cell is
 * its name, a write `$write(open, false)`, and a change inside a value (`list.push(x)`) a write of a new list. What a name
 * means comes from the component's own table (meaning.ts); what has no exact equal is reported where it stands. What only
 * one framework has is in the class its reader makes of this one.
 */
export abstract class LiveCode {
  /** the slots code asks for, with the first place of each */
  readonly slots = new Map<string, t.Node>();

  /** the changes made inside a cell's value, by the place of the write that stands for each (shared.ts) */
  readonly inPlace = new Map<string, InPlace>();

  constructor(
    protected readonly names: Names,
    protected readonly report: LiveSite['report'],
    protected readonly shapes: Shapes,
  ) {}

  /** The prop a slot asked for by name is. */
  protected abstract slotProp(slot: string): string;

  /** What only this framework has, tried before anything else; null leaves the node to the rest. */
  protected special(_node: t.Node, _place: Spot, _unused: boolean, _how: Rewriting): t.Node | null {
    return null;
  }

  /** The name one of the gathered attributes has in the form. */
  protected restKey(key: string): string {
    return key;
  }

  /** A name nothing is known of: one of the file or of the page. */
  protected unknown(_node: t.Identifier, _how: Rewriting): void {}

  /** The value a bare name stands for. */
  protected valueOf(m: Meaning, at: t.Node): t.Expression | null {
    return this.read(m, at);
  }

  /** The code and sentence for a name that has no value here; null when that was said already. */
  protected refusal(m: Meaning, name: string): [string, string] | null {
    return m.is === 'object' ? [this.report.code('object-value'), `${name} is used here as one object, and a member of it has no value in the form.`] : null;
  }

  /** Rewrites a piece in place (what it is given must be the reader's to change) and gives back what stands there now. */
  rewrite<N extends t.Node>(node: N, how: Rewriting): N {
    return this.inside(this.stepAside(node), NO_SCOPE, how, how.unused ?? false);
  }

  /** What an expression stands for, when it is a name or a chain of members the component knows. */
  meaning(node: t.Node, how: Rewriting, scope: Scope = NO_SCOPE): Meaning | null {
    const n = unwrap(node);
    if (t.isIdentifier(n)) return inScope(scope, n.name) ? null : this.lookup(n.name, how);
    if (!isMember(n)) return null;
    const object = this.meaning(n.object, how, scope);
    if (!object) return null;
    const key = memberKey(n);
    switch (object.is) {
      case 'ref':
        return key === 'value' ? placeIn(object) : null;
      case 'place':
        return key === null && t.isPrivateName(n.property) ? null : { ...object, path: [...object.path, key ?? (n.property as t.Expression)] };
      case 'object':
        return key === null ? null : (object.members.get(key) ?? null);
      case 'slots':
        return key === null ? null : { is: 'slot', prop: this.slotProp(key) };
      default:
        return null;
    }
  }

  /** The value a meaning has, as code of the form; null when it cannot be a value. */
  read(m: Meaning, at: t.Node): t.Expression | null {
    switch (m.is) {
      case 'plain':
        return id(m.name, at);
      case 'value':
        return standsAt(copy(m.value), at);
      case 'stop':
        return standsAt(t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(t.assignmentExpression('=', member(id(m.box), 'current') as t.MemberExpression, t.booleanLiteral(true)))])), at);
      case 'place': {
        const base = m.cell.kind === 'element' || m.cell.kind === 'box' ? member(standsAt(boxOf(m.cell), at), 'current') : id(m.cell.name, at);
        const maybe = maybeMissing(at, m.path);
        return standsAt(m.path.reduce<t.Expression>((o, k, i) => step(o, k, maybe[i]!), base), at);
      }
      case 'object': {
        const members: (t.ObjectProperty | t.SpreadElement)[] = [];
        for (const [key, inner] of m.members) {
          const value = this.read(inner, at);
          if (!value) return null;
          members.push(key.startsWith('...') ? t.spreadElement(value) : property(key, value));
        }
        return standsAt(t.objectExpression(members), at);
      }
      case 'attrs':
        return id(m.name, at);
      case 'slot':
        if (!this.slots.has(m.prop)) this.slots.set(m.prop, at);
        return id(m.prop, at);
      default:
        return null;
    }
  }

  /** `node = value`, as the form writes it; used by the reader itself where Vue writes for the author (`v-model`). */
  assign(target: t.Expression, value: t.Expression, how: Rewriting): t.Expression | null {
    const m = this.meaning(target, how);
    if (m?.is === 'place' && m.cell.kind !== 'element' && m.cell.kind !== 'box') return this.write(m, () => value, target, NO_SCOPE, how, true);
    const left = this.rewrite(copy(target), how);
    return t.isIdentifier(left) || t.isMemberExpression(left) ? t.assignmentExpression('=', left, value) : null;
  }

  /** Gives inner locals that share a name with something of the component another one, before anything is put in their reach. */
  protected stepAside<N extends t.Node>(node: N): N {
    const declared = new Set<string>();
    walkCode(node, { name: (n, place) => void (place.role === 'declare' && inScope(place.scope, n.name) && declared.add(n.name)) });
    for (const name of declared) {
      if (this.names.taken.has(name)) renameInner(node, name, freshName(name, new Set([...allNames(node), ...this.names.taken])));
    }
    return node;
  }

  protected lookup(name: string, how: Rewriting): Meaning | null {
    return how.locals?.get(name) ?? this.names.meaning(name, how.world);
  }

  protected inside<N extends t.Node>(root: N, scope: Scope, how: Rewriting, unused: boolean): N {
    const idle = new WeakSet<t.Node>();
    if (unused) idle.add(root);
    return walkCode(
      root,
      {
        enter: (node, place) => {
          spreadIdle(node, idle);
          // what is in a change, a call or a member that was refused has been read already
          const refused = (): boolean => (t.isAssignmentExpression(node) || t.isUpdateExpression(node) || isCall(node) || isMember(node)) && this.report.isLost(node);
          const next = this.turn(node, place, idle.has(node), how) ?? (refused() ? id('undefined', node) : null);
          if (next && next !== node) place.replace(next);
        },
        name: (node, place) => {
          if (place.role === 'declare' || inScope(place.scope, node.name) || !t.isIdentifier(node)) return;
          this.name(node, place, how);
        },
      },
      scope,
    );
  }

  /** What another node stands for in the form, when it is not what is written; null leaves it to the walk. */
  protected turn(node: t.Node, place: Spot, unused: boolean, how: Rewriting): t.Node | null {
    const { scope } = place;
    const own = this.special(node, place, unused, how);
    if (own) return own;
    if (t.isAssignmentExpression(node)) return this.assignment(node, scope, unused, how);
    if (t.isUpdateExpression(node)) {
      const target = this.state(node.argument, how, scope);
      if (!target) return null;
      this.tookChain(node.argument);
      const step = (now: t.Expression): t.Expression => t.binaryExpression(node.operator === '++' ? '+' : '-', now, t.numericLiteral(1));
      const written = this.write(target, step, node, scope, how, unused);
      if (unused || node.prefix || !written) return written;
      // `x++` gives the value before: the written one, one step back
      const last = t.isSequenceExpression(written) ? written.expressions.at(-1)! : written;
      const back = t.binaryExpression(node.operator === '++' ? '-' : '+', last, t.numericLiteral(1));
      return standsAt(t.sequenceExpression([...(t.isSequenceExpression(written) ? written.expressions.slice(0, -1) : []), back]), node);
    }
    if (t.isUnaryExpression(node, { operator: 'delete' })) {
      const target = this.state(node.argument, how, scope);
      if (!target || !target.path.length) return null;
      this.tookChain(node.argument);
      return this.change(target, { does: 'delete' }, node, scope, how, unused);
    }
    if (isCall(node)) return this.call(node, scope, unused, how);
    if (isMember(node)) return this.readMember(node, scope, how);
    if (t.isVariableDeclarator(node) && node.init && t.isPattern(node.id)) {
      // `const { a } = props` inside a function: the members it takes, as they are now
      const m = this.meaning(node.init, how, scope);
      if (m?.is === 'object') {
        const value = this.read(m, node.init);
        if (value) {
          this.tookChain(node.init);
          node.init = this.onlyTaken(node.id, value);
        }
      }
    }
    return null;
  }

  /** Leaves out of `{ a, b, c }` what the pattern beside it does not take. */
  onlyTaken(pattern: t.Node, value: t.Expression): t.Expression {
    if (!t.isObjectPattern(pattern) || !t.isObjectExpression(value) || pattern.properties.some((p) => t.isRestElement(p) || p.computed)) return value;
    const keys = new Set(pattern.properties.map((p) => (t.isObjectProperty(p) ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '') : '')));
    value.properties = value.properties.filter((p) => t.isObjectProperty(p) && keys.has(t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : ''));
    return value;
  }

  protected readMember(node: t.MemberExpression | t.OptionalMemberExpression, scope: Scope, how: Rewriting): t.Expression | null {
    const object = this.meaning(node.object, how, scope);
    if (!object) return null;
    const key = memberKey(node);
    if (object.is === 'attrs') {
      if (key === null) return null;
      this.tookChain(node);
      return standsAt(member(id(object.name, node.object), this.restKey(key), node.optional === true), node);
    }
    if (object.is === 'place') return null;
    const m = this.meaning(node, how, scope);
    if (!m) {
      if (object.is === 'object') {
        const what = key === null ? `${object.what} is read by a name worked out while it runs` : `${object.what} has no member called ${key}`;
        this.report.loseAll(this.report.code('unknown-member'), `${what}, so what it reads cannot be told.`, node);
      }
      return null;
    }
    if (m.is === 'lost' && key !== null) return unread(key, node);
    const value = this.read(m, node);
    if (value) this.tookChain(node);
    return value;
  }

  protected name(node: t.Identifier, place: Spot, how: Rewriting): void {
    const m = this.lookup(node.name, how);
    if (!m) {
      this.unknown(node, how);
      return;
    }
    if (m.is === 'lost') return void place.replace(unread(node.name, node));
    const value = m.is === 'object' && m.whole && isAsked(place) ? id(m.whole, node) : this.valueOf(m, node);
    if (value) {
      this.report.took(node);
      if (t.isIdentifier(value) && value.name === node.name) return;
      if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
      place.replace(value);
      return;
    }
    const refused = this.refusal(m, node.name);
    if (refused) this.report.loseAll(...refused, node);
  }

  protected assignment(node: t.AssignmentExpression, scope: Scope, unused: boolean, how: Rewriting): t.Expression | null {
    const left = unwrap(node.left);
    if (t.isPattern(left)) return this.takeApart(node, left, scope, unused, how);
    const target = this.state(left, how, scope);
    if (!target) return null;
    this.tookChain(left);
    const right = (): t.Expression => this.inside(node.right, scope, how, false);
    if (node.operator === '=') return this.write(target, right, node, scope, how, unused);
    const operator = node.operator.slice(0, -1);
    if (operator === '&&' || operator === '||' || operator === '??') {
      // the write happens only when the value there now calls for it
      const now = this.now(target, scope, how);
      const written = this.write(target, right, node, scope, how, unused);
      return written && standsAt(t.logicalExpression(operator, now, written), node);
    }
    return this.write(target, (now) => t.binaryExpression(operator as t.BinaryExpression['operator'], now, right()), node, scope, how, unused);
  }

  /** `[a.value, b.value] = [b.value, a.value]`: the values first, then each write. */
  protected takeApart(node: t.AssignmentExpression, pattern: t.Node, scope: Scope, unused: boolean, how: Rewriting): t.Expression | null {
    const writes: t.Expression[] = [];
    const params: t.Identifier[] = [];
    const taken = new Set([...this.names.taken, ...allNames(node)]);
    let any = false;
    const visit = (n: t.Node, put: (to: t.Identifier) => void): void => {
      const inner = unwrap(n);
      if (t.isObjectPattern(inner)) inner.properties.forEach((p) => (t.isRestElement(p) ? visit(p.argument, (to) => (p.argument = to)) : visit(p.value, (to) => ((p.value = to), (p.shorthand = false)))));
      else if (t.isArrayPattern(inner)) inner.elements.forEach((e, i) => e && (t.isRestElement(e) ? visit(e.argument, (to) => (e.argument = to)) : visit(e, (to) => (inner.elements[i] = to))));
      else if (t.isAssignmentPattern(inner)) visit(inner.left, (to) => (inner.left = to));
      else {
        const target = this.state(inner, how, scope);
        if (target) any = true;
        const next = freshName('next', taken);
        taken.add(next);
        params.push(t.identifier(next));
        const value = t.identifier(next);
        const written = target ? this.write(target, () => value, inner, scope, how, true) : t.assignmentExpression('=', this.inside(copy(inner), scope, how, false) as t.LVal, value);
        if (target) this.tookChain(inner);
        if (written) writes.push(written);
        put(t.identifier(next));
      }
    };
    const work = copy(pattern);
    visit(work, () => undefined);
    if (!any) return null;
    if (!unused) {
      this.report.loseAll(this.report.code('pattern-write'), 'Several states are written by one pattern whose value is used again; write them one by one.', node);
      return null;
    }
    this.report.took(node);
    this.report.leftOut(pattern);
    const right = this.inside(node.right, scope, how, false);
    return standsAt(t.callExpression(t.arrowFunctionExpression([work as t.ObjectPattern], t.blockStatement(writes.map((w) => t.expressionStatement(w)))), [right]), node);
  }

  /** The place in reactive state an expression stands for; null when it is anything else, an element or a box too. */
  protected state(node: t.Node, how: Rewriting, scope: Scope): Target | null {
    const m = this.meaning(node, how, scope);
    if (m?.is === 'plain' && t.isExpression(node)) return null;
    if (m?.is !== 'place' || m.cell.kind === 'element' || m.cell.kind === 'box') return null;
    // an element kept in a ref is the page's own object: Vue does not follow what happens inside it
    return m.path.length > (m.cell.element ?? Infinity) ? null : m;
  }

  /** The value a place holds at this moment. */
  protected now(target: Target, scope: Scope, how: Rewriting): t.Expression {
    return this.keys(target, scope, how).reduce<t.Expression>((o, k) => member(o, k), current(target.cell));
  }

  protected keys(target: Target, scope: Scope, how: Rewriting): Key[] {
    return target.path.map((k) => (typeof k === 'string' ? k : this.inside(copy(k), scope, how, false)));
  }

  protected write(target: Target, value: (now: t.Expression) => t.Expression, at: t.Node, scope: Scope, how: Rewriting, unused: boolean): t.Expression | null {
    const { cell } = target;
    const { path } = target;
    if (isSetAt(cell, path)) return this.wrote(target, value(this.now(target, scope, how)), at, unused, path);
    if (path.length) return this.change(target, { does: 'set', value }, at, scope, how, unused);
    if (cell.write.by === 'nobody') {
      this.report.loseAll(this.report.code('write-refused'), `${cell.name} is written here, but ${cell.write.why}.`, at);
      return null;
    }
    const next = value(current(cell));
    return this.wrote(target, next, at, unused);
  }

  /** A change inside a value (`user.value.name = x`, `list.value.push(x)`): the cell is given a changed copy. */
  protected change(target: Target, change: Change, at: t.Node, scope: Scope, how: Rewriting, unused: boolean): t.Expression | null {
    const { cell } = target;
    if (!cell.deep || (cell.write.by !== 'cell' && cell.write.by !== 'call')) {
      const [code, message] =
        cell.kind === 'hook' || cell.kind === 'context'
          ? ['write-refused', `This changes something inside ${cell.name}, which a hook or a provider holds; let that give a function that changes it.`]
          : cell.write.by === 'giver'
          ? ['given-changed', `This changes ${cell.name} from inside, and whoever calls this hook holds it too; give it a new value to have it read.`]
          : cell.kind === 'prop'
          ? ['prop-changed', `This changes ${cell.name} from inside, and it belongs to someone else; the form cannot say that their value changes too.`]
          : ['silent-change', `This changes ${cell.name} from inside, which ${cell.kind === 'derived' ? 'is lost the next time it is worked out' : `${this.report.framework} does not notice by itself`}.`];
      this.report.loseAll(this.report.code(code!), message!, at);
      return null;
    }
    const keys = this.keys(target, scope, how);
    if (keys.some((k) => typeof k !== 'string' && !isStill(k))) {
      this.report.loseAll(this.report.code('change-key'), 'The place that changes is named by an expression that cannot be worked out twice; put it in a constant first.', at);
      return null;
    }
    const result = changeInside(current(cell), keys, change, this.shapes);
    if ('why' in result) {
      this.report.loseAll(this.report.code('change-unknown'), result.why, at);
      return null;
    }
    // these two give the new length, which the list has right after
    const length = change.does === 'call' && /^(?:push|unshift)$/.test(change.method);
    if (!unused && change.does === 'call' && !length) {
      this.report.loseAll(this.report.code('change-result'), `What ${change.method} gives back is used here, together with the change it makes; take them apart to have them read.`, at);
      return null;
    }
    const object = change.does === 'call' ? keys : keys.slice(0, -1);
    this.inPlace.set(placeOf(at), { cell: cell.name, object: object.map((k) => (typeof k === 'string' && !/^\d+$/.test(k) ? k : { name: null, under: [] })), ...(change.does === 'set' && typeof keys.at(-1) === 'string' ? { keys: [keys.at(-1) as string] } : {}), at });
    return this.wrote({ ...target, path: [] }, result.value, at, unused, change.does === 'set' ? keys : length ? [...keys, 'length'] : null);
  }

  /** The write itself; where its value is read again, the value comes after it (`a = b.value = 1`). */
  protected wrote(target: Target, next: t.Expression, at: t.Node, unused: boolean, then: Key[] | null = []): t.Expression {
    const { cell } = target;
    // the assignment or call that stood here became the write
    this.report.took(at);
    const by = cell.write;
    const setter = by.by === 'call' ? id(by.name) : by.by === 'member' ? memberSetter(cell.name, by) : by.by === 'giver' ? by.setter() : null;
    const written = standsAt(setter ? t.callExpression(setter, [next]) : writeCell(cell.name, next), at);
    if (unused) return written;
    const plain = !then?.length && (t.isLiteral(next) || t.isIdentifier(next, { name: 'undefined' }));
    const value = then === null ? t.booleanLiteral(true) : plain ? copy(next) : then.reduce<t.Expression>((o, k) => member(o, copy(k)), current(cell));
    return standsAt(t.sequenceExpression([written, value]), at);
  }

  protected call(node: t.CallExpression | t.OptionalCallExpression, scope: Scope, unused: boolean, how: Rewriting): t.Expression | null {
    const callee = unwrap(node.callee as t.Expression);
    const args = (): t.CallExpression['arguments'] => node.arguments.map((a) => this.inside(a, scope, how, false));
    if (isMember(callee)) {
      if (t.isIdentifier(callee.object, { name: 'Object' }) && !inScope(scope, 'Object') && memberKey(callee) === 'assign') {
        const target = node.arguments[0] ? this.state(node.arguments[0], how, scope) : null;
        if (target) {
          this.report.leftOut(callee);
          this.tookChain(node.arguments[0]!);
          const sources = args().slice(1);
          return this.write({ ...target }, (now) => t.objectExpression([now, ...sources.map((s) => (t.isSpreadElement(s) ? s.argument : (s as t.Expression)))].map((s) => t.spreadElement(s))), node, scope, how, unused);
        }
      }
      const target = this.state(callee.object, how, scope);
      const method = memberKey(callee);
      if (target && method !== null && this.changes(method, target, node, scope, how)) {
        this.tookChain(callee);
        return this.change(target, { does: 'call', method, args: args() }, node, scope, how, unused);
      }
    }
    return null;
  }

  /** Whether calling this method changes the value it is called on. */
  protected changes(method: string, target: Target, node: t.Node, scope: Scope, how: Rewriting): boolean {
    const kind = this.shapes.of(this.now(target, scope, how)).is;
    if (kind === 'list') return LIST_CHANGES.has(method);
    if (kind === 'set') return method === 'add' || method === 'delete' || method === 'clear';
    if (kind === 'map') return method === 'set' || method === 'delete' || method === 'clear';
    if ((kind === 'other' || kind === 'unknown') && target.cell.kind === 'cell' && DATE_CHANGES.test(method)) {
      this.report.loseAll(this.report.code('silent-change'), `${method}() changes the date in ${target.cell.name} from inside, which the framework does not notice; what the page shows then depends on what else changes. Give ${target.cell.name} a new date.`, node);
      return false;
    }
    if (kind === 'unknown' && ['add', 'set', 'delete', 'clear'].includes(method)) {
      this.report.lose(this.report.code('change-unknown'), `${method}() may change ${target.cell.name} from inside, and what that is cannot be told here; give the state a type.`, node);
    }
    return kind === 'unknown' && LIST_CHANGES.has(method) && method !== 'fill';
  }

  /** Marks a chain of names and members as read; what stands in brackets is code of its own and is not covered. */
  tookChain(node: t.Node): void {
    this.report.took(node);
    if (isMember(node)) {
      this.report.took(node.property);
      this.tookChain(node.object);
    } else if (unwrap(node) !== node) this.tookChain((node as t.TSNonNullExpression).expression);
  }
}

/**
 * Which steps of a path were written with `?.`: `menu?.open.value` is the place `open` in `menu`, asked for only when
 * there is a menu. The path has every step of the chain but the `.value` of a ref, and more when the chain starts at a
 * name that was taken out of an object, so the two are laid side by side from their ends.
 */
function maybeMissing(chain: t.Node, path: readonly Key[]): boolean[] {
  const maybe = path.map(() => false);
  let i = path.length - 1;
  for (let n = unwrap(chain); isMember(n) && i >= 0; n = unwrap(n.object)) {
    const key = memberKey(n);
    const same = typeof path[i] === 'string' ? key === path[i] : key === null;
    if (same) maybe[i--] = n.optional === true;
    else if (key !== 'value') break;
  }
  return maybe;
}

/** One step further into a value. After a `?.` the rest of the chain is skipped with it, as in the code it comes from. */
function step(object: t.Expression, key: Key, maybe: boolean): t.Expression {
  const made = member(object, key, maybe || t.isOptionalMemberExpression(object));
  if (t.isOptionalMemberExpression(made)) made.optional = maybe;
  return made;
}

/** The place a ref holds: what `.value` reads. */
export function placeIn(ref: Extract<Meaning, { is: 'ref' }>): Target {
  return { is: 'place', cell: ref.cell, path: ref.path ?? [] };
}

/** `if (!context)`, `context === null`: whether an object is there, and nothing of what is in it. */
function isAsked({ parent, key }: Spot): boolean {
  if (t.isBinaryExpression(parent)) {
    const other = unwrap(key === 'left' ? parent.right : (parent.left as t.Expression));
    return /^[!=]==?$/.test(parent.operator) && (t.isNullLiteral(other) || isUndefined(other));
  }
  return t.isUnaryExpression(parent, { operator: '!' }) || ((t.isIfStatement(parent) || t.isConditionalExpression(parent)) && key === 'test') || (t.isLogicalExpression(parent, { operator: '&&' }) && key === 'left');
}

/** What a cell holds at this moment. The names of a form from Vue are read when the code gets there, so a value that is no cell of the component is simply named. */
function current(cell: Cell): t.Expression {
  return cell.kind === 'cell' ? latestOf(cell.name) : id(cell.name);
}
