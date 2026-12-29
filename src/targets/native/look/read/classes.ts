import { returned } from './returned.js';
import { posix } from 'node:path';
import * as t from '@babel/types';
import { resolveLocal } from '../../../../analyzer/deps.js';
import { bare } from '../../elements/file.js';
import { Sheets } from '../css/sheet.js';
import { all, any, not, type Formula, type Subject } from '../world.js';
import { alternativesOf, conditionOf, joined, mayBeNothing, stringsOf, subjectFor, templateStrings, Unreadable, type Alternative } from './conditions.js';
import { textsOf } from './handed.js';
import { mentionsPart } from '../../libraries/headless.js';
import { calledWith, fromPackage, functionCalled, keyOf, outward, type Place } from './place.js';
import { isCssModule, plainName } from '../../../../analyzer/sheets.js';

/**
 * A class expression as words, each with when it is there. `cn`, `clsx`, `cva`, `tv` and the project's own functions are
 * followed to what they return; what is only known at run time stays as an expression, in its place among the others.
 */
export type ClassItem =
  | { kind: 'word'; text: string; when: Formula; /** the calls of tailwind-merge it goes through */ merged: readonly number[] }
  | { kind: 'open'; code: t.Expression; when: Formula; merged: readonly number[]; /** a list of classes, which is no class string yet */ list: boolean };

export interface ClassValue {
  items: ClassItem[];
  /** parts of class names put together from values nobody knows yet: `bg-${colour}-500` */
  unknown: t.Node[];
}

interface Within {
  when: Formula;
  merged: readonly number[];
  /** how many functions of the project it is inside of */
  depth: number;
}

let merges = 0;

export function readClasses(expression: t.Expression, place: Place): ClassValue {
  const out: ClassValue = { items: [], unknown: [] };
  read(expression, place, { when: true, merged: [], depth: 0 }, out);
  return out;
}

const words = (text: string, { when, merged }: Within): ClassItem[] => text.split(/\s+/).filter(Boolean).map((word) => ({ kind: 'word', text: word, when, merged }));
const also = (within: Within, when: Formula): Within => ({ ...within, when: all(within.when, when) });

function read(expression: t.Expression, place: Place, within: Within, out: ClassValue): void {
  let alternatives: Alternative[];
  try {
    alternatives = alternativesOf(expression, place);
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    open(expression, place, within, out);
    return;
  }
  for (const alternative of alternatives) {
    const { node, place: at, when } = alternative;
    const inside = also(within, when);
    if (inside.when === false) continue;
    if (t.isStringLiteral(node)) out.items.push(...words(node.value, inside));
    else if (t.isTemplateLiteral(node)) template(node, at, inside, out);
    else if (t.isArrayExpression(node)) for (const e of node.elements) one(e, at, inside, out);
    else if (t.isObjectExpression(node)) keyed(node, at, inside, out);
    else if (joined(node)) template(joined(node) as t.TemplateLiteral, at, inside, out);
    else if (t.isCallExpression(node)) {
      const before = out.items.length;
      // of a list that is only there when it runs, the string is what the whole call makes of it
      if (!called(node, at, inside, out) || out.items.slice(before).some((item) => item.kind === 'open' && item.list)) {
        out.items.length = before;
        open((alternative.name ?? alternative).node, (alternative.name ?? alternative).place, inside, out);
      }
    } else if (t.isMemberExpression(node) && moduleClass(node, at, inside, out)) continue;
    else if (!t.isLiteral(node) && !t.isIdentifier(node, { name: 'undefined' })) open((alternative.name ?? alternative).node, (alternative.name ?? alternative).place, inside, out);
  }
}

/** An element of a list: `...more` hands on a list of its own. */
function one(node: t.Node | null | undefined, place: Place, within: Within, out: ClassValue): void {
  if (t.isSpreadElement(node)) read(node.argument, place, within, out);
  else if (t.isExpression(node)) read(node, place, within, out);
}

