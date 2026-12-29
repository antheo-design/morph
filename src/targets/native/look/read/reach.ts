import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeOf, bare, valueOfAttribute } from '../../elements/file.js';
import type { NativeConversion } from '../../plan.js';
import { ownerOf } from '../write/asking.js';
import { readClasses, type ClassItem } from './classes.js';
import { itemsOf, leavesOf } from './leaves.js';
import { propOf } from './handed.js';
import { presenceOf } from './merge.js';
import { keyOf, placeOf, type Place } from './place.js';
import { traverseText } from './candidates.js';
import type { LookElement } from './tree.js';
import { leavesOf as leavesOfTree, questionsOf, vary } from '../world.js';

/** So many conditions on the classes of one use are played through, and so many ways are kept. */
const CONDITIONS = 6;
const MOST = 64;

/** The classes that can stand in an expression only the running app knows. */
export interface Reach {
  /** one set for each place that hands them over: classes that are there together */
  sets: ReadonlySet<string>[];
  /** nobody can tell where they come from: every class written in the conversion may be among them */
  any: boolean;
}

/**
 * Follows `className` from an element to those who use its component. Morph sees every use inside one conversion, so
 * the classes a component is handed are known, although which of them it gets is only decided when it runs.
 */
export class Reaches {
  private readonly known = new Map<string, Reach>();
  private readonly open = new Set<string>();
  private everywhere: ReadonlySet<string> | null = null;

  constructor(
    private readonly conversion: NativeConversion,
    private readonly usesOf: (fn: t.Node) => readonly LookElement[],
  ) {}

  private readonly found = new WeakMap<t.Node, WeakMap<t.Node, Reach>>();

  of(code: t.Expression, element: LookElement): Reach {
    // on the way round a circle an answer is only part of one
    const { source } = element;
    if (!source || this.open.size) return this.follow(code, element);
    let known = this.found.get(source.node);
    if (!known) this.found.set(source.node, (known = new WeakMap()));
    let reach = known.get(code);
    if (!reach) known.set(code, (reach = this.follow(code, element)));
    return reach;
  }

  private follow(code: t.Expression, element: LookElement): Reach {
    // `className ?? ''` and `wide ? className : ''` are what either side is; the left of `on && className` is no class
    if (t.isLogicalExpression(code)) return code.operator === '&&' ? this.of(code.right, element) : either(this.of(code.left, element), this.of(code.right, element));
    if (t.isConditionalExpression(code)) return either(this.of(code.consequent, element), this.of(code.alternate, element));
    if (t.isTSAsExpression(code) || t.isTSNonNullExpression(code) || t.isTSSatisfiesExpression(code)) return this.of(code.expression, element);
    const { source, file } = element;
    const fn = source && ownerOf(source.path);
    if (!fn || !file) return { sets: [], any: true };
    const place = placeOf(file.view, source.scope);
    const copied = copiedFrom(code, place);
    if (copied) return copied.map((one) => this.of(one, element)).reduce(either, { sets: [], any: false });
    const prop = propOf(code, fn, place);
    if (!prop) return this.ofHanded(code, fn, place) ?? wordsOf(code, place) ?? this.ofItem(code, place) ?? { sets: [], any: true };
    // what a class says for a prop it is not given
    if (t.isClassMethod(fn) && new RegExp(`defaultProps\\b[^}]*\\b${prop}\\b`).test(file.ctx.code)) return { sets: [], any: true };
    const key = `${file.ctx.file} ${fn.start} ${prop}`;
    const known = this.known.get(key);
    if (known) return known;
    // a component that uses itself adds nothing to what others hand it
    if (this.open.has(key)) return { sets: [], any: false };
    this.open.add(key);
    const reach: { sets: ReadonlySet<string>[]; any: boolean } = { sets: [], any: false };
    for (const use of this.usesOf(fn)) this.handed(use, prop, reach);
    this.open.delete(key);
    this.known.set(key, reach);
    return reach;
  }

