import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Styles, StyleTree } from '../engine.js';
import { isCode, same } from '../native/values.js';
import { readStyle, type InlineItem } from '../read/inline.js';
import { keyOf, type Place } from '../read/place.js';
import { leavesOf, sameTree } from '../world.js';
import { depthOf, sidesOf, togetherBy, type Depths } from './compose.js';

/** `own.padding = 8`, in a statement of its own. */
export interface Write {
  assignment: t.AssignmentExpression;
  path: NodePath<t.ExpressionStatement>;
  key: string;
  binding: Binding;
  place: Place;
}

/** Statements right after each other that write to one style. */
export interface Run {
  writes: Write[];
}

/** Native entries by their names; null for one that has to go. */
export type Change = ReadonlyMap<string, StyleTree | null>;

/** What a style comes to, and what of it is lost, in words. */
export interface Worked {
  styles: Styles;
  messages: ReadonlySet<string>;
}

type Given = Map<string, StyleTree>;

/**
 * Styles that are put together line by line. What one line means depends on what is in the style already: a width of a
 * border shows with its style, and `padding` after `paddingLeft` takes its place, where React Native lets the side win.
 * So every line writes what changes between the whole style before it and after it.
 */
export class Later {
  private readonly runs = new Map<Binding, Run[]>();
  private readonly changes = new Map<Run, Change>();
  private readonly known = new Map<string, Worked>();
  private readonly numbers = new Map<Write, number>();
  private readonly timings = new Map<Run, { before: Run[]; maybe: Run[] }>();
  private depths: Depths = new Map();

  constructor(private readonly work: (items: InlineItem[], at: Write) => Worked) {}

  /** How closely the names of sides have to be written, which is only known when every file was read. */
  nameBy(depths: Depths): void {
    this.depths = depths;
    this.changes.clear();
  }

  /** The writes of a file, in the order they stand in. */
  read(writes: readonly Write[]): readonly Run[] {
    for (const write of writes) {
      this.numbers.set(write, this.numbers.size);
      const list = this.runs.get(write.binding) ?? [];
      const last = list.at(-1)?.writes.at(-1);
      if (last && last.path.inList && last.path.container === write.path.container && Number(last.path.key) + 1 === Number(write.path.key) && !mentions(write)) list.at(-1)?.writes.push(write);
      else list.push({ writes: [write] });
      this.runs.set(write.binding, list);
    }
    return [...this.runs.values()].flat();
  }

  /** What is lost by a run, each with the line that brings it. */
  lost(run: Run): { write: Write; message: string }[] {
    const known = this.before(run);
    const [first] = run.writes;
    if (!first) return [];
    const had = this.worked(known, first).messages;
    const after = [...this.worked([...known, run], first).messages].filter((message) => !had.has(message));
    return after.map((message) => ({ message, write: run.writes.find((_, i) => this.worked([...known, { writes: run.writes.slice(0, i + 1) }], first).messages.has(message)) ?? first }));
  }

  /** What each line of a run writes, or its last line for all of them where they need each other. */
  written(run: Run): { write: Write; change: Change }[] {
    const whole = this.change(run);
    const last = run.writes.at(-1);
    if (!last) return [];
    const known = this.before(run);
    const each: { write: Write; change: Change }[] = [];
    let object = this.object(known, last);
    for (const [i, write] of run.writes.entries()) {
      const change = changed(object, this.worked([...known, { writes: run.writes.slice(0, i + 1) }], write).styles, this.depths);
      object = put(object, change);
      each.push({ write, change });
    }
    const names = each.flatMap(({ change }) => [...change.keys()]);
    const isApart = new Set(names).size === names.length && names.length === whole.size && names.every((name) => whole.has(name));
    return isApart ? each : run.writes.map((write) => ({ write, change: write === last ? whole : new Map<string, null>() }));
  }

  /**
   * Whether a run comes to the same whatever is in the style by then: lines that only run at times may have been there,
   * and a value of an earlier line that is written once more has to be what it was.
   */
  holds(run: Run): boolean {
    const [at] = run.writes;
    if (!at) return true;
    const known = this.before(run);
    const change = this.change(run);
    if (this.isMoving(known, change, at.binding)) return false;
    return this.worlds(run).every((world) => {
      const object = this.object(world, at);
      // what is wrong without this run was said where it began
      const had = this.wrongIn(object, world, at);
      return [...this.wrongIn(put(object, change), [...world, run], at)].every((side) => had.has(side));
    });
  }