function open(node: t.Expression, place: Place, within: Within, out: ClassValue): void {
  const { when, merged } = within;
  const written = outward(node, place);
  const code = written && !mentionsPart(written) ? written : null;
  const texts = code && textsOf(node, place);
  if (texts) {
    const subject = { ...subjectFor({ node, place, when: true }, null), all: texts.isAlways ? [...texts.values] : null };
    for (const value of texts.values) out.items.push(...words(value, also(within, { kind: 'equals', key: `${subject.key} is ${value}`, subject, value })));
  } else if (code) out.items.push({ kind: 'open', code, when, merged, list: isList(node, place) });
  else out.unknown.push(node);
}

/** Whether an expression is a list, by its type. */
function isList(node: t.Expression, { view }: Place): boolean {
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, node.loc);
  const some = (x: t.TSType): boolean => t.isTSArrayType(x) || t.isTSTupleType(x) || (t.isTSTypeOperator(x) && some(x.typeAnnotation)) || (t.isTSParenthesizedType(x) && some(x.typeAnnotation)) || (t.isTSUnionType(x) && x.types.some(some));
  return !!type && some(type);
}

/** `{ 'px-4': dense, [styles.on]: on }`, as clsx reads it. */
function keyed(node: t.ObjectExpression, place: Place, within: Within, out: ClassValue): void {
  for (const p of node.properties) {
    if (t.isSpreadElement(p)) read(p.argument, place, within, out);
    if (!t.isObjectProperty(p) || !t.isExpression(p.value)) continue;
    const when = also(within, conditionOf(p.value, place));
    const key = keyOf(p);
    if (key !== null) out.items.push(...words(key, when));
    else if (t.isExpression(p.key)) read(p.key, place, when, out);
  }
}

/** A template: what stands between white space is a class of its own, or a name put together from several parts. */
function template(node: t.TemplateLiteral, place: Place, within: Within, out: ClassValue): void {
  const whole = (i: number): boolean => {
    const [before, after] = [/(?:^|\s)$/.test(node.quasis[i]?.value.cooked ?? ''), /^(?:\s|$)/.test(node.quasis[i + 1]?.value.cooked ?? '')];
    const expression = node.expressions[i];
    // `card${big ? ' big' : ''}` brings the space that parts them along; one side has to stand alone also where nothing comes
    return (before && after) || ((before || after) && t.isExpression(expression) && (before || parts(expression, /^\s/)) && (after || parts(expression, /\s$/)));
  };
  if (node.expressions.every((_, i) => whole(i))) {
    node.quasis.forEach((quasi, i) => {
      out.items.push(...words(quasi.value.cooked ?? '', within));
      const expression = node.expressions[i];
      if (t.isExpression(expression)) read(expression, place, within, out);
    });
    return;
  }
  const made = templateStrings(node, place);
  if (made) for (const { value, when } of made) out.items.push(...words(value, also(within, when)));
  else out.unknown.push(node);
}

/** Whether every text an expression can be is empty, or has white space at that end. */
function parts(expression: t.Expression, space: RegExp): boolean {
  const node = bare(expression);
  if (t.isConditionalExpression(node)) return parts(node.consequent, space) && parts(node.alternate, space);
  if (t.isStringLiteral(node)) return node.value === '' || space.test(node.value);
  if (!t.isTemplateLiteral(node)) return false;
  const end = node.quasis[space.source.startsWith('^') ? 0 : node.quasis.length - 1]?.value.cooked ?? '';
  return space.test(end) || (end === '' && !node.expressions.length);
}

/** A class of a CSS module; the output's style table knows it by its file. */
function moduleClass(node: t.MemberExpression, place: Place, within: Within, out: ClassValue): boolean {
  const sheet = t.isIdentifier(node.object) ? cssModule(node.object.name, place) : null;
  if (sheet === null || !t.isExpression(node.property)) return false;
  if (!node.computed) {
    if (t.isIdentifier(node.property)) out.items.push(...words(sheet.gives(node.property.name), within));
    return true;
  }
  const keys = stringsOf(node.property, place);
  if (keys) for (const { value, when } of keys) out.items.push(...words(sheet.gives(value), also(within, when)));
  else {
    const [key, more] = alternativesOf(node.property, place);
    if (!key || more) return false;
    const subject = subjectFor(key, null);
    for (const name of sheet.classes) out.items.push(...words(sheet.gives(name), also(within, { kind: 'equals', key: `${subject.key} is ${name}`, subject, value: name })));
  }
  return true;
}

