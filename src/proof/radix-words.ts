import * as t from '@babel/types';
import { propLocal } from '../form/names.js';
import { copy } from '../form/rename.js';
import type { FormAttr, FormComponent, FormHook, FormImport, FormNode, FormUnit } from '../form/types.js';
import { walkCode, walkNode, walkStep, type CodeVisitor } from '../form/walk.js';
import { radixPackageNamed, radixPackageOf, radixPartNamed, type RadixPart, type RadixPartMap } from '../ir/radix.js';
import { eventProp } from '../readers/vue/names.js';
import { SVELTE_PACKAGES } from '../targets/svelte/radix/packages.js';
import { popperVars } from '../targets/svelte/radix/part.js';
import { REKA_CSS_VARIABLES, VUE_RADIX } from '../targets/vue/radix/index.js';

/**
 * Radix has a library like it for each framework, which has other names for some of its parts and props: reka-ui's
 * SwitchRoot takes `modelValue` where Radix's Switch.Root takes `checked`. Here a file that uses such a library is put in
 * Radix's words, so that the two can be compared.
 *
 * The names come from the tables a conversion goes by, and a browser proof stands behind each of them
 * (tests/visual/radix.test.ts). That the two libraries do the same is taken on trust, and the report says so. That a file
 * gives each part the right things under the right names is what is proved.
 */
interface Library {
  /** the Radix part a tag of the library is (`SwitchRoot`, `Switch.Root`) */
  parts: ReadonlyMap<string, RadixPart>;
  /** a part's props and callbacks by the names a form has for them, each with its name in Radix */
  names(map: RadixPartMap): Map<string, string>;
  /** the names of Radix a spread has to give under other ones, each with that one; null where a parent already writes the library's */
  renames(map: RadixPartMap): Map<string, string> | null;
  /** what a CSS variable of Radix is called by this library, in the text of a class or style */
  variable(name: string): string;
  map(part: RadixPart): RadixPartMap | undefined;
}

type Maps = Readonly<Record<string, Readonly<Record<string, RadixPartMap>>>>;

/** The parts by their tags. A tag that is two parts of Radix is left out: which one it is cannot be told. */
function byTag(maps: Maps, from: string): Map<string, RadixPart> {
  const out = new Map<string, RadixPart>();
  const twice = new Set<string>();
  for (const [pkg, parts] of Object.entries(maps)) {
    for (const [part, map] of Object.entries(parts)) {
      // a part the library gives only the makings of stands in a file as an element
      if (map.from !== from || ['synth', 'synthIn', 'plain', 'radixArrow'].some((k) => k in map)) continue;
      if (out.has(map.name)) twice.add(map.name);
      out.set(map.name, { pkg, part });
    }
  }
  for (const tag of twice) out.delete(tag);
  return out;
}

const partIn = (maps: Maps, { pkg, part }: RadixPart): RadixPartMap | undefined => (Object.hasOwn(maps, pkg) && Object.hasOwn(maps[pkg]!, part) ? maps[pkg]![part] : undefined);

const propsOf = (map: RadixPartMap): [string, string][] => Object.entries(map.props).filter((p): p is [string, string] => typeof p[1] === 'string');

const listener = (event: string): string => `on${event.charAt(0).toUpperCase()}${event.slice(1)}`;

const VUE: Library = {
  parts: byTag(VUE_RADIX, 'reka-ui'),
  map: (part) => partIn(VUE_RADIX, part),
  names: (map) => new Map([...propsOf(map).map(([name, own]): [string, string] => [own, name]), ...Object.entries(map.events).map(([name, event]): [string, string] => [eventProp(event), name])]),
  renames: (map) => new Map([...propsOf(map), ...Object.entries(map.events).map(([name, event]): [string, string] => [name, listener(event)])].filter(([name, own]) => name !== own)),
  variable: (name) => (REKA_CSS_VARIABLES.has(name.slice('--radix-'.length)) ? name.replace('--radix-', '--reka-') : name),
};

const SVELTE_MAPS: Maps = Object.fromEntries(Object.entries(SVELTE_PACKAGES).map(([pkg, { parts }]) => [pkg, parts]));
const FLOATING = new Map(['popover', 'tooltip', 'dropdown-menu', 'hover-card', 'context-menu', 'menubar'].flatMap((pkg) => Object.entries(popperVars(pkg))));

const SVELTE: Library = {
  parts: byTag(SVELTE_MAPS, 'bits-ui'),
  map: (part) => partIn(SVELTE_MAPS, part),
  // `open` and `defaultOpen` are both bits-ui's `open`: the state's own name is the one that stands for it
  names: (map) => new Map([...propsOf(map).reverse(), ...Object.entries(map.events)].map(([name, own]): [string, string] => [own, name])),
  renames: () => null,
  variable: (name) => FLOATING.get(name) ?? name,
};

