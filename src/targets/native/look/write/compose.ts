import * as t from '@babel/types';
import { same, type NativeValue } from '../native/values.js';
import { failsWithout } from '../there.js';
import { questionsAsked, sameTree, World, type Question, type Subject, type Tree } from '../world.js';
import type { Styles, StyleTree } from '../engine.js';

/** Some properties that hold together: one entry of a style sheet. */
export type Bag = Map<string, NativeValue>;

/** A style as a person would write it: what always holds, then what holds under a condition or for a choice. */
export type StylePart =
  | { kind: 'bag'; bag: Bag }
  /** `yes` when any of the questions is answered with yes */
  | { kind: 'when'; any: Question[]; yes: StylePart[]; no: StylePart[] }
  | { kind: 'pick'; subject: Subject; cases: [string, StylePart[]][]; rest: StylePart[] };

/**
 * What is put over a style while it holds, as people write it: `[styles.card, dark && styles.cardDark]`. A state of the
 * element comes last, because it changes what everything before it says.
 */
const LAYERS: readonly Question['kind'][] = ['dark', 'least', 'portrait', 'ios', 'rtl', 'still', 'state'];

/**
 * Groups properties by what they depend on. Within one layer no property is in two groups, so their order says nothing;
 * a later layer wins over the ones before it. A property that has a plain value which a condition replaces keeps it in
 * the base, with the other value after.
 */
export function compose(styles: Styles, certain: (name: string) => NativeValue | undefined): StylePart[] {
  return composed(styles, certain, false) ?? composed(styles, certain, true) ?? [];
}

interface Group {
  rank: number;
  trees: Map<string, StyleTree>;
  over: Question[];
  /** what has to stand before it: the same property says something else there, and this one wins */
  after: Set<Group>;
}

/** `isApart`: each property in groups of its own, for two that want the same two groups the other way round. */
function composed(styles: Styles, certain: (name: string) => NativeValue | undefined, isApart: boolean): StylePart[] | null {
  const base: Bag = new Map();
  const groups = new Map<string, Group>();
  let above: Group | undefined;
  const put = (over: Question[], name: string, tree: StyleTree): void => {
    const key = [...(isApart ? [name] : []), over.map((q) => q.key).join(), ...[...axesOf(tree)].sort()].join('\n');
    const [first] = over;
    let group = groups.get(key);
    if (group) group.trees.set(name, tree);
    else groups.set(key, (group = { rank: first ? LAYERS.indexOf(first.kind) + 1 + (first.kind === 'least' ? first.points / 1e5 : 0) : 0, trees: new Map([[name, tree]]), over, after: new Set() }));
    if (above && above !== group) above.after.add(group);
    above = group;
  };
  for (const [name, whole] of styles) {
    let tree = whole;
    above = undefined;
    for (let layer = topLayer(tree); layer; layer = topLayer(tree)) {
      put(layer.any, name, layer.over);
      tree = layer.rest;
    }
    if ('value' in tree) {
      if (tree.value !== undefined) base.set(name, tree.value);
      continue;
    }
    const always = certain(name);
    const leaves = valuesOf(tree);
    if (always !== undefined && ![...questionsAsked(tree).values()].some((q) => failsWithout(always, q)) && leaves.every((v) => v !== undefined) && leaves.some((v) => same(v, always))) {
      base.set(name, always);
      tree = without(tree, always);
    }
    put([], name, tree);
  }
  const out: StylePart[] = base.size ? [{ kind: 'bag', bag: base }] : [];
  const order = inOrder([...groups.values()].sort((a, b) => a.rank - b.rank || axisCount(a.trees) - axisCount(b.trees)));
  if (!order) return null;
  for (const { over, trees } of order) {
    const own = parts(trees);
    const [first, ...others] = own;
    const last = out.at(-1);
    if (!first) continue;
    if (over.length) out.push(joinedPart(over, own, []));
    else if (first.kind === 'bag' && last?.kind === 'bag') out.splice(-1, 1, { kind: 'bag', bag: new Map([...last.bag, ...first.bag]) }, ...others);
    else out.push(...own);
  }
  return out;
}

/** The groups with each after what it wins over, else as they are; null when that goes round in a circle. */
function inOrder(groups: readonly Group[]): Group[] | null {
  const out: Group[] = [];
  const left = new Set(groups);
  while (left.size) {
    const next = [...left].find(({ after }) => ![...after].some((one) => left.has(one)));
    if (!next) return null;
    left.delete(next);
    out.push(next);
  }
  return out;
}