export interface CssModule {
  rel: string;
  classes: readonly string[];
  /** what `styles.name` holds: the class, and those it composes */
  gives: (name: string) => string;
}

/** The name a class of a CSS module has in the output: free of clashes with every other sheet, and still readable. */
export function moduleName(all: readonly Sheet[], sheet: Sheet, name: string): string {
  return `${sheetNames(all).get(sheet) ?? ''}_${name}`;
}

const namesOfSheets = new WeakMap<readonly Sheet[], Map<Sheet, string>>();

/** What each CSS module is called: by its file, with as many of its folders before it as tell it from the others (`card_styles`). */
function sheetNames(all: readonly Sheet[]): Map<Sheet, string> {
  const known = namesOfSheets.get(all);
  if (known?.size === all.length) return known;
  const names = new Map<Sheet, string>();
  const taken = new Set<string>();
  for (const sheet of all) {
    const folders = plainName(sheet.rel).replace(/\.module\.css$/, '').split('/').map((part) => part.replace(/[^\w-]/g, ''));
    let name = folders.pop() ?? '';
    for (let folder = folders.pop(); taken.has(name) && folder !== undefined; folder = folders.pop()) if (folder) name = `${folder}_${name}`;
    const short = name;
    for (let n = 2; taken.has(name); n++) name = `${short}${n}`;
    taken.add(name);
    names.set(sheet, name);
  }
  namesOfSheets.set(all, names);
  return names;
}

export function cssModule(name: string, { view, scope }: Place): CssModule | null {
  const binding = scope.getBinding(name);
  if (binding?.kind !== 'module' || !t.isImportDeclaration(binding.path.parent) || t.isImportSpecifier(binding.path.node)) return null;
  const source = binding.path.parent.source.value;
  if (!isCssModule(source)) return null;
  const { conversion } = view.ctx;
  const file = resolveLocal(view.ctx.file, source, conversion.project);
  const sheet = conversion.css.find((s) => s.file === file);
  if (!sheet) return null;
  return { rel: sheet.rel, gives: (own) => [...composedNames(view.ctx.conversion.css, sheet, own)].join(' '), classes: [...new Set([...sheet.code.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.((?:[A-Za-z_-]|\\.)(?:[\w-]|\\.)*)/g)].map((m) => (m[1] ?? '').replace(/\\/g, '')))] };
}

type Sheet = Place['view']['ctx']['conversion']['css'][number];
const composedOf = new WeakMap<Sheet, Sheets['composed']>();

/** The classes a class of a CSS module stands for, by their names in the output. */
function composedNames(all: readonly Sheet[], sheet: Sheet, name: string, into = new Set<string>()): Set<string> {
  const own = moduleName(all, sheet, name);
  // two that compose each other end here
  if (into.has(own)) return into;
  into.add(own);
  let list = composedOf.get(sheet);
  if (!list) {
    const read = new Sheets();
    read.add(sheet.code);
    composedOf.set(sheet, (list = read.composed));
  }
  for (const { from, names } of list.filter((c) => c.name === name)) {
    if (from === 'global') for (const global of names) into.add(global);
    else {
      const path = from === null ? null : posix.normalize(posix.join(posix.dirname(sheet.rel), from));
      const other = path === null ? sheet : all.find((s) => s.rel === path);
      if (other) for (const next of names) composedNames(all, other, next, into);
    }
  }
  return into;
}

const LISTS = /^(?:clsx|clsx\/lite|classnames|classcat|obj-str)$/;