const LIBRARIES: Readonly<Record<string, Library>> = { 'reka-ui': VUE, 'bits-ui': SVELTE };
const libraryOf = (unit: FormUnit): Library | undefined => unit.imports.flatMap((i) => (Object.hasOwn(LIBRARIES, i.from) ? LIBRARIES[i.from]! : []))[0];

const SLOT = '@radix-ui/react-slot';

/** The part of Radix a tag is, whichever library of the family the file takes it from, or null for anything else. */
export function radixPart(tag: string, imports: readonly FormImport[]): RadixPart | null {
  const [first = '', ...rest] = tag.split('.');
  const found = imports.find((i) => i.local === first && !i.typeOnly);
  if (!found) return null;
  if (Object.hasOwn(LIBRARIES, found.from)) return LIBRARIES[found.from]!.parts.get([found.imported, ...rest].join('.')) ?? null;
  const own = radixPackageOf(found.from);
  const path = found.imported === '*' ? rest : [found.imported, ...rest];
  if (own) return { pkg: own, part: path[0] ? radixPartNamed(own, path[0]) : 'Root' };
  if (found.from !== 'radix-ui' || !path[0]) return null;
  const pkg = radixPackageNamed(path[0]);
  return { pkg, part: path[1] ? radixPartNamed(pkg, path[1]) : 'Root' };
}

/** Whether the library a file draws with has this part of Radix as a component. Where it has none, the file writes out what the part does. */
export function hasPart(part: RadixPart, unit: FormUnit): boolean {
  if (unit.source === 'react' || unit.source === 'react-native') return true;
  if (part.pkg === 'slot') return unit.source === 'vue';
  const library = unit.source === 'vue' ? VUE : unit.source === 'svelte' ? SVELTE : null;
  const map = library?.map(part);
  const found = map && library!.parts.get(map.name);
  return found?.pkg === part.pkg && found.part === part.part;
}

/** Whether a part of Radix takes a prop or callback by this name, as far as the tables say. */
export function takesProp({ pkg, part }: RadixPart, name: string): boolean {
  return [VUE_RADIX, SVELTE_MAPS].some((maps) => {
    const map = partIn(maps, { pkg, part });
    return !!map && (Object.hasOwn(map.props, name) || Object.hasOwn(map.events, name));
  });
}

/** Both sides with one name for each part, prop and CSS variable of Radix. */
export function inRadixWords(react: readonly FormUnit[], output: readonly FormUnit[]): { react: readonly FormUnit[]; output: readonly FormUnit[] } {
  const [a, b] = [react, output].map((units) => units.flatMap((u) => libraryOf(u) ?? [])[0]);
  const side = (units: readonly FormUnit[], other: Library | undefined): FormUnit[] => {
    // a component that only hands the rest of its props to a part without an element has none either
    const without = new Set(units.flatMap((u) => u.components.filter((c) => c.rest !== null && onlyToPart(c, u)).map((c) => c.name)));
    return units.map((u) => translated(u, other, without));
  };
  return { react: side(react, b), output: side(output, a) };
}

function translated(unit: FormUnit, others: Library | undefined, without: ReadonlySet<string>): FormUnit {
  const own = libraryOf(unit);
  // Radix's own variables are what the other side has other names for
  const variables = !own && others && unit.imports.some((i) => i.from === 'radix-ui' || radixPackageOf(i.from) !== null) ? others : null;
  const slots = new Set(unit.imports.filter((i) => !i.typeOnly && ((i.from === 'radix-ui' && i.imported === 'Slot') || (i.from === SLOT && i.imported === '*'))).map((i) => i.local));
  if (!own && !variables && !slots.size && !without.size && !unit.imports.some((i) => i.from === 'radix-ui' || radixPackageOf(i.from) !== null)) return unit;
  const inText = (text: string): string => (variables ? text.replace(/--radix-[\w-]+/g, (name) => variables.variable(name)) : text);
  const visitor: CodeVisitor = {
    enter(node, place) {
      if (t.isStringLiteral(node) && node.value !== inText(node.value)) place.replace({ ...t.stringLiteral(inText(node.value)), loc: node.loc ?? null });
      else if (t.isTemplateElement(node)) node.value = { raw: inText(node.value.raw), ...(node.value.cooked != null && { cooked: inText(node.value.cooked) }) };
      else if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object) && slots.has(node.object.name) && t.isIdentifier(node.property) && ['Root', 'Slot'].includes(node.property.name)) {
        place.replace({ ...t.identifier(node.object.name), loc: node.loc ?? null });
      }
    },
    node(node) {
      if (own) rename(node, unit, own);
      if (node.kind !== 'component' || node.picks) return;
      const part = radixPart(node.name, unit.imports);
      if (part || without.has(node.name)) settled(node, part);
    },
  };
  // `Slot.Root` of one package is `Slot` of the other
  const imports = unit.imports.map((i) => (slots.has(i.local) ? { ...i, from: SLOT, imported: 'Slot' } : i));
  const steps = <T extends FormComponent | FormHook>(c: T): T['steps'] => c.steps.map((s) => (walkStep((s = copy(s)), visitor), s));
  const view = (v: FormNode): FormNode => (walkNode((v = copy(v)), visitor), v);
  return {
    ...unit,
    imports,
    module: unit.module.map((s) => walkCode(copy(s), visitor)),
    components: unit.components.map((c) => ({ ...c, steps: steps(c), view: view(c.view) })),
    hooks: unit.hooks.map((h) => ({ ...h, steps: steps(h), returns: h.returns && walkCode(copy(h.returns), visitor) })),
  };
}