/** The last thing that is put over a value, and the value without it. Null when nothing is, or when it takes a value away. */
function topLayer(tree: StyleTree): { any: Question[]; over: StyleTree; rest: StyleTree } | null {
  const asked = [...questionsAsked(tree).values()].filter((q) => LAYERS.includes(q.kind)).sort((a, b) => LAYERS.indexOf(b.kind) - LAYERS.indexOf(a.kind) || (a.kind === 'least' && b.kind === 'least' ? b.points - a.points : 0));
  for (const question of asked) {
    const yes = answered(tree, question, true);
    // `checked` and `indeterminate` that say the same are one layer
    const any = asked.filter((q) => q.kind === question.kind && sameTree(answered(tree, q, true), yes, same));
    const rest = any.reduce((left, q) => answered(left, q, false), tree);
    const over = changed(yes, rest);
    if (over) return { any, over, rest };
  }
  return null;
}

/** Where one tree says something else than another, with nothing where both say the same; null when it says nothing instead. */
function changed(tree: StyleTree, rest: StyleTree): StyleTree | null {
  if ('value' in tree && 'value' in rest) return same(tree.value, rest.value) ? { value: undefined } : tree.value === undefined ? null : tree;
  const { question } = ('value' in tree ? rest : tree) as Extract<StyleTree, { question: Question }>;
  const [yes, no] = [changed(answered(tree, question, true), answered(rest, question, true)), changed(answered(tree, question, false), answered(rest, question, false))];
  return yes && no ? joined(question, yes, no) : null;
}

const axisCount = (group: Map<string, StyleTree>): number => Math.max(...[...group.values()].map((tree) => axesOf(tree).size));

const valuesOf = (tree: StyleTree): (NativeValue | undefined)[] => ('value' in tree ? [tree.value] : [...valuesOf(tree.yes), ...valuesOf(tree.no)]);

const without = (tree: StyleTree, value: NativeValue): StyleTree => ('value' in tree ? { value: same(tree.value, value) ? undefined : tree.value } : joined(tree.question, without(tree.yes, value), without(tree.no, value)));

const joined = (question: Question, yes: StyleTree, no: StyleTree): StyleTree => (sameTree(yes, no, same) ? yes : { question, yes, no });

const axisOf = (question: Question): string => (question.kind === 'equals' ? question.subject.key : question.key);

function axesOf(tree: Tree<unknown>, into = new Set<string>()): Set<string> {
  if ('value' in tree) return into;
  into.add(axisOf(tree.question));
  axesOf(tree.yes, into);
  return axesOf(tree.no, into);
}

const isOfSource = ({ kind }: Question): boolean => kind === 'test' || kind === 'equals';

/** A tree once a question is answered, with what that says of its other questions: a choice that is one string is no other. */
export function answered(tree: StyleTree, question: Question, yes: boolean): StyleTree {
  const world = World.open.with(question, yes);
  const left = (tree: StyleTree): StyleTree => {
    if ('value' in tree) return tree;
    const own = tree.question;
    const told = own.key === question.key ? yes : isOfSource(own) && isOfSource(question) ? world.answer(own) : undefined;
    if (told !== undefined) return left(told ? tree.yes : tree.no);
    return joined(own, left(tree.yes), left(tree.no));
  };
  return left(tree);
}

function parts(group: ReadonlyMap<string, StyleTree>): StylePart[] {
  const bag: Bag = new Map();
  const open = new Map<string, StyleTree>();
  for (const [name, tree] of group) {
    if (!('value' in tree)) open.set(name, tree);
    else if (tree.value !== undefined) bag.set(name, tree.value);
  }
  const out: StylePart[] = bag.size ? [{ kind: 'bag', bag }] : [];
  const [first] = open.values();
  if (!first || 'value' in first) return out;
  const { question } = first;
  const each = (q: Question, yes: boolean, from: ReadonlyMap<string, StyleTree>): Map<string, StyleTree> => new Map([...from].map(([name, tree]) => [name, answered(tree, q, yes)]));
  if (question.kind !== 'equals') {
    out.push(joinedPart([question], parts(each(question, true, open)), parts(each(question, false, open))));
    return out;
  }
  const { subject } = question;
  const asked = new Map<string, Question>();
  for (const tree of open.values()) questionsOn(subject, tree, asked);
  const cases: [string, StylePart[]][] = [];
  let left: ReadonlyMap<string, StyleTree> = open;
  for (const [value, q] of asked) {
    cases.push([value, parts(each(q, true, open))]);
    left = each(q, false, left);
  }
  const rest = subject.all?.every((v) => asked.has(v)) ? [] : parts(left);
  // a table has a row for everything it can be asked for, also where that says nothing
  const keys = subject.table ? [...new Set([...keysOf(subject.table), ...asked.keys()])] : subject.all;
  // what still depends on something else is written once, after the strings that differ, and not again for every other one
  const isPlain = rest.every((part) => part.kind === 'bag');
  if (!keys || (!isPlain && !subject.table)) return [...out, { kind: 'pick', subject, cases, rest }];
  const rows = keys.map((key): [string, StylePart[]] => [key, cases.find(([value]) => value === key)?.[1] ?? rest]);
  if (subject.all || !rest.length) return [...out, { kind: 'pick', subject, cases: rows, rest: [] }];
  // asked for by a string that can be anything: what holds without a row is said before the table, whose rows go over it
  const [plain, more] = rest;
  if (plain?.kind !== 'bag' || more || !rows.every(([, [first]]) => first?.kind === 'bag' && [...plain.bag.keys()].every((name) => first.bag.has(name)))) return [...out, { kind: 'pick', subject, cases: rows, rest }];
  return [{ kind: 'bag', bag: new Map([...bag, ...plain.bag]) }, { kind: 'pick', subject, cases: rows, rest: [] }];
}