/** What a call puts among the classes; false when nobody can tell before it runs. */
function called(node: t.CallExpression, place: Place, within: Within, out: ClassValue): boolean {
  const callee = t.isExpression(node.callee) ? bare(node.callee) : null;
  if (!callee) return false;
  if (t.isMemberExpression(callee) && t.isExpression(callee.object) && t.isIdentifier(callee.property)) {
    const { name } = callee.property;
    // `[a, b && c].filter(Boolean).join(' ')`
    if (name === 'join' ? t.isStringLiteral(node.arguments[0]) && /^\s+$/.test(node.arguments[0].value) : /^(?:trim|toString)$/.test(name) || (name === 'filter' && t.isIdentifier(node.arguments[0], { name: 'Boolean' }))) {
      read(callee.object, place, within, out);
      return true;
    }
    if (name === 'concat') {
      read(callee.object, place, within, out);
      for (const a of node.arguments) one(a, place, within, out);
      return true;
    }
    return slotCall(node, callee, place, within, out);
  }
  if (!t.isIdentifier(callee)) return false;
  const known = fromPackage(callee.name, place);
  const list = (inside: Within): true => {
    for (const a of node.arguments) one(a, place, inside, out);
    return true;
  };
  if (known) {
    if (LISTS.test(known.from) || (known.from === 'tailwind-merge' && known.name === 'twJoin') || (known.from === 'class-variance-authority' && known.name === 'cx') || (known.from === 'tailwind-variants' && known.name === 'cnBase')) return list(within);
    if ((known.from === 'tailwind-merge' && known.name === 'twMerge') || known.from === 'cn' || known.from === 'cnfast' || (known.from === 'tailwind-variants' && known.name === 'cn')) return list({ ...within, merged: [...within.merged, ++merges] });
    return false;
  }
  const [recipe, more] = alternativesOf(callee, place);
  if (recipe && !more && t.isCallExpression(recipe.node)) {
    const made = recipeOf(recipe.node, recipe.place);
    if (made === 'merge') return list({ ...within, merged: [...within.merged, ++merges] });
    return made ? variants(made, null, node.arguments[0], place, within, out) : false;
  }
  if (slotCall(node, callee, place, within, out)) return true;
  const fn = functionCalled(callee, place);
  if (!fn) {
    // `import { cn } from '@/lib/utils'` where that file is not part of what is converted
    return callee.name === 'cn' && !place.scope.getBinding('cn')?.path.isFunctionDeclaration() ? list({ ...within, merged: [...within.merged, ++merges] }) : false;
  }
  const inside = calledWith(fn.fn, fn.place, node.arguments, place);
  // a function that calls itself is not followed for ever
  if (!inside || within.depth > 12) return false;
  const before = out.items.length;
  if (returned(fn.fn, inside, (value, at, when) => read(value, at, { ...also(within, when), depth: within.depth + 1 }, out))) return true;
  out.items.length = before;
  return false;
}

/** `cva(base, config)` or `tv({ base, variants })`, with what both share. */
interface Recipe {
  base: t.Expression | null;
  config: t.ObjectExpression | null;
  place: Place;
  /** tailwind-variants merges what it returns; class-variance-authority does not */
  merges: boolean;
  extend: Recipe | null;
}

function recipeOf(node: t.CallExpression, place: Place): Recipe | 'merge' | null {
  if (!t.isIdentifier(node.callee)) return null;
  const known = fromPackage(node.callee.name, place);
  const object = (n: t.Node | null | undefined): t.ObjectExpression | null => {
    const [found, more] = t.isExpression(n) ? alternativesOf(n, place) : [];
    return found && !more && t.isObjectExpression(found.node) ? found.node : null;
  };
  if (known?.from === 'tailwind-merge' && /^(?:extendTailwindMerge|createTailwindMerge)$/.test(known.name)) return 'merge';
  if (known?.from === 'class-variance-authority' && known.name === 'cva') {
    const [base, config] = node.arguments;
    return { base: t.isExpression(base) ? base : null, config: object(config), place, merges: false, extend: null };
  }
  if (known?.from === 'tailwind-variants' && known.name === 'tv') {
    const config = object(node.arguments[0]);
    if (!config) return null;
    const from = valueIn(config, 'extend');
    const [parent] = from ? alternativesOf(from, place) : [];
    const extend = parent && t.isCallExpression(parent.node) ? recipeOf(parent.node, parent.place) : null;
    return { base: valueIn(config, 'base'), config, place, merges: true, extend: extend === 'merge' ? null : extend };
  }
  return null;
}