  /** `props.className` where `props` is itself a prop: `<Module props={props}/>` hands all its own component is given. */
  private ofHanded(code: t.Expression, fn: t.Function, place: Place): Reach | null {
    if (!t.isMemberExpression(code) || code.computed || !t.isExpression(code.object) || !t.isIdentifier(code.property)) return null;
    const holder = propOf(code.object, fn, place);
    if (holder === null) return null;
    const { name } = code.property;
    const key = `${place.view.program.node.start} ${fn.start} ${holder}.${name}`;
    if (this.open.has(key)) return { sets: [], any: false };
    this.open.add(key);
    const reach = this.usesOf(fn).map((use): Reach => {
      const written = use.source && attributeOf(use.source.node, holder);
      const value = written ? valueOfAttribute(written) : null;
      // an object that is written there says itself whether it has one
      if (t.isObjectExpression(value) && value.properties.every((p) => t.isObjectProperty(p) && !p.computed && !(t.isIdentifier(p.key) && p.key.name === name) && !(t.isStringLiteral(p.key) && p.key.value === name))) return { sets: [], any: false };
      return value ? this.of(t.memberExpression(value, t.identifier(name)), use) : { sets: [], any: !!use.spreads.length };
    });
    this.open.delete(key);
    return reach.reduce(either, { sets: [], any: false });
  }

  /** `attrs.className` of `boxes.map((attrs) => <rect {...attrs}/>)`: what each object of the list has under that name. */
  private ofItem(code: t.Expression, place: Place): Reach | null {
    if (!t.isMemberExpression(code) || code.computed || !t.isIdentifier(code.object) || !t.isIdentifier(code.property)) return null;
    const { name } = code.property;
    const items = itemsOf(code.object, place);
    if (!items) return null;
    const out: Reach[] = [];
    for (const { node, place: at } of items) {
      if (!t.isObjectExpression(node) || !node.properties.every((p) => t.isObjectProperty(p) && !p.computed)) return null;
      const written = node.properties.find((p) => t.isObjectProperty(p) && keyOf(p) === name);
      const value = t.isObjectProperty(written) && t.isExpression(written.value) ? written.value : null;
      if (written && !value) return null;
      const words = value ? wordsOf(value, at) : { sets: [], any: false };
      if (!words) return null;
      out.push(words);
    }
    return out.reduce(either, { sets: [], any: false });
  }

  private handed(use: LookElement, prop: string, into: { sets: ReadonlySet<string>[]; any: boolean }): void {
    if (!use.source || !use.file) return;
    const { node, scope } = use.source;
    const written = attributeOf(node, prop);
    if (!written) {
      const { ctx } = use.file;
      for (const spread of use.spreads) {
        if (ctx.oracle.mayHoldProperty(ctx.file, spread.loc, prop) === false) continue;
        // `<Frame {...props}>` hands on what its own component is handed
        const more = this.of(t.memberExpression(spread, t.identifier(prop)), use);
        into.sets.push(...more.sets);
        into.any ||= more.any;
      }
      return;
    }
    const { items } = readClasses(valueOfAttribute(written), placeOf(use.file.view, scope));
    const own = new Set(items.flatMap((i) => (i.kind === 'word' ? [i.text] : [])));
    const opens = items.filter((i): i is Extract<ClassItem, { kind: 'open' }> => i.kind === 'open').map((i) => this.of(i.code, use));
    if (opens.some((o) => o.any)) into.any = true;
    // what it is handed itself comes along with what it adds
    const more = opens.flatMap((o) => o.sets);
    // what is in `own` may be from either side of a condition
    const ways = this.waysOf(items);
    this.ways.set(own, ways);
    into.sets.push(own);
    for (const one of more) {
      const set = new Set([...own, ...one]);
      const both = ways.flatMap((way) => this.waysIn(one).map((other) => new Set([...way, ...other])));
      // of too many nothing is sure: a way with no class at all stands for the rest
      this.ways.set(set, both.length > MOST ? [...both.slice(0, MOST), new Set<string>()] : both);
      into.sets.push(set);
    }
  }

  private readonly ways = new WeakMap<ReadonlySet<string>, readonly ReadonlySet<string>[]>();