  /** The sides an object of React Native says otherwise than the style it stands for. */
  private wrongIn(object: Given, runs: readonly Run[], at: Write): Set<string> {
    const [drawn, wanted] = [sidesIn(object), valued(this.worked(runs, at).styles)];
    return new Set([...drawn.keys(), ...wanted.keys()].filter((side) => !alike(drawn.get(side), wanted.get(side))));
  }

  private change(run: Run): Change {
    const made = this.changes.get(run);
    if (made) return made;
    const [at] = run.writes;
    if (!at) return new Map();
    const known = this.before(run);
    const change = new Map(changed(this.object(known, at), this.worked([...known, run], at).styles, this.depths));
    // kept before others are asked for, which may ask for this one
    this.changes.set(run, change);
    // a side that is only there at times has to go as well
    const own = this.object(known, at);
    for (const world of this.worlds(run)) {
      const object = put(this.object(world, at), change);
      const wrong = this.wrongIn(object, [...world, run], at);
      for (const name of object.keys()) if (!change.has(name) && !own.has(name) && sidesOf(name).every((side) => wrong.has(side) && [...change.keys()].some((other) => depthOf(other) < depthOf(name) && sidesOf(other).includes(side)))) change.set(name, null);
    }
    return change;
  }

  /** The style as an object of React Native has it after some runs. */
  private object(runs: readonly Run[], at: Write): Given {
    const start = togetherBy(valued(this.worked([], at).styles), this.depths);
    return runs.reduce<Given>((object, run) => put(object, this.change(run)), start);
  }

  /** What the style comes to after some runs. It is asked for again when the source is not there any more. */
  private worked(runs: readonly Run[], at: Write): Worked {
    const key = [at, ...runs.flatMap(({ writes }) => writes)].map((write) => this.numbers.get(write)).join();
    let made = this.known.get(key);
    if (!made) this.known.set(key, (made = this.workOut(runs, at)));
    return made;
  }

  private workOut(runs: readonly Run[], at: Write): Worked {
    const entries = new Map<string, InlineItem[]>();
    const { init } = at.binding.path.node as t.VariableDeclarator;
    const started: Place = { ...at.place, scope: at.binding.path.scope };
    // a key keeps its place in an object when it is written again
    if (t.isObjectExpression(init)) for (const p of init.properties) if (t.isObjectProperty(p) && keyOf(p) !== null && t.isExpression(p.value)) entries.set(keyOf(p) ?? '', itemsOf(keyOf(p) ?? '', p.value, started));
    for (const { writes } of runs) for (const { key, assignment, place } of writes) entries.set(key, itemsOf(key, assignment.right, place));
    return this.work([...entries.values()].flat(), at);
  }

  private before(run: Run): Run[] {
    return this.others(run, 'before');
  }

  /** What may be in the style besides: all of the lines that only run at times, and each by itself. */
  private worlds(run: Run): Run[][] {
    const maybe = this.others(run, 'maybe');
    const known = this.before(run);
    const all = this.runs.get(run.writes[0]?.binding as Binding) ?? [];
    const place = (one: Run): number => all.indexOf(one) + (all.indexOf(one) > all.indexOf(run) ? 0 : -all.length);
    const world = (more: readonly Run[]): Run[] => [...known, ...more].sort((a, b) => place(a) - place(b));
    return [...(maybe.length > 1 ? [world(maybe)] : []), ...maybe.map((one) => world([one]))];
  }

  private others(run: Run, when: 'before' | 'maybe'): Run[] {
    const known = this.timings.get(run);
    if (known) return known[when];
    const made = { before: [] as Run[], maybe: [] as Run[] };
    this.timings.set(run, made);
    const [own] = run.writes;
    for (const other of (own && this.runs.get(own.binding)) ?? []) {
      const [first] = other.writes;
      const is = own && first && other !== run ? timing(first.path, own.path, own.binding) : 'never';
      if (is !== 'never') made[is].push(other);
    }
    return made[when];
  }