function valueIn(object: t.ObjectExpression | null, name: string): t.Expression | null {
  const found = object?.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && keyOf(p) === name);
  return found && t.isExpression(found.value) ? found.value : null;
}

function objectIn(object: t.ObjectExpression | null, name: string, place: Place): t.ObjectExpression | null {
  const value = valueIn(object, name);
  const [found, more] = value ? alternativesOf(value, place) : [];
  return found && !more && t.isObjectExpression(found.node) ? found.node : null;
}

/** `const { base, item } = card({ size })`, then `item({ className })`; and `card({ size }).item()`. */
function slotCall(node: t.CallExpression, callee: t.Expression, place: Place, within: Within, out: ClassValue): boolean {
  let made: t.Expression | null = null;
  let slot = '';
  let at = place;
  if (t.isIdentifier(callee)) {
    const binding = place.scope.getBinding(callee.name);
    const declarator = binding?.path.node;
    if (!t.isVariableDeclarator(declarator) || !t.isObjectPattern(declarator.id) || !declarator.init) return false;
    const property = declarator.id.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && t.isIdentifier(p.value, { name: callee.name }));
    slot = property ? (keyOf(property) ?? '') : '';
    made = declarator.init;
    at = { ...place, scope: binding?.path.scope ?? place.scope };
  } else if (t.isMemberExpression(callee) && t.isExpression(callee.object) && t.isIdentifier(callee.property) && !callee.computed) {
    slot = callee.property.name;
    made = callee.object;
  }
  const [call, more] = made && slot ? alternativesOf(made, at) : [];
  if (!call || more || !t.isCallExpression(call.node) || !t.isExpression(call.node.callee)) return false;
  const [recipe] = alternativesOf(call.node.callee, call.place);
  const known = recipe && t.isCallExpression(recipe.node) ? recipeOf(recipe.node, recipe.place) : null;
  if (!known || known === 'merge') return false;
  return variants(known, slot, call.node.arguments[0], call.place, within, out, { node: node.arguments[0], place });
}

/** The classes of a recipe for the variants it is called with. */
function variants(recipe: Recipe, slot: string | null, given: t.Node | undefined, place: Place, outer: Within, out: ClassValue, more: { node: t.Node | undefined; place: Place } | null = null): boolean {
  const within = recipe.merges ? { ...outer, merged: [...outer.merged, ++merges] } : outer;
  const props = given === undefined ? t.objectExpression([]) : t.isExpression(given) ? bare(given) : null;
  if (!t.isObjectExpression(props) || props.properties.some((p) => !t.isObjectProperty(p))) return false;
  const chosen = valuesOf(recipe, props, place);
  if (!chosen) return false;
  if (!recipeItems(recipe, slot, chosen, within, out)) return false;
  for (const [object, at] of [[props, place], [more?.node, more?.place ?? place]] as const) {
    if (!t.isObjectExpression(object)) continue;
    for (const name of ['class', 'className']) {
      const own = valueIn(object, name);
      if (own) read(own, at, within, out);
    }
  }
  return true;
}

/** What each variant is set to: when it has a value. */
type Chosen = (variant: string, value: string) => Formula;