  /** What of a set of classes is handed over together: `on ? 'row' : 'tall'` is one set, and two ways. */
  waysIn(set: ReadonlySet<string>): readonly ReadonlySet<string>[] {
    return this.ways.get(set) ?? [set];
  }

  private waysOf(items: readonly ClassItem[]): readonly ReadonlySet<string>[] {
    const present = [...presenceOf(items, this.conversion.project.root)];
    const asked = new Set(present.flatMap(([, when]) => questionsOf(when)).map(({ key }) => key));
    // of more conditions than are played through only what no condition is on is sure to be there
    if (asked.size > CONDITIONS) return [new Set(present.filter(([, when]) => when === true).map(([word]) => word))];
    const worlds = leavesOfTree(vary((world) => present.filter(([, when]) => world.holds(when)).map(([word]) => word).join(' '), (a, b) => a === b));
    return [...new Set(worlds)].map((words) => new Set(words.split(' ').filter(Boolean)));
  }

  /** Every word of the conversion's code that stands in a string. */
  words(): ReadonlySet<string> {
    if (this.everywhere) return this.everywhere;
    const words = new Set<string>();
    for (const ctx of this.conversion.files.values()) traverseText(ctx.ast, (word) => void words.add(word));
    this.everywhere = words;
    return words;
  }
}

const either = (a: Reach, b: Reach): Reach => ({ sets: [...a.sets, ...b.sets], any: a.any || b.any });

/**
 * `rest.className` of `const rest = { ...props }`: what the copy can have under that name, as long as nothing but
 * `delete` changes it and nobody else is given it.
 */
function copiedFrom(code: t.Expression, { scope }: Place): t.Expression[] | null {
  if (!t.isMemberExpression(code) || code.computed || !t.isIdentifier(code.property) || !t.isExpression(code.object)) return null;
  const { name } = code.property;
  const object = bare(code.object);
  const binding = t.isIdentifier(object) ? scope.getBinding(object.name) : undefined;
  const declared = binding?.constant ? binding.path.node : null;
  if (!binding || !t.isVariableDeclarator(declared) || !t.isIdentifier(declared.id) || !declared.init) return null;
  const made = bare(declared.init);
  if (!t.isObjectExpression(made) || !made.properties.some((p) => t.isSpreadElement(p)) || !binding.referencePaths.every(onlyTakesAway)) return null;
  const found: t.Expression[] = [];
  for (const p of [...made.properties].reverse()) {
    if (t.isSpreadElement(p)) found.push(t.memberExpression(p.argument, t.identifier(name)));
    else if (!t.isObjectProperty(p) || p.computed) return null;
    else if (keyOf(p) === name) return t.isExpression(p.value) ? [...found, p.value] : null;
  }
  return found;
}

/** Whether a mention of an object leaves it as it is or without a part: `{...rest}`, `rest.size`, `delete rest[key]`. */
function onlyTakesAway(mention: NodePath): boolean {
  let at = mention;
  while (at.parentPath && (at.parentPath.isTSAsExpression() || at.parentPath.isTSNonNullExpression() || at.parentPath.isTSSatisfiesExpression())) at = at.parentPath;
  const { parentPath: parent } = at;
  if (!parent) return false;
  if (parent.isJSXSpreadAttribute() || parent.isSpreadElement()) return true;
  if (!parent.isMemberExpression() || at.key !== 'object') return false;
  const { parentPath: use } = parent;
  if (use?.isUnaryExpression({ operator: 'delete' })) return true;
  return !use?.isAssignmentExpression() && !use?.isUpdateExpression() && !(use?.isCallExpression() && parent.key === 'callee');
}

/** The classes of an expression whose every value is in the source: `palette[hash(name) % palette.length]`. */
function wordsOf(code: t.Expression, place: Place): Reach | null {
  const sets = leavesOf(code, place).map(({ node }) => (t.isStringLiteral(node) ? new Set(node.value.split(/\s+/).filter(Boolean)) : t.isNullLiteral(node) || t.isBooleanLiteral(node) || t.isIdentifier(node, { name: 'undefined' }) ? new Set<string>() : null));
  return sets.every((set) => set !== null) ? { sets: sets.filter((set) => set.size > 0), any: false } : null;
}