/** `a ? x : b ? x : y` is `a || b ? x : y`. */
function joinedPart(any: Question[], yes: StylePart[], no: StylePart[]): StylePart {
  const [next] = no;
  if (next?.kind === 'when' && no.length === 1 && sameParts(next.yes, yes)) return { kind: 'when', any: [...any, ...next.any], yes, no: next.no };
  return { kind: 'when', any, yes, no };
}

const sameParts = (a: readonly StylePart[], b: readonly StylePart[]): boolean => a.length === b.length && a.every((part, i) => part.kind === 'bag' && b[i]?.kind === 'bag' && sameBag(part.bag, b[i].bag));
const sameBag = (a: Bag, b: Bag): boolean => a.size === b.size && [...a].every(([name, value]) => b.has(name) && same(value, b.get(name)));

function questionsOn(subject: Subject, tree: StyleTree, into: Map<string, Question>): void {
  if ('value' in tree) return;
  if (tree.question.kind === 'equals' && tree.question.subject.key === subject.key) into.set(tree.question.value, tree.question);
  questionsOn(subject, tree.yes, into);
  questionsOn(subject, tree.no, into);
}

export const keysOf = (table: t.ObjectExpression): string[] => table.properties.flatMap((p) => (t.isObjectProperty(p) ? (t.isIdentifier(p.key) ? [p.key.name] : t.isStringLiteral(p.key) || t.isNumericLiteral(p.key) ? [String(p.key.value)] : []) : []));