function valuesOf(recipe: Recipe, props: t.ObjectExpression, place: Place): Chosen | null {
  const defaults = (name: string): { node: t.Expression; place: Place } | null => {
    for (let r: Recipe | null = recipe; r; r = r.extend) {
      const own = valueIn(objectIn(r.config, 'defaultVariants', r.place), name);
      if (own) return { node: own, place: r.place };
    }
    return null;
  };
  const keys = (name: string): string[] => {
    const found = new Set<string>();
    for (let r: Recipe | null = recipe; r; r = r.extend) {
      const rows = objectIn(objectIn(r.config, 'variants', r.place), name, r.place);
      for (const p of rows?.properties ?? []) if (t.isObjectProperty(p)) found.add(keyOf(p) ?? '');
    }
    return [...found];
  };
  return (variant, value) => {
    const own = valueIn(props, variant);
    const otherwise = defaults(variant);
    const isDefault = otherwise ? (isValue(otherwise.node, value, otherwise.place) ?? false) : value === 'false' && !own && recipe.merges;
    if (!own) return isDefault;
    return any(
      ...alternativesOf(own, place).map((alternative): Formula => {
        const { node, place: at, when } = alternative;
        if (t.isIdentifier(node, { name: 'undefined' })) return all(when, isDefault);
        const literal = isValue(node, value, at);
        if (literal !== null) return all(when, literal);
        if (value === 'true' || value === 'false') {
          const test = conditionOf((alternative.name ?? alternative).node, (alternative.name ?? alternative).place);
          return all(when, value === 'true' ? test : not(test));
        }
        const subject = subjectFor(alternative, null);
        const optional = mayBeNothing(node, at) && otherwise !== null;
        const keyed: Subject = optional ? { ...subject, all: keys(variant), key: `${subject.key} or ${literalOf(otherwise.node)}`, code: t.logicalExpression('??', subject.code, t.stringLiteral(literalOf(otherwise.node))), or: { key: subject.key, otherwise: literalOf(otherwise.node) } } : subject;
        return all(when, { kind: 'equals', key: `${keyed.key} is ${value}`, subject: keyed, value });
      }),
    );
  };
}

const literalOf = (node: t.Expression): string => {
  const value = bare(node);
  return t.isStringLiteral(value) || t.isNumericLiteral(value) || t.isBooleanLiteral(value) ? String(value.value) : '';
};

/** Whether a literal is a value of a variant, whose names are the keys of an object. Null for anything not literal. */
function isValue(expression: t.Expression, value: string, _place: Place): boolean | null {
  const node = bare(expression);
  if (t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node)) return String(node.value) === value;
  return t.isNullLiteral(node) ? false : null;
}

function recipeItems(recipe: Recipe, slot: string | null, chosen: Chosen, within: Within, out: ClassValue): boolean {
  if (recipe.extend && !recipeItems(recipe.extend, slot, chosen, within, out)) return false;
  const { config, place } = recipe;
  const slots = objectIn(config, 'slots', place);
  const put = (value: t.Expression, inside: Within): void => {
    // with slots, a variant says what it does to each of them
    const [found, more] = slots ? alternativesOf(value, place) : [];
    if (found && !more && t.isObjectExpression(found.node)) {
      const own = valueIn(found.node, slot ?? 'base');
      if (own) read(own, found.place, inside, out);
    } else if (!slot || slot === 'base') read(value, place, inside, out);
  };
  if (recipe.base && (!slot || slot === 'base')) read(recipe.base, place, within, out);
  const own = slot ? valueIn(slots, slot) : null;
  if (own) read(own, place, within, out);
  const table = objectIn(config, 'variants', place);
  for (const p of table?.properties ?? []) {
    const name = t.isObjectProperty(p) ? keyOf(p) : null;
    const values = name === null ? null : objectIn(table, name, place);
    if (name === null || !values) return false;
    for (const v of values.properties) {
      const value = t.isObjectProperty(v) ? keyOf(v) : null;
      if (value === null || !t.isObjectProperty(v) || !t.isExpression(v.value)) return false;
      put(v.value, also(within, chosen(name, value)));
    }
  }
  const compounds = valueIn(config, 'compoundVariants');
  const [list] = compounds ? alternativesOf(compounds, place) : [];
  if (list && t.isArrayExpression(list.node)) {
    for (const entry of list.node.elements) {
      if (!t.isObjectExpression(entry)) return false;
      let when: Formula = true;
      for (const p of entry.properties) {
        const name = t.isObjectProperty(p) ? keyOf(p) : null;
        if (name === null || !t.isObjectProperty(p) || !t.isExpression(p.value)) return false;
        if (name === 'class' || name === 'className') continue;
        const value = bare(p.value);
        const wanted = t.isArrayExpression(value) ? value.elements.filter((e): e is t.Expression => t.isExpression(e)) : [value];
        when = all(when, any(...wanted.map((w) => chosen(name, literalOf(w)))));
      }
      for (const name of ['class', 'className']) {
        const classes = valueIn(entry, name);
        if (classes) put(classes, also(within, when));
      }
    }
  }
  return true;
}