/** Radix's own first value of a prop, where a file may write it out. */
const DEFAULTS: Readonly<Record<string, Readonly<Record<string, boolean>>>> = Object.fromEntries(['dropdown-menu', 'context-menu', 'menubar'].map((pkg) => [`${pkg}.CheckboxItem`, { checked: false }]));

/** Takes away what does nothing on a part: a mark for an element it does not have, and `undefined` where it has a value of its own. `null`: a component that ends in such a part. */
function settled(node: Extract<FormNode, { kind: 'component' }>, part: RadixPart | null): void {
  const known = part && [VUE_RADIX, SVELTE_MAPS].some((maps) => partIn(maps, part));
  if (part && !known) return;
  if (!part || !drawsElement(part)) node.props = node.props.filter((a) => !a.name.startsWith('data-'));
  const own = part && DEFAULTS[`${part.pkg}.${part.part}`];
  if (own) node.props = node.props.map((a) => (Object.hasOwn(own, a.name) && a.value !== true ? { ...a, value: withDefault(a.value, own[a.name]!) } : a));
}

const withDefault = (value: t.Expression, own: boolean): t.Expression => t.conditionalExpression(t.binaryExpression('===', value, t.unaryExpression('void', t.numericLiteral(0))), t.booleanLiteral(own), copy(value));

/** Whether what a parent gives beyond the named props goes to one part without an element, and nowhere else. */
function onlyToPart(c: FormComponent, unit: FormUnit): boolean {
  const part = partOfRest(c, unit);
  if (!part || drawsElement(part)) return false;
  let uses = 0;
  const count: CodeVisitor = { name: (n, place) => void (n.name === c.rest && place.role !== 'declare' && uses++) };
  c.steps.forEach((s) => walkStep(s, count));
  walkNode(c.view, count);
  return uses === 1;
}

/** Gives a part of another library Radix's names for what it is given. */
function rename(node: FormNode, unit: FormUnit, library: Library): void {
  if (node.kind !== 'component' || node.picks) return;
  const part = radixPart(node.name, unit.imports);
  const map = part && library.map(part);
  if (!map) return;
  const names = library.names(map);
  const renames = library.renames(map);
  // one of Radix's names that the library has another word for says nothing to it
  const known = new Set([...propsOf(map).map(([name]) => name), ...Object.keys(map.events)]);
  const inReact = (name: string): string => names.get(name) ?? (known.has(name) ? `${name} (unknown to ${map.from})` : name);
  node.props = node.props.map((a) => (a.name === '...' ? spread(a, renames) : { ...a, name: inReact(a.name) }));
  node.events = node.events.map((e) => ({ ...e, name: inReact(e.name) }));
  node.slots = node.slots.map((s) => ({ ...s, name: s.name === 'children' ? s.name : inReact(s.name) }));
}

/**
 * What a parent gives has React's names. Spread on a part, it does what it does in React when every name the library has
 * another word for is given under that one.
 */
function spread(a: FormAttr, renames: ReadonlyMap<string, string> | null): FormAttr {
  const { renamed, ...plain } = a;
  if (renames === null || a.value === true) return plain;
  const given = new Map(Object.entries(renamed ?? {}));
  if (given.size === renames.size && [...renames].every(([name, own]) => given.get(name) === own)) return plain;
  // kept apart from what React spreads, in words that say why
  const wrong = [...new Set([...renames.keys(), ...given.keys()])].filter((name) => given.get(name) !== renames.get(name));
  return { ...plain, value: t.callExpression(t.identifier('underOtherNames'), [a.value, ...wrong.map((name) => t.stringLiteral(name))]) };
}

/** Whether a part puts an element on the page, which then takes every attribute there is. */
export const drawsElement = (part: RadixPart): boolean => partIn(VUE_RADIX, part)?.element ?? true;

export const tagOf = ({ pkg, part }: RadixPart): string => `<${pkg.replace(/(^|-)([a-z])/g, (_, __, c: string) => c.toUpperCase())}.${part}>`;

/** The part a component hands the rest of its props to, when that is one of Radix. */
export function partOfRest(c: FormComponent, unit: FormUnit): RadixPart | null {
  let found: RadixPart | null = null;
  walkNode(c.view, {
    node(n) {
      if (n.kind === 'component' && c.rest && n.props.some((a) => a.name === '...' && a.value !== true && t.isIdentifier(a.value, { name: propLocal(c.rest!) }))) found ??= radixPart(n.name, unit.imports);
    },
  });
  return found;
}