/** The families of properties that have a shorter way to be written, with the sides each covers. */
const FAMILIES: readonly { sides: readonly string[]; all: string; across?: readonly [string, string] }[] = [
  { sides: ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'], all: 'margin', across: ['marginVertical', 'marginHorizontal'] },
  { sides: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'], all: 'padding', across: ['paddingVertical', 'paddingHorizontal'] },
  { sides: ['borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'], all: 'borderWidth' },
  { sides: ['borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor'], all: 'borderColor' },
  { sides: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'], all: 'borderRadius' },
  { sides: ['top', 'right', 'bottom', 'left'], all: 'inset' },
  { sides: ['rowGap', 'columnGap'], all: 'gap' },
];

/** The single properties a shorthand of React Native stands for. */
export function sidesOf(name: string): readonly string[] {
  for (const { sides, all, across } of FAMILIES) {
    if (name === all) return sides;
    const at = across?.indexOf(name) ?? -1;
    if (at !== -1) return [sides[at] ?? '', sides[at + 2] ?? ''];
  }
  return [name];
}

/** How closely a property names its sides: 0 for all four in one name, 1 for two, 2 for one. The closest wins in React Native. */
export const depthOf = (name: string): number => (sidesOf(name)[0] === name ? 2 : FAMILIES.some(({ all }) => all === name) ? 0 : 1);

/** How each side has been written already, or will be by what takes a style over: 0 in one name for all four, 1 in one for two, 2 by itself. */
export type Depths = ReadonlyMap<string, number>;

/** Every side by itself, which wins over whatever stands before it. */
export const DEEPEST: Depths = new Map([...FAMILIES.flatMap(({ sides }) => sides), 'flexGrow', 'flexShrink', 'flexBasis'].map((side) => [side, 2]));

/** How the sides in some parts of a style are written, where more than one way is there the deepest. */
export function depthsOf(parts: readonly StylePart[], into: Map<string, number>): void {
  for (const part of parts) {
    if (part.kind === 'bag') {
      const own = new Map<string, number>();
      shortened(part.bag, own);
      for (const [side, depth] of own) into.set(side, Math.max(depth, into.get(side) ?? 0));
    } else if (part.kind === 'when') for (const side of [part.yes, part.no]) depthsOf(side, into);
    else for (const side of [part.rest, ...part.cases.map(([, own]) => own)]) depthsOf(side, into);
  }
}

/** Styles by the shortest names: sides that agree in every world are one property, unless what takes them over names the sides. */
export function togetherBy(styles: Styles, depths: Depths = new Map()): Map<string, StyleTree> {
  const out = new Map(styles);
  for (const { sides, all, across } of FAMILIES) {
    const join = (names: readonly (string | undefined)[], by: string, depth: number): void => {
      if (names.some((name) => name && (depths.get(name) ?? 0) > depth)) return;
      const trees = names.map((name) => (name ? out.get(name) : undefined));
      const [first] = trees;
      if (!first || !trees.every((tree) => tree && sameTree(tree, first, same))) return;
      for (const name of names) if (name) out.delete(name);
      out.set(by, first);
    };
    join(sides, all, 0);
    for (const [i, name] of across?.entries() ?? []) join([sides[i], sides[i + 2]], name, 1);
  }
  return out;
}

/** Some parts of a style without properties that another pass writes. */
export function withoutTaken(parts: readonly StylePart[], taken: ReadonlySet<string>): StylePart[] {
  return parts.flatMap((part): StylePart[] => {
    if (part.kind === 'bag') {
      const bag: Bag = new Map([...part.bag].filter(([name]) => !taken.has(name)));
      return bag.size ? [{ kind: 'bag', bag }] : [];
    }
    if (part.kind === 'when') {
      const [yes, no] = [withoutTaken(part.yes, taken), withoutTaken(part.no, taken)];
      return yes.length || no.length ? [{ ...part, yes, no }] : [];
    }
    const cases = part.cases.map(([value, own]): [string, StylePart[]] => [value, withoutTaken(own, taken)]);
    const rest = withoutTaken(part.rest, taken);
    return rest.length || cases.some(([, own]) => own.length) ? [{ ...part, cases, rest }] : [];
  });
}

/**
 * Writes a bag with shorthands. React Native lets a side win over a shorthand wherever they stand, so a later entry of
 * the same list may be shorter than an earlier one only where that one is as short: `used` remembers how each side went.
 */
export function shortened(bag: Bag, used: Map<string, number>): Bag {
  const out: Bag = new Map(bag);
  const replace = (names: readonly string[], by: string, value: NativeValue, level: number): void => {
    const entries = [...out];
    const at = entries.findIndex(([name]) => names.includes(name));
    const kept = entries.filter(([name]) => !names.includes(name));
    kept.splice(at, 0, [by, value]);
    out.clear();
    for (const [name, v] of kept) out.set(name, v);
    for (const name of names) used.set(name, Math.max(level, used.get(name) ?? 0));
  };
  for (const { sides, all, across } of FAMILIES) {
    const value = (side: string | undefined): NativeValue | undefined => (side ? bag.get(side) : undefined);
    const equal = (list: readonly string[]): boolean => list.every((s) => value(s) !== undefined && same(value(s), value(list[0])));
    const deepest = (list: readonly string[]): number => Math.max(0, ...list.map((s) => used.get(s) ?? 0));
    const first = value(sides[0]);
    if (first !== undefined && equal(sides) && deepest(sides) === 0) {
      replace(sides, all, first, 0);
      continue;
    }
    for (const [i, name] of across?.entries() ?? []) {
      const two = [sides[i], sides[i + 2]].filter((s): s is string => s !== undefined);
      const one = value(two[0]);
      if (one !== undefined && equal(two) && deepest(two) <= 1) replace(two, name, one, 1);
    }
    for (const side of sides) if (out.has(side)) used.set(side, 2);
  }
  const grow = bag.get('flexGrow');
  if (typeof grow === 'number' && grow > 0 && bag.get('flexShrink') === 1 && bag.get('flexBasis') === 0 && !used.has('flexGrow')) replace(['flexGrow', 'flexShrink', 'flexBasis'], 'flex', grow, 0);
  else for (const name of ['flexGrow', 'flexShrink', 'flexBasis']) if (bag.has(name)) used.set(name, 2);
  return out;
}