  /** Whether a change says a value of an earlier line again that may be another one by now. */
  private isMoving(known: readonly Run[], change: Change, binding: Binding): boolean {
    const { init } = binding.path.node as t.VariableDeclarator;
    const earlier: [t.Node, Binding['scope']][] = known.flatMap(({ writes }) => writes.map(({ assignment, path }): [t.Node, Binding['scope']] => [assignment.right, path.scope]));
    if (init) earlier.push([init, binding.scope]);
    const moving = new Set<string>();
    for (const [value, scope] of earlier) {
      t.traverseFast(value, (node) => {
        const isOther = t.isIdentifier(node) && scope.getBinding(node.name)?.constant === false;
        if (isOther || /^(?:Call|OptionalCall|New|Await|Yield|Assignment|Update)Expression$/.test(node.type)) moving.add(at(node));
      });
    }
    if (!moving.size) return false;
    let isSaid = false;
    for (const tree of change.values()) for (const value of tree ? leavesOf(tree) : []) if (isCode(value)) t.traverseFast(value.code, (node) => void (node.loc && moving.has(at(node)) && (isSaid = true)));
    return isSaid;
  }
}

const at = ({ type, loc }: t.Node): string => `${type} ${loc?.start.line}:${loc?.start.column}`;

const itemsOf = (key: string, value: t.Expression, place: Place): InlineItem[] => readStyle(t.objectExpression([t.objectProperty(t.stringLiteral(key), value)]), place);

/** Whether a line reads the style it writes to, which has to be done by then. */
function mentions({ assignment, binding }: Write): boolean {
  let does = false;
  t.traverseFast(assignment.right, (node) => void (t.isIdentifier(node, { name: binding.identifier.name }) && (does = true)));
  return does;
}

/** Whether one statement has run when another does: for sure, at times, or never. */
function timing(one: NodePath, other: NodePath, { scope }: Binding): 'before' | 'maybe' | 'never' {
  const around: NodePath[] = [];
  for (let up = other.parentPath; up && up.node !== scope.block; up = up.parentPath) around.push(up);
  const isBefore = (one.node.start ?? 0) < (other.node.start ?? 0);
  const comesBack = around.some((up) => up.isFunction() || (up.isLoop() && one.isDescendant(up)));
  if (!isBefore) return comesBack ? 'maybe' : 'never';
  const { parent } = one;
  // a function that has its name from the start may be called before the lines above it
  const isCalledLater = around.some((up) => up.isFunctionDeclaration() && !one.isDescendant(up));
  if (one.inList && !isCalledLater && (parent === scope.block || (t.isFunction(scope.block) && parent === scope.block.body) || around.some((up) => up.node === parent))) return 'before';
  const both = other.findParent((up) => one.isDescendant(up));
  return both?.isIfStatement() && !comesBack ? 'never' : 'maybe';
}

const alike = (a: StyleTree | undefined, b: StyleTree | undefined): boolean => (a && b ? sameTree(a, b, same) : a === b);

const valued = (styles: Styles): Given => new Map([...styles].filter(([, tree]) => !('value' in tree) || tree.value !== undefined));

function put(object: Given, change: Change): Given {
  const out = new Map(object);
  for (const [name, tree] of change) if (tree) out.set(name, tree); else out.delete(name);
  return out;
}

/** What an object of React Native says of each side: the closest name wins, wherever it stands. */
function sidesIn(object: Given): Given {
  const out: Given = new Map();
  for (const [name, tree] of [...object].sort(([a], [b]) => depthOf(a) - depthOf(b))) for (const side of sidesOf(name)) out.set(side, tree);
  return out;
}

/** What has to be written into an object so that it comes to `styles`. */
function changed(object: Given, styles: Styles, depths: Depths): Change {
  const [had, wanted] = [sidesIn(object), valued(styles)];
  const sides = new Set([...had.keys(), ...wanted.keys()].filter((side) => !alike(had.get(side), wanted.get(side))));
  // a name for more than one side goes as a whole when one of them does
  for (const name of object.keys()) if (sidesOf(name).some((side) => sides.has(side) && !wanted.has(side))) for (const side of sidesOf(name)) sides.add(side);
  const out = new Map<string, StyleTree | null>(togetherBy(new Map([...wanted].filter(([side]) => sides.has(side))), depths));
  for (const name of object.keys()) {
    if (out.has(name) || !sidesOf(name).some((side) => sides.has(side))) continue;
    const isUnder = sidesOf(name).every((side) => [...out].some(([other, tree]) => tree && depthOf(other) > depthOf(name) && sidesOf(other).includes(side)));
    if (!isUnder && sidesOf(name).every((side) => sides.has(side))) out.set(name, null);
  }
  return out;
}
