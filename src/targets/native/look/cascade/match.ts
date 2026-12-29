import * as t from '@babel/types';
import { tagsOf } from '../../elements/dynamic.js';
import { attributeOf, textOfAttribute, valueOfAttribute } from '../../elements/file.js';
import { all, any, not, type Formula, type StateOwner } from '../world.js';
import { stateOfHeadless } from '../../libraries/headless.js';
import { alternativesOf, conditionOf, equals, mayBeNothing, Unreadable } from '../read/conditions.js';
import { namesItself, type Compound, type AttributeTest, type Pseudo, type Selector } from '../css/selector.js';
import { printed, printedUpTo, printedWhole } from '../marks.js';
import { asksForEntry, entryBefore, followsInList, position, seenFrom } from '../read/lists.js';
import { bringsChildren } from '../read/handed.js';
import { codeKey, outward, wearing } from '../read/place.js';
import { isAnyTag, isSame, pageTag, standsFor, type LookElement, type Loop, type Outside, type Slot } from '../read/tree.js';
import { componentAround, ownerOf } from '../write/asking.js';

/** What a selector asks that a phone never has, or that nobody can tell while compiling. */
export interface Doubt {
  kind: 'hover' | 'focus' | 'selection' | 'outside' | 'state';
  /** the part of the selector that asks */
  what: string;
  /** the element that has to be in that state; null for one outside of the component */
  at?: LookElement | null;
  /** the element outside has to be under a pointer as well */
  hover?: boolean;
}

/** Hears what a selector asks; `true` as an answer is taken for a yes. */
export interface Doubts {
  (doubt: Doubt): unknown;
  /** the rule is for whatever stands in something: where nobody can tell whether the root of a component does, that is said where the component is used */
  stays?: boolean;
}

const none: Doubts = () => undefined;

/** What hears the doubts about one selector, with what kind of rule it is. `.list *` is for everything in the list, also in other components. */
export const hearing = (selector: Selector, hear: (doubt: Doubt) => unknown = none): Doubts => Object.assign((doubt: Doubt) => hear(doubt), { stays: !namesItself(selector) && selector.combinators[selector.combinators.length - 1] !== ' ' });

/** When an element fits a selector: known now, or a formula of questions to the running app. */
export function matches(selector: Selector, element: LookElement, doubts: Doubts = none): Formula {
  return fits(selector, selector.compounds.length - 1, element, doubts);
}

function fits(selector: Selector, at: number, element: LookElement, doubts: Doubts): Formula {
  const compound = selector.compounds[at];
  if (!compound) return false;
  // what an element has of itself is no question where it does not stand in what the selector says
  const hear: Doubts = at === 0 ? doubts : Object.assign((doubt: Doubt): unknown => (doubt.kind === 'state' && !mayStandThere(selector, at, element) ? undefined : doubts(doubt)), { stays: doubts.stays });
  const own = compoundFits(compound, element, hear, at < selector.compounds.length - 1);
  if (own === false || at === 0) return own;
  const rest = (other: LookElement): Formula => fits(selector, at - 1, other, doubts);
  switch (selector.combinators[at - 1]) {
    case '>':
      return all(own, inside(selector, at - 1, element, doubts));
    case ' ':
      return all(own, somewhereIn(selector, at - 1, element, doubts));
    default: {
      const { before, loop, open } = siblingsBefore(element);
      const near = selector.combinators[at - 1] === '+';
      let isClear = true;
      const each = before.map((slot, i): Formula => {
        const fit = slot.element ? any(rest(slot.element), at === 1 ? rootFits(selector.compounds[0], slot.element, doubts) : false) : false;
        if (!slot.element || fit === false) return false;
        // the one directly before it: whatever stands between has to be missing
        const between = (near ? before.slice(i + 1) : []).map((s) => seenFrom(s, element));
        const when = [seenFrom(slot, element), ...between];
        if (when.includes(null)) isClear = false;
        return when.includes(null) ? false : all(fit, when[0] ?? false, not(any(...between.map((f) => f ?? false))));
      });
      // the entry before it in its own list is the same element, with other data
      if (loop) {
        const fit = rest(element);
        // the entry before it has data of its own: that one is asked, and not this
        const isOwn = asksForEntry(fit, loop);
        const follows = fit === false ? false : isOwn ? entryBefore(element, fit, near) : followsInList(element);
        if (follows === null) isClear = false;
        else each.push(isOwn ? follows : all(fit, follows));
      }
      if (!isClear) doubts({ kind: 'state', what: near ? '+' : '~' });
      const found = any(...each);
      return all(own, found === false && open ? besideRoot(selector, at, element, doubts) : found);
    }
  }
}

/**
 * Whether what stands before an element that cannot see it fits a part of a selector. `.item + .item` at the top of a
 * component is asked on the screen: every element that fits says so there (native-runtime/look-place).
 */
function besideRoot(selector: Selector, at: number, element: LookElement, doubts: Doubts): Formula {
  const beside = selector.compounds[at - 1];
  if (!beside) return false;
  const outside = element.file?.outside;
  const isRoot = !element.parent?.source && !element.probe && !!element.source && !!element.place;
  // each use of the component knows what it stands behind
  const told = (): Formula | null => (isRoot && outside ? outside.told(`${printedUpTo(selector, at)} ${selector.combinators[at - 1]}`, element, (use, hear) => fits({ ...selector, compounds: [...selector.compounds.slice(0, at), ANYTHING] }, at, use, hear)) : null);
  if (isRoot && !markOf(beside) && outside?.knows(beside)) {
    const near = selector.combinators[at - 1] === '+';
    // what stands before it stands in the same box
    const around = at === 1 ? true : fits({ ...selector, compounds: selector.compounds.map((one, i) => (i === at - 1 ? ANYTHING : one)) }, at - 1, element, doubts);
    if (around === false) return false;
    if (isAnything(beside)) return all(around, not({ kind: 'state', key: `${element.start} ${placeState('start', 0, 1)}`, of: element, state: placeState('start', 0, 1) }));
    const itself = compoundFits(beside, element, none);
    const isAlike = itself === true;
    if (itself !== false && !isAlike) doubts({ kind: 'state', what: near ? '+' : '~' });
    else if (outside.usedAs(element) && !isAlone(selector, at - 1, element, [], isAlike)) {
      const said = isAlike ? null : told();
      if (said !== null) return said;
      doubts({ kind: 'state', what: near ? '+' : '~' });
    }
    if (!isAlike) return false;
    const state = `beside ${near ? '+' : '~'} ${printed(beside)}`;
    return all(around, { kind: 'state', key: `${element.start} ${state}`, of: element, state });
  }
  if (isAlone(selector, at - 1, element)) return false;
  const said = told();
  if (said !== null) return said;
  // `{children}` before it may be, or end in, what is asked for
  const isNamed = beside.classes.length + beside.attributes.length > 0 && !markOf(beside);
  if (isNamed && !isRoot && outside?.knows(beside) && outside.strangers(beside, element, false)) return doubts({ kind: 'state', what: selector.combinators[at - 1] ?? '~' }) === true;
  return outsider(beside, null, doubts);
}

/**
 * Whether a component of the project fits by what its outermost element always has: `<Checkbox disabled />` that draws
 * `<button className="peer" {...props} />`. Of the rest of what is asked, the use only knows what it hands over.
 */
function rootFits(compound: Compound | undefined, element: LookElement, doubts: Doubts): Formula {
  const outside = element.file?.outside;
  const name = compound && (markOf(compound) ?? compound.classes[0]);
  if (!name || element.tag !== null || element.classes.has(name) || !outside?.isOurs(element)) return false;
  const has = outside.has(element, { ...ANYTHING, classes: [name] }, true);
  if (has === null) doubts({ kind: 'state', what: `.${name}` });
  return has === true && compoundFits(withoutClass(compound, name), element, doubts, true);
}

/** What a part of a selector asks besides a class: `:where(.peer):disabled` without the peer. */
const withoutClass = (compound: Compound, name: string): Compound => ({
  ...compound,
  classes: compound.classes.filter((one) => one !== name),
  pseudos: compound.pseudos.flatMap((pseudo) => {
    const of = pseudo.of?.map((s) => ({ ...s, compounds: s.compounds.map((one) => withoutClass(one, name)) }));
    return of?.some((s) => s.compounds.every(isAnything)) && /^(?:is|where)$/.test(pseudo.name) ? [] : [of ? { ...pseudo, of } : pseudo];
  }),
});

const ANYTHING: Compound = { tag: null, ids: [], classes: [], attributes: [], pseudos: [] };
const isAnything = (one: Compound): boolean => !one.tag && !one.ids.length && !one.classes.length && !one.attributes.length && !one.pseudos.length;

/** What an element asks of the ones before it: that the next one, or any, is of this kind; null for a state of another kind. */
export function besideIn(state: string): { kind: string; near: boolean } | null {
  const [, how, kind] = /^beside ([+~]) (.*)$/s.exec(state) ?? [];
  return kind === undefined ? null : { kind, near: how === '+' };
}

/** The tags that are looked for on the screen in what an element is given: a component of any package may draw one. */
const SEEN_TAGS: ReadonlySet<string> = new Set(['svg']);

/** `:has(> svg)`, which the element can look for in itself (native-runtime/look-place); null for anything else. */
function seenTag({ compounds: [only, ...more], leading }: Selector): string | null {
  const isPlain = !!only?.tag && !more.length && leading === '>' && !(only.ids.length + only.classes.length + only.attributes.length + only.pseudos.length);
  return isPlain && SEEN_TAGS.has(only.tag!) ? only.tag : null;
}

/** The tag an element asks for right in itself; null for a state of another kind. */
export const insideIn = (state: string): string | null => /^inside (\w+)$/.exec(state)?.[1] ?? null;

/**
 * Whether nothing before an element at the top of its component fits a part of a selector (`peer`) in any place that uses
 * the component. False as well when some of what stands there cannot be seen.
 */
function isAlone(selector: Selector, at: number, element: LookElement, seen: readonly LookElement[] = [], butItself = false): boolean {
  const outside = element.file?.outside;
  const own = butItself && element.source ? ownerOf(element.source.path) : null;
  const isItself = (one: LookElement): boolean => !!own && !!one.source && !!one.file && outside?.componentIs(one, own) === true;
  const compound = selector.compounds[at];
  const uses = seen.includes(element) ? null : outside?.usedAs(element);
  if (!outside || !compound || !uses) return false;
  return uses.every((use) => {
    const { before, loop, open } = siblingsBefore(use);
    if (loop && !own) return false;
    if (open) return !before.length && isAlone(selector, at, use, [...seen, element], butItself);
    let isClear = true;
    const isOther = before.every(({ element: one }) => !!one && (isItself(one) || fits(selector, at, one, () => void (isClear = false)) === false && !(one.tag === null && outside.isOurs(one) && outside.has(one, compound, true) !== false)));
    return isOther && isClear;
  });
}

/** Whether an element may stand where the parts of a selector before one of them want it: false only when that is certain. */
function mayStandThere(selector: Selector, at: number, element: LookElement): boolean {
  let isOpen = false;
  const quiet: Doubts = () => void (isOpen = true);
  const how = selector.combinators[at - 1];
  const found = how === '>' ? inside(selector, at - 1, element, quiet) : how === ' ' ? somewhereIn(selector, at - 1, element, quiet) : true;
  return found !== false || isOpen;
}

/** Whether the box right around an element fits one part of a selector. */
function inside(selector: Selector, at: number, element: LookElement, doubts: Doubts): Formula {
  const { parent } = element;
  if (!parent) return false;
  const part = standsFor(element);
  if (part) return inside(selector, at, part, doubts);
  const found = fits(selector, at, parent, doubts);
  const holder = parent.source && parent.tag === null ? parent : null;
  return beyond(selector, at, element, parent.source ? null : element, holder ? [holder] : [], found, doubts, (place, hear) => fits(selector, at, place, hear), true);
}

/** Whether something around an element fits one part of a selector, however far away. `seen`: components it went through. */
function somewhereIn(selector: Selector, at: number, element: LookElement, doubts: Doubts, seen: readonly LookElement[] = []): Formula {
  const around: Formula[] = [];
  const components: LookElement[] = [];
  let top = element;
  for (let up = element.parent; up; up = up.parent) {
    around.push(fits(selector, at, up, doubts));
    if (!up.source) continue;
    top = up;
    if (up.tag === null) components.push(up);
  }
  const found = any(...around);
  return beyond(selector, at, seen.length ? null : element, seen.includes(top) ? null : top, components, found, doubts, (place, hear) => any(fits(selector, at, place, hear), somewhereIn(selector, at, place, hear, [...seen, top])));
}

/**
 * The same question past the edge of the component: `top` is asked where the component is used, and counts when all the
 * places answer alike. `asking` is the element the rule may be for, while it is still the one that asks. A condition of
 * one of them cannot be asked in here, so that is a doubt, and so is a component that may put what is asked for around the
 * element. `isNear`: only the box right around it is asked, which in a component is the one that shows its children.
 */
function beyond(selector: Selector, index: number, asking: LookElement | null, top: LookElement | null, components: readonly LookElement[], found: Formula, doubts: Doubts, ask: (place: LookElement, hear: Doubts) => Formula, isNear = false): Formula {
  // what is asked for was found right here, at times: that one is meant
  if (found !== false) return found;
  const compound = selector.compounds[index];
  if (!compound) return false;
  let page: LookElement | null = top;
  while (page?.source) page = page.parent;
  const outside = page?.outside ?? components[0]?.file?.outside;
  // the browser's own rules are about nothing a project names
  if (!outside?.knows(compound)) return outsider(compound, asking, doubts);
  const { at, open: isOpen } = top?.source ? outside.around(top) : { at: [], open: false };
  // markup that is handed on out of sight stands in something that shows what it is handed, and in nothing else
  const open = isOpen && (!top || outside.mayHold(compound, top));
  const places: readonly (LookElement | null)[] = isNear
    ? [...at, ...components.map((one) => ({ in: one, through: asking?.through }))].flatMap((one): readonly (LookElement | null)[] => (one ? (outside.holding(one.in, one.through) ?? [one.in]) : [null]))
    : at.map((one) => one && one.in);
  // what a group says of itself can be asked when the app runs, wherever the component is used
  const told = asking ? groupSays(compound, asking) : null;
  // a component beside it in the markup puts something around what it is given: always, or this component cannot be told
  const bringing = isNear ? [] : components.filter((one) => outside.brings(one, compound));
  if (bringing.some((one) => outside.holding(one)?.every((place) => isCertainAt(selector, index, place)))) return true;
  const mark = !told && !bringing.length && asking && !isNear && index === 0 && selector.combinators[0] === ' ' ? markSays(compound, asking, outside) : null;
  let isSure = true;
  // a place under a pointer is one a phone never has, which is no doubt about the place
  const unsure: Doubts = (doubt) => (isHand(doubt) ? doubts(doubt) : void (isSure = false));
  const answers = places.map((place): Formula => (place ? ask(place, told ? none : unsure) : false));
  if (answers.length && !open && answers.every((answer) => answer === true)) return true;
  if (told) return told;
  // a component it is handed to puts elements of its own around it: `<Frame><Bar /></Frame>`
  const holders = [...bringing, ...places.flatMap((place) => (place?.source && place.tag === null ? [place] : []))];
  const isClear = isSure && !open && answers.every((answer) => answer === false) && !holders.some((c) => outside.brings(c, compound));
  if (isClear) return outsider(compound, asking, doubts);
  if (mark) return mark;
  const use = asking ? placeSays(selector, index, asking, components.length > 0 || !!top?.elsewhere || (!!asking.source && !componentAround(asking.source.path)), outside, isNear) : null;
  if (use) return use;
  if (doubts.stays) return false;
  return doubts({ kind: 'outside', what: classesIn(compound)[0] ?? (compound.tag ? `<${compound.tag}>` : `[${compound.attributes[0]?.name ?? '*'}]`), at: null, hover: asksHover(compound) }) === true;
}

/** Whether an element, or one around it in the same component, always fits a part of a selector. */
function isCertainAt(selector: Selector, index: number, element: LookElement): boolean {
  for (let up: LookElement | null = element; up?.source; up = up.parent) if (fits(selector, index, up, none) === true) return true;
  return false;
}

/**
 * A `group` or a `peer` that stands outside the component. What a group says of itself in its attributes is asked when the
 * app runs (write/groups.ts), by the element `inside` it; anything else nobody can see from here.
 */
function outsider(compound: Compound | undefined, inside: LookElement | null, doubts: Doubts): Formula {
  const told = compound && inside ? groupSays(compound, inside) : null;
  if (!compound || told) return told ?? false;
  const named = markOf(compound);
  return !!named && doubts({ kind: 'outside', what: named, at: null, hover: asksHover(compound) }) === true;
}

/** The `group/item` or `peer` a compound names. */
const markOf = (compound: Compound): string | undefined => classesIn(compound).find((c) => /^(?:group|peer)(?:\/|$)/.test(c));
const asksHover = (compound: Compound): boolean => compound.pseudos.some((p) => p.name === 'hover');

/** What a selector asks a group outside of the component, when that is only what its attributes are. */
function groupSays(compound: Compound, inside: LookElement): Formula | null {
  const name = markOf(compound);
  if (!name?.startsWith('group') || inside.probe || !inside.source || !inside.file) return null;
  const tests = testsIn(compound, name);
  if (!tests?.length) return null;
  return all(...tests.map((test): Formula => ({ kind: 'state', key: `around ${name} ${test.name}=${test.operator ? JSON.stringify(test.value) : ''}`, of: inside, state: `around ${JSON.stringify([name, test.name, test.operator ? test.value : null])}` })));
}

/** What any other element outside of the component is, asked when the app runs: `.frame[data-paused] .dot` (see marks.ts). */
function markSays(compound: Compound, inside: LookElement, outside: Outside): Formula | null {
  if (inside.probe || !inside.source || !inside.file) return null;
  const name = outside.mark(compound);
  return name === null ? null : { kind: 'state', key: `mark ${name}`, of: inside, state: `mark ${name}` };
}

/**
 * What stands around an element where nothing in its own component does, asked when the app runs (see uses.ts): by the
 * component for its root, and around the element itself when that is handed over. Null when some place cannot tell.
 */
function placeSays(selector: Selector, index: number, inside: LookElement, isHanded: boolean, outside: Outside, isNear: boolean): Formula | null {
  if (inside.probe || !inside.source || !inside.file) return null;
  const name = outside.use(selector, index, inside, isNear, isHanded);
  if (name === null) return null;
  const state = `${isHanded ? 'here' : 'use'} ${name}`;
  return { kind: 'state', key: `${state} ${inside.start}`, of: inside, state };
}

/** Whether an element fits a selector up to one part of it. */
export const fitsUpTo = (selector: Selector, at: number, element: LookElement, hear: (doubt: Doubt) => void): Formula => fits(selector, at, element, hear);

/** Whether a doubt is about a pointer or a keyboard, which a phone does not have: the answer is no. */
export const isHand = ({ kind }: Doubt): boolean => kind === 'hover' || kind === 'focus' || kind === 'selection';

/** What a component asks the place it is used in, or an element the one it is handed to; null for a state of another kind. */
export function useIn(state: string): { name: string; isHanded: boolean } | null {
  const [, how, name] = /^(use|here) (.*)$/s.exec(state) ?? [];
  return name === undefined ? null : { name, isHanded: how === 'here' };
}

/** What a state looks for inside an element; null for a state of another kind. */
export const heldIn = (state: string): string | null => (state.startsWith('has ') ? state : null);

/** The part of a selector a state asks for around the component; null for a state of another kind. */
export const markIn = (state: string): string | null => (state.startsWith('mark ') ? state.slice('mark '.length) : null);

/** The attributes a compound asks for besides one class, also inside `:is()` and `:where()`; null when it asks for more. */
function testsIn(compound: Compound, name: string): AttributeTest[] | null {
  if (compound.tag || compound.ids.length || compound.classes.some((c) => c !== name)) return null;
  const tests = [...compound.attributes];
  if (tests.some((test) => !/^(?:data|aria)-/.test(test.name) || (test.operator && test.operator !== '=') || test.ignoreCase)) return null;
  for (const { name: pseudo, of } of compound.pseudos) {
    const [only, ...more] = of ?? [];
    const [inner, ...others] = only?.compounds ?? [];
    if ((pseudo !== 'is' && pseudo !== 'where') || !inner || more.length || others.length) return null;
    const own = testsIn(inner, name);
    if (!own) return null;
    tests.push(...own);
  }
  return tests;
}

/** The group and the attribute a state asks for; null for a state of another kind. */
export function groupOf(state: string): { group: string; name: string; value: string | null } | null {
  if (!state.startsWith('around ')) return null;
  const [group = '', name = '', value = null] = JSON.parse(state.slice('around '.length)) as [string, string, string | null];
  return { group, name, value };
}

/** Every class a part of a selector names, also inside `:is()`. */
export function classesIn(compound: Compound): string[] {
  return [...compound.classes, ...compound.pseudos.flatMap((p) => p.of?.flatMap((s) => s.compounds.flatMap(classesIn)) ?? [])];
}

/** The elements before one under the same parent; `open` when some of them cannot be seen. */
function siblingsBefore(element: LookElement): { before: readonly Slot[]; loop: Loop | null; open: boolean } {
  const { file, parent } = element;
  if (element.probe) return { before: [{ element, when: true, outer: true, each: true, loop: null, path: null }], loop: null, open: false };
  if (!file || !parent?.source) return { before: [], loop: null, open: true };
  const slots = file.childrenOf(parent);
  const at = slots.findIndex((s) => isSame(s.element, element));
  const before = slots.slice(0, Math.max(0, at));
  return { before, loop: slots[at]?.loop ?? null, open: at === -1 || before.some((s) => !s.element) };
}

/** When an element is what one part of a selector asks by itself; null when that cannot be told here. `isNo`: a doubt that is as good as a no. */
export function fitsBySelf(compound: Compound, element: LookElement, isNo: (doubt: Doubt) => boolean = () => false): Formula | null {
  let isClear = true;
  const fits = compoundFits(compound, element, (doubt) => void (isClear &&= isNo(doubt)), true);
  return isClear ? fits : null;
}

/** `isAround`: the element is asked for what stands in it. What it is given classes for itself is looked up with those (write/classes.ts). */
function compoundFits(compound: Compound, element: LookElement, doubts: Doubts, isAround = false): Formula {
  const isTag = compound.tag === null || compound.tag === pageTag(element) || (isAnyTag(element) && tagSays(compound.tag, element, doubts));
  if (isTag === false || element.file?.ctx.elements.get(element.start)?.isNoElement) return false;
  const parts: Formula[] = [isTag];
  for (const name of compound.classes) {
    const there = any(element.classes.get(name) ?? false, isAround && handedClass(name, element));
    if (there === false) return false;
    parts.push(there);
  }
  for (const id of compound.ids) parts.push(attributeFits({ name: 'id', operator: '=', value: id, ignoreCase: false }, element) ?? false);
  if (compound.pseudos.length && compound.attributes.some((test) => attributeFits(test, element) === false)) return false;
  // what is certain comes first, so that a doubt is only raised about an element the rest fits
  for (const pseudo of [...compound.pseudos].sort((a, b) => Number(!!b.of) - Number(!!a.of))) {
    const fit = isAround && element.tag === null && element.file?.outside?.isOurs(element) ? givenFits(pseudo, element, doubts) : pseudoFits(pseudo, element, doubts);
    if (fit === false) return false;
    parts.push(fit);
  }
  for (const test of compound.attributes) {
    const fit = attributeFits(test, element);
    if (fit === null) doubts({ kind: 'state', what: `[${test.name}${test.operator ? `${test.operator}"${test.value}"` : ''}]` });
    if (fit === false || fit === null) return false;
    parts.push(fit);
  }
  return all(...parts);
}

/** Whether text with holes in it can come out as these words. */
function canSay({ quasis }: t.TemplateLiteral, words: string): boolean {
  const fixed = quasis.map(({ value }) => value.cooked ?? '');
  let at = 0;
  for (const part of fixed) {
    const found = words.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return words.startsWith(fixed[0] ?? '') && words.endsWith(fixed.at(-1) ?? '');
}

/** Whether an element whose tag is a value is this one: `h2` for `<Tag>` with `h${level}` in it. */
function tagSays(tag: string, { source, place, file }: LookElement, doubts: Doubts): Formula {
  if (!source || !place || !file || tagsOf(file.view, source.node.openingElement.name)?.has(tag) === false) return false;
  try {
    const each = alternativesOf(t.identifier(source.name), place).map(({ node, place: from, when }): Formula | null => {
      if (!t.isStringLiteral(node) && node.loc && tagsOf(from.view, node)?.has(tag) === false) return false;
      // `h${level}` is a heading, whatever the level is
      if (t.isTemplateLiteral(node) && !canSay(node, tag)) return false;
      const is = equals(node, tag, from);
      return is && all(when, is);
    });
    if (!each.includes(null)) return any(...each.map((one) => one ?? false));
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
  }
  doubts({ kind: 'state', what: `<${tag}>` });
  return false;
}

/** `className={className}`: whether a class that some use of the component hands over is the one it got. */
function handedClass(name: string, element: LookElement): Formula {
  const { place, file, tag } = element;
  if (tag === null || !place || !element.source) return false;
  return any(
    ...(file?.outside?.handed(element, name) ?? []).map(({ code, when }): Formula => {
      const own = outward(code, place);
      return own ? all(when, wearing(own, place, name)) : false;
    }),
  );
}

/** React's names of the attributes that have another one in HTML. */
const NAMES: Readonly<Record<string, string>> = { for: 'htmlFor', class: 'className', readonly: 'readOnly', contenteditable: 'contentEditable', tabindex: 'tabIndex', maxlength: 'maxLength', colspan: 'colSpan' };
const THEMES = /^data-(?:theme|mode|color-scheme|color-mode|bs-theme)$/;

/** When an element has an attribute with a value like this; null when nobody can tell. */
export function attributeFits(test: AttributeTest, element: LookElement): Formula | null {
  if (!element.source || !element.place) {
    // the page itself: only its theme is known
    if (element.tag === 'html' && element.classes.size && THEMES.test(test.name) && test.operator) return test.value === 'dark' ? { kind: 'dark', key: 'dark' } : test.value === 'light' ? not({ kind: 'dark', key: 'dark' }) : false;
    return false;
  }
  const { node } = element.source;
  const variable = test.name === 'style' && (test.operator === '*=' || test.operator === '^=') ? /^\s*(--[\w-]+)\s*(:?)\s*$/.exec(test.value) : null;
  if (variable) return setsVariable(element, variable[1] ?? '', variable[2] === ':');
  // the attribute says how it starts, and a press on the summary goes on from there
  if (test.name === 'open' && element.tag === 'details' && !test.operator && hasPartStates(element)) return { kind: 'state', key: `${element.start} open`, of: element, state: 'open' };
  const written = attributeOf(node, NAMES[test.name] ?? test.name);
  if (!written) return throughSpread(test, element);
  const value = valueOfAttribute(written);
  const { place } = element;
  // `disabled={false}` leaves the attribute out; `data-on={false}` writes the word false
  const spelled = /^(?:data|aria)-/.test(test.name);
  try {
    if (!test.operator) {
      return any(
        ...alternativesOf(value, place).map(({ node: at, place: there, when, name }): Formula => {
          if (t.isIdentifier(at, { name: 'undefined' }) || t.isNullLiteral(at)) return false;
          if (t.isBooleanLiteral(at)) return spelled || at.value ? when : false;
          if (t.isLiteral(at)) return when;
          // by its name where it has one: what `const { open } = useMenu()` stands for is not called again
          const { node: asked, place: from } = name ?? { node: at, place: there };
          return all(when, isBoolean(at, element) ? (spelled ? true : conditionOf(asked, from)) : mayBeNothing(at, there) ? conditionOf(asked, from) : true);
        }),
      );
    }
    if (test.operator === '=') {
      if (spelled && (test.value === 'true' || test.value === 'false')) {
        const wants = test.value === 'true';
        return any(
          ...alternativesOf(value, place).map(({ node: at, place: there, when, name }): Formula => {
            if (t.isStringLiteral(at)) return at.value === test.value ? when : false;
            if (t.isIdentifier(at, { name: 'undefined' }) || t.isNullLiteral(at)) return false;
            const { node: asked, place: from } = name ?? { node: at, place: there };
            const holds = conditionOf(asked, from);
            return all(when, wants ? holds : not(holds));
          }),
        );
      }
      // a yes or no is written as a word, or as nothing at all: `hidden` is there with "", and never "until-found"
      if (isBoolean(value, element, true)) return !spelled && test.value === '' ? conditionOf(value, place) : false;
      return equals(value, test.value, place);
    }
    const each = alternativesOf(value, place);
    if (!each.every((a) => t.isStringLiteral(a.node))) return null;
    return any(...each.map((a) => (t.isStringLiteral(a.node) && holdsText(test, a.node.value) ? a.when : false)));
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}

/** `[style*="--speed"]`: whether the `style` of an element sets a variable of CSS. `whole`: that one, and none that starts with it. */
function setsVariable(element: LookElement, name: string, whole: boolean): Formula | null {
  const { place, inline, file, tag } = element;
  // what the markup of a component sets is asked there
  if (tag === null && file?.outside?.isOurs(element)) return false;
  if (!place) return null;
  return any(
    ...inline.map((item): Formula => {
      if (item.kind === 'set') return (whole ? item.name === name : item.name.startsWith(name)) ? item.when : false;
      // an object that is only known when the app runs is asked there
      const names = [...(file?.outside?.variablesOf(element) ?? [])].filter((one) => (whole ? one === name : one.startsWith(name)));
      return all(item.when, any(...names.map((one): Formula => ({ kind: 'test', key: `${codeKey(item.code, place)} sets ${one}`, code: t.arrayExpression([item.code]), said: { name: one, value: null } }))));
    }),
  );
}

function holdsText({ operator, value, ignoreCase }: AttributeTest, text: string): boolean {
  const [a, b] = ignoreCase ? [text.toLowerCase(), value.toLowerCase()] : [text, value];
  if (operator === '~=') return a.split(/\s+/).includes(b);
  if (operator === '|=') return a === b || a.startsWith(`${b}-`);
  if (operator === '^=') return a.startsWith(b);
  if (operator === '$=') return a.endsWith(b);
  return a.includes(b);
}

/** Whether an expression may be a yes or no by its type; `always`: and nothing else, but for not being given. */
function isBoolean(node: t.Expression, element: LookElement, always = false): boolean {
  if (t.isUnaryExpression(node, { operator: '!' }) || (t.isBinaryExpression(node) && /^(?:[<>=!]=*|in|instanceof)$/.test(node.operator))) return true;
  const ctx = element.file?.ctx;
  const type = ctx?.oracle.typeOfExpression(ctx.file, node.loc);
  const some = (x: t.TSType): boolean => t.isTSBooleanKeyword(x) || (t.isTSLiteralType(x) && t.isBooleanLiteral(x.literal)) || (t.isTSUnionType(x) && (always ? x.types.every((one) => some(one) || t.isTSUndefinedKeyword(one) || t.isTSNullKeyword(one)) : x.types.some(some)));
  return !!type && some(type);
}

/** An attribute that may come with `{...props}`: `disabled` is `props.disabled` when the type has it. */
function throughSpread(test: AttributeTest, element: LookElement): Formula | null {
  // the component an element with a spread becomes hides itself (native-runtime/element-props)
  if (test.name === 'hidden') return false;
  if (!element.spreads.length) return ownState(test, element);
  const ctx = element.file?.ctx;
  const name = NAMES[test.name] ?? test.name;
  const holder = element.spreads.findLast((s) => ctx?.oracle.mayHoldProperty(ctx.file, s.loc, name));
  if (!holder) {
    if (!/^(?:data|aria)-/.test(test.name)) return false;
    // no type says that a component takes `data-selected`, and any may be given it
    return tellsState(element) || element.file?.slotOf(element) ? ownState(test, element) : (saidOf(test, element) ?? ownState(test, element));
  }
  const code = t.isValidIdentifier(name) ? t.memberExpression(holder, t.identifier(name)) : t.memberExpression(holder, t.stringLiteral(name), true);
  if (!element.place) return null;
  if (!test.operator || test.value === 'true') return conditionOf(code, element.place);
  return test.operator === '=' ? equals(code, test.value, element.place) : null;
}

/** Whether the props an element is given have an attribute, asked when it runs. */
function saidOf({ name, operator, value }: AttributeTest, element: LookElement): Formula | null {
  const { place } = element;
  if (!place || (operator && operator !== '=')) return null;
  const given = element.spreads.map((spread) => outward(spread, place));
  if (!given.every((code) => code !== null)) return null;
  const code = t.arrayExpression(given);
  return { kind: 'test', key: `${codeKey(code, place)} says ${name}${operator ? `=${value}` : ''}`, code, said: { name, value: operator ? value : null } };
}

/** A component of a library sets attributes of its own (`data-state`), which only it knows. */
function ownState(test: AttributeTest, element: LookElement): Formula | null {
  // what is written on a component of the project is a prop, and its own elements say what they have
  if (!/^(?:data|aria)-/.test(test.name) || element.file?.outside?.isOurs(element)) return false;
  // a part gives its attributes to the child that is drawn in its place
  const slot = element.file?.slotOf(element);
  if (slot) return partState(test, slot);
  if (element.tag !== null) return false;
  // `<Fragment key={id}>` is nothing on the page
  if (/^(?:React\.)?(?:Fragment|Suspense|StrictMode|Profiler|Activity)$/.test(element.source?.name ?? '')) return false;
  return partState(test, element);
}

/**
 * The parts morph writes for a library (native-runtime/lib-*) tell their own `style` the state they are in, so
 * `data-[state=open]` and its like are asked there. Null for anything else, which only the library knows.
 */
function partState({ name, operator, value }: AttributeTest, element: LookElement): Formula | null {
  if (!hasPartStates(element)) return null;
  if (!tellsState(element)) return false;
  const state = (kind: string): Formula => stateOf(element, kind);
  const from = hostFrom(element);
  // the older way of Headless UI to say its states, which its plugin for Tailwind asks (`ui-open:`)
  const isListed = name === 'data-headlessui-state' && operator === '~=';
  if (operator && operator !== '=' && !isListed) return null;
  if (from.startsWith('helper:lib-headless-') && (!operator || value === 'true' || isListed)) {
    const held = stateOfHeadless(partName(element), isListed ? `data-${value}` : name);
    if (held !== null) return held ? state(held) : false;
  }
  // a tooltip opens after a long press, which is the delay, and says so
  if (name === 'data-state' && operator && value === (/^helper:lib-tooltip$/.test(hostFrom(element)) ? 'open' : 'delayed-open')) return false;
  if (name === 'data-state' && operator && value === 'instant-open') return false;
  if (name === 'data-state' && operator) {
    const found = STATES[value];
    return found ? (found[1] ? state(found[0]) : not(state(found[0]))) : null;
  }
  // a toast follows the finger that swipes it by itself (native-runtime/lib-toast)
  if (name === 'data-swipe') return false;
  if (name === 'data-orientation' && operator) return value === 'horizontal' || value === 'vertical' ? state(value) : null;
  if ((name === 'data-side' || name === 'data-vaul-drawer-direction') && operator) {
    const side = SIDES[value];
    return side ? state(side) : false;
  }
  const flag = FLAGS[name];
  if (flag && (!operator || value === 'true')) return state(flag);
  // a part of UI SDK has whatever attributes its primitive gives it, and tells them all
  return !isSdkPart(element) ? null : isAuthors(name, element) ? false : state(saidState(name, operator ? value : null));
}

/** Whether the author puts an attribute on elements of the file: what is written on one is not what a primitive says of another. */
function isAuthors(name: string, { file }: LookElement): boolean {
  if (!file) return false;
  let all = written.get(file);
  if (!all) written.set(file, (all = new Set(file.elements.flatMap(({ source }) => source?.node.openingElement.attributes.flatMap((one) => (t.isJSXAttribute(one) && t.isJSXIdentifier(one.name) ? [one.name.name] : [])) ?? []))));
  return all.has(name);
}
const written = new WeakMap<object, Set<string>>();

/** Whether an attribute is one that the parts of a library have, by what they are in. */
export const isOfParts = (name: string): boolean => /^data-(?:state|orientation|side)$/.test(name) || name in FLAGS;

/** Whether a part is in a state, as a condition. */
export const stateOf = (of: StateOwner, state: string): Formula => ({ kind: 'state', key: `${of.start} ${state}`, of, state });

const isSdkPart = (element: LookElement): boolean => element.file?.ctx.elements.get(element.start)?.host?.from === 'helper:sdk-parts';

/** An attribute as a state of a part: `dataCopied` for `[data-copied]`, `dataStatusFailed` for `[data-status="failed"]` (native-runtime/sdk-draw). */
const saidState = (name: string, value: string | null): string => (value === null ? name : `${name}-${value}`).replace(/[^\w]+(\w?)/g, (_, letter: string) => letter.toUpperCase());

/** Whether a part tells a state: one of those every part has, or an attribute of its own. */
export const isPartState = (state: string): boolean => PART_STATES.has(state) || /^(?:data|aria)[A-Z]/.test(state);

/** Whether a part tells a state of its own to who asks (`onState`): a finger on it only where the library has a name for that. */
export const isTold = (element: LookElement, state: string): boolean => hasPartStates(element) && isPartState(state) && (state !== 'pressed' || hostFrom(element).startsWith('helper:lib-headless-'));

/** `<details>` and its `<summary>` open and close by themselves, as the parts of a library do. */
const DETAILS = 'helper:element-details';

const hostFrom = (element: LookElement): string => element.file?.ctx.elements.get(element.start)?.host?.from ?? '';
const partName = (element: LookElement): string => element.file?.ctx.elements.get(element.start)?.host?.part ?? '';

/** Parts that are a link or their child, which no library gives a state. */
const STATELESS = /^helper:lib-(?:slot|next-[\w-]+|(?:react|tanstack)-router|aspect-ratio|visually-hidden)$/;
const tellsState = (element: LookElement): boolean => hasPartStates(element) && !STATELESS.test(hostFrom(element));

/** Whether an element is a part whose `style` and `textStyle` can be functions of its state. */
export function hasPartStates(element: LookElement): boolean {
  // the host of a tag is settled after the first look at its style
  const from = element.file?.ctx.elements.get(element.start)?.host?.from ?? (element.source && /^(?:details|summary)$/.test(element.tag ?? '') ? DETAILS : '');
  return from === 'helper:sdk-parts' || from === DETAILS || (from.startsWith('helper:lib-') && from !== 'helper:lib-label');
}

const STATES: Readonly<Record<string, readonly [string, boolean]>> = {
  open: ['open', true], closed: ['open', false], checked: ['checked', true], unchecked: ['checked', false], indeterminate: ['indeterminate', true],
  active: ['active', true], 'delayed-open': ['open', true], inactive: ['active', false], on: ['on', true], off: ['on', false],
};
/** The states a part gives to its `style`, by the names of native-runtime/lib-state. */
const PART_STATES: ReadonlySet<string> = new Set(['pressed', 'open', 'checked', 'indeterminate', 'active', 'on', 'highlighted', 'selected', 'placeholder', 'disabled', 'horizontal', 'vertical', 'sideTop', 'sideRight', 'sideBottom', 'sideLeft', 'closed', 'enter', 'leave', 'transition']);

const SIDES: Readonly<Record<string, string>> = { top: 'sideTop', right: 'sideRight', bottom: 'sideBottom', left: 'sideLeft' };
const FLAGS: Readonly<Record<string, string>> = {
  'data-disabled': 'disabled', 'aria-disabled': 'disabled', 'data-highlighted': 'highlighted', 'data-selected': 'selected', 'data-placeholder': 'placeholder', 'aria-selected': 'selected',
  'aria-checked': 'checked', 'aria-expanded': 'open', 'aria-pressed': 'on',
};

/** The fields a phone's keyboard writes in: only those have the focus there. */
export function isTyped({ tag, source }: LookElement): boolean {
  if (tag === 'textarea') return true;
  return tag === 'input' && !!source && !/^(?:checkbox|radio|range|file|color|submit|reset|button|image|hidden)$/.test(textOfAttribute(source.node, 'type') ?? '');
}

/** The same of a component of the project, for what stands beside it or in it: what is not said where it is used only its own markup knows. */
function givenFits(pseudo: Pseudo, element: LookElement, doubts: Doubts): Formula {
  const { name } = pseudo;
  const isField = element.file?.outside?.isField(element) ?? false;
  if (/^focus(?:-visible)?$/.test(name) && isField) return { kind: 'state', key: `${element.start} focused`, of: element, state: 'focused' };
  const attribute = name === 'checked' ? 'checked' : name === 'placeholder-shown' && isField ? 'value' : null;
  const written = attribute && element.source ? attributeOf(element.source.node, attribute) : undefined;
  if (written && element.place) {
    const holds = conditionOf(valueOfAttribute(written), element.place);
    return name === 'checked' ? holds : not(holds);
  }
  if (!attribute && name !== 'placeholder-shown' && !OF_FIELDS.test(name)) return pseudoFits(pseudo, element, doubts);
  doubts({ kind: 'state', what: `:${name}` });
  return false;
}

function pseudoFits(pseudo: Pseudo, element: LookElement, doubts: Doubts): Formula {
  const { name, of, argument } = pseudo;
  const has = (attribute: string): Formula => {
    const fit = attributeFits({ name: attribute, operator: null, value: '', ignoreCase: false }, element);
    if (fit === null) doubts({ kind: 'state', what: `:${name}` });
    return fit ?? false;
  };
  const state = (kind: string): Formula => (element.source ? { kind: 'state', key: `${element.start} ${kind}`, of: element, state: kind } : false);
  if (of) {
    if (name === 'is' || name === 'where') return any(...of.map((s) => matches(s, element, doubts)));
    if (name === 'not') return not(any(...of.map((s) => matches(s, element, doubts))));
    if (name === 'has') return any(...of.map((s) => holds(s, element, doubts)));
    return false;
  }
  const place = (from: 'start' | 'end', step: number, offset: number, ofType = false): Formula => {
    const fit = position(element, from, step, offset, ofType);
    // what stands beside the outermost element of a component is asked on the screen
    if (fit === null && !ofType && !element.probe && element.source && canTell(step)) return state(placeState(from, step, offset));
    if (fit === null) doubts({ kind: 'state', what: `:${name}${argument ? `(${argument})` : ''}` });
    return fit ?? false;
  };
  switch (name) {
    case 'root':
    case 'host':
      return element.tag === 'html' && !element.source;
    case 'scope':
      return true;
    case 'hover':
      return doubts({ kind: 'hover', what: ':hover', at: element }) === true;
    case 'focus':
    case 'focus-visible':
      if (isTyped(element)) return state('focused');
      if (element.source) doubts({ kind: 'focus', what: `:${name}` });
      return false;
    case 'focus-within':
      return holdsField(element) ? state('focus-within') : false;
    case 'active':
      return state('pressed');
    case 'disabled':
      return has('disabled');
    case 'enabled':
      return not(has('disabled'));
    case 'checked':
      return checked(element) ?? state('checked');
    case 'indeterminate':
      return state('indeterminate');
    case 'required':
      return has('required');
    case 'optional':
      return not(has('required'));
    case 'read-only':
      return has('readonly');
    case 'placeholder-shown':
      return isEmptyField(element) ?? state('placeholder-shown');
    case 'open':
      return has('open');
    case 'first-child':
      return place('start', 0, 1);
    case 'last-child':
      return place('end', 0, 1);
    case 'only-child':
      return all(place('start', 0, 1), place('end', 0, 1));
    case 'first-of-type':
      return place('start', 0, 1, true);
    case 'last-of-type':
      return place('end', 0, 1, true);
    case 'only-of-type':
      return all(place('start', 0, 1, true), place('end', 0, 1, true));
    case 'nth-child':
    case 'nth-last-child':
    case 'nth-of-type':
    case 'nth-last-of-type': {
      const [step, offset] = counted(argument ?? '');
      return place(name.includes('last') ? 'end' : 'start', step, offset, name.endsWith('type'));
    }
    case 'empty': {
      const isEmpty = holdsNothing(element);
      if (isEmpty === null) doubts({ kind: 'state', what: ':empty' });
      return isEmpty ?? false;
    }
    case 'dir':
      return argument === 'rtl' ? { kind: 'rtl', key: 'rtl' } : not({ kind: 'rtl', key: 'rtl' });
    case 'link':
    case 'any-link':
      return has('href');
    case 'defined':
      return true;
    default:
      if (OF_POPOVERS.test(name) && element.source && !element.spreads.length && !attributeOf(element.source.node, 'popover')) return false;
      if (!NEVER.test(name) && (!OF_FIELDS.test(name) || /^(?:input|select|textarea|form|fieldset)$/.test(element.tag ?? ''))) doubts({ kind: 'state', what: `:${name}` });
      return false;
  }
}

/** Whether nothing is in an element, which what it is given may say when the app runs; null when nobody can tell. */
function holdsNothing({ source, spreads, file, place }: LookElement): Formula | null {
  if (!source || !file || !place) return false;
  const isNothing = (code: t.Expression): Formula | null => {
    if (t.isJSXElement(code) || t.isJSXFragment(code) || t.isNumericLiteral(code)) return false;
    if (t.isNullLiteral(code) || t.isBooleanLiteral(code)) return true;
    if (t.isStringLiteral(code)) return code.value === '';
    if (t.isLogicalExpression(code, { operator: '&&' })) return either(not(conditionOf(code.left, place)), isNothing(code.right));
    if (t.isConditionalExpression(code)) {
      const asked = conditionOf(code.test, place);
      return either(both(asked, isNothing(code.consequent)), both(not(asked), isNothing(code.alternate)));
    }
    const type = file.ctx.oracle.typeOfExpression(file.ctx.file, code.loc);
    if (t.isTSNumberKeyword(type)) return false;
    return type && isWordsOrNothing(type) ? not(conditionOf(code, place)) : null;
  };
  let empty: Formula = !spreads.length;
  for (const child of source.node.children) {
    if (t.isJSXText(child) ? !child.value.trim() : t.isJSXExpressionContainer(child) && t.isJSXEmptyExpression(child.expression)) continue;
    let next: Formula | null = null;
    try {
      next = both(empty, t.isJSXExpressionContainer(child) ? isNothing(child.expression as t.Expression) : false);
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
    }
    if (next === null) return null;
    empty = next;
  }
  return empty;
}
const either = (a: Formula | null, b: Formula | null): Formula | null => (a === true || b === true ? true : a === null || b === null ? null : any(a, b));
const both = (a: Formula, b: Formula | null): Formula | null => (a === false ? false : b === null ? null : all(a, b));

/** A text, or what draws nothing: 0 is neither. */
const isWordsOrNothing = (type: t.TSType): boolean => (t.isTSUnionType(type) ? type.types.every(isWordsOrNothing) : t.isTSStringKeyword(type) || t.isTSNullKeyword(type) || t.isTSUndefinedKeyword(type) || (t.isTSLiteralType(type) && (t.isStringLiteral(type.literal) || t.isBooleanLiteral(type.literal, { value: false }))));

/** A place among siblings as a state of the element: `place end 0 1` for the last. */
const placeState = (from: 'start' | 'end', step: number, offset: number): string => `place ${from} ${step} ${offset}`;
const canTell = (step: number): boolean => step >= -1;

/** The place a state asks for; null for a state of another kind. */
export function placeOf(state: string): { from: 'start' | 'end'; step: number; offset: number } | null {
  const [kind, from, step, offset] = state.split(' ');
  return kind === 'place' ? { from: from === 'end' ? 'end' : 'start', step: Number(step), offset: Number(offset) } : null;
}
/** States of a page in a browser, which nothing on a phone is ever in, and the names browsers keep to themselves. */
const NEVER = /^(?:visited|target|target-within|local-link|fullscreen|picture-in-picture|autofill|current|past|future|playing|paused|seeking|buffering|stalled|muted|volume-locked|xr-overlay|host-context|slotted|-.*)$/;
/** What only a field, or something with fields in it, can be. */
const OF_FIELDS = /^(?:(?:user-)?(?:in)?valid|(?:in|out-of)-range|default|blank)$/;
/** What is laid over a page by its `popover` attribute. */
const OF_POPOVERS = /^popover-open$/;

/** `2n + 1`, `odd`, `3` as a step and an offset. */
export function counted(text: string): [number, number] {
  const plain = text.replace(/\s+/g, '').toLowerCase();
  if (plain === 'odd') return [2, 1];
  if (plain === 'even') return [2, 0];
  const m = /^([+-]?\d*)n([+-]\d+)?$/.exec(plain);
  if (!m) return [0, Number(plain) || 0];
  return [m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : Number(m[1]), Number(m[2] ?? 0)];
}

/** The tags that what an element is handed is asked for when the app runs (native-runtime/look-inside). */
const ASKED_TAGS: ReadonlySet<string> = new Set(['img', 'video']);

/** `:has(> img)` of an element with `{picture}` in it: what stands there is only known when the app runs, and is asked then. */
function handedTag(slot: Slot, { place }: LookElement, { compounds: [only, ...more], leading }: Selector): Formula | null {
  if (!place || !only?.tag || more.length || leading !== '>' || slot.loop || !ASKED_TAGS.has(only.tag)) return null;
  if (only.ids.length + only.classes.length + only.attributes.length + only.pseudos.length) return null;
  const node = slot.path?.isJSXExpressionContainer() ? slot.path.node.expression : slot.path?.node;
  if (!node || !t.isExpression(node) || t.isJSX(node)) return null;
  return { kind: 'test', key: `${codeKey(node, place)} holds ${only.tag}`, code: node, said: { name: 'tag', value: only.tag } };
}

/** `:has(…)`: whether something inside fits, as far as what is inside can be seen. */
function holds(selector: Selector, element: LookElement, doubts: Doubts): Formula {
  if (!element.file || !element.source || selector.leading === '+' || selector.leading === '~') return false;
  const { fit, open } = standsIn(selector, element, doubts);
  // a tag that is picked when it runs may be a Slot, which is the element in it: what a use hands over is not what stands in that
  const isPicked = element.tag === null && !element.file.outside?.isOurs(element);
  const seen = (open || isPicked) && element.place && !element.probe ? seenTag(selector) : null;
  if (seen !== null) return any(isPicked ? false : fit, { kind: 'state', key: `${element.start} inside ${seen}`, of: element, state: `inside ${seen}` });
  const name = open && element.place ? (element.file.outside?.held(selector) ?? null) : null;
  if (name !== null) return any(fit, { kind: 'state', key: `${name} ${element.start}`, of: element, state: name });
  // nothing unseen is ever under a pointer or has a keyboard's focus either
  if (fit === false && open) doubts(asks(selector, 'hover') ? { kind: 'hover', what: ':hover', at: element } : asks(selector, 'focus-visible') ? { kind: 'focus', what: ':focus-visible' } : { kind: 'state', what: ':has()' });
  return fit;
}

/**
 * When something that is written in an element fits. `open`: something stands there that nobody can see. What comes with
 * the props of a component is written where that is used, and each use says there whether it holds such a thing.
 */
export function standsIn(selector: Selector, element: LookElement, doubts: Doubts = none): { fit: Formula; open: boolean } {
  const { file } = element;
  if (!file || !element.source) return { fit: false, open: false };
  const found: Formula[] = [];
  let open = false;
  let isHanded = bringsChildren(element);
  const last = selector.compounds.at(-1);
  // what is handed to a component comes from another one, which may have nothing of the kind
  const isNamed = !!last && last.classes.length + last.attributes.length > 0;
  const { outside } = file;
  const mayCome = (slot: Slot): boolean => !isNamed || !outside || (outside.knows(last) && outside.strangers(last, element, file.isMade(slot)));
  const askedOf = (slot: Slot): Formula | null => handedTag(slot, element, selector);
  const hasProps = element.spreads.length > 0;
  const fromUses = (): Formula | null => childrenFit(selector, element);
  const look = (around: LookElement, when: Formula, slots = file.childrenOf(around), isHeld = false): void => {
    for (const slot of slots) {
      if (!slot.element) {
        const held = file.heldBy(slot, around);
        const asked = held ? null : askedOf(slot);
        if (held) look(around, all(when, slot.when), held, true);
        else if (asked) found.push(all(when, slot.when, asked));
        // `<div {...props}>{children}</div>`: the use says it by an attribute among those props
        else if (hasProps && slot.path && isChildren(slot.path.node)) isHanded = true;
        else if (slot.path && isChildren(slot.path.node) && mayCome(slot)) {
          const told = fromUses();
          if (told === null) open = true;
          else found.push(all(when, slot.when, told));
        } else open ||= (!slot.path || !file.isWords(slot.path.node)) && mayCome(slot);
        continue;
      }
      const there = all(when, slot.when);
      // markup that is shown in more places than one stands in this one here
      const { elsewhere, ...own } = slot.element;
      const element: LookElement = isHeld ? { ...own, parent: around } : slot.element;
      found.push(all(there, matches(selector, element, doubts)));
      const drawn = element.tag === null ? drawnBy(element, selector) : false;
      if (drawn === null) open = true;
      else found.push(all(there, drawn));
      if (selector.leading !== '>') look(element, there, file.childrenOf(element), isHeld);
    }
  };
  look(element, true);
  if (outside && isHanded) {
    const handed = outside.holdsInside(element, selector);
    if (handed) {
      open ||= handed.open;
      const said = handed.name === null ? false : saidOf({ name: handed.name, operator: null, value: '', ignoreCase: false }, element);
      if (said === null) open = true;
      else found.push(said);
    } else open ||= !isNamed || (outside.knows(last) && outside.strangers(last, element, false));
  }
  return { fit: any(...found), open };
}

/** Whether what a component is given as its children has something in it that fits, told by each of its uses; null when one cannot. */
function childrenFit(selector: Selector, element: LookElement): Formula | null {
  const told = element.file?.outside?.told(`has ${printedWhole(selector)}`, element, (use, hear) => {
    const { fit, open } = standsIn(selector, use, hear);
    if (open) hear({ kind: 'state', what: ':has()' });
    return fit;
  });
  return told ?? null;
}

const isChildren = (node: t.Node): boolean => t.isIdentifier(node, { name: 'children' }) || (t.isMemberExpression(node) && t.isIdentifier(node.property, { name: 'children' }));

/** Whether a selector always wants a state of something: `.row:focus-visible > i`. */
const asks = (selector: Selector, state: string): boolean => selector.compounds.some(({ pseudos }) => pseudos.some(({ name }) => name === state));

/** Whether a component in an element draws something that fits, always or never; null when nobody can tell. */
function drawnBy(component: LookElement, selector: Selector): boolean | null {
  const outside = component.file?.outside;
  const wanted = selector.compounds.at(-1);
  if (!wanted || !outside?.isOurs(component) || !outside.knows(wanted)) return false;
  const has = outside.has(component, wanted, selector.leading === '>', givesNone(component, wanted));
  return has === true && selector.compounds.length > 1 ? null : has;
}

/** Whether what a component is given where it is used has none of the attributes something is asked for. */
const givesNone = ({ source, spreads }: LookElement, { attributes }: Compound): boolean => !!source && !spreads.length && !attributes.some(({ name }) => attributeOf(source.node, NAMES[name] ?? name)) && !attributeOf(source.node, 'type');

function holdsField(element: LookElement): boolean {
  if (isTyped(element)) return true;
  return element.file?.childrenOf(element).some((s) => !s.element || s.element.tag === null || holdsField(s.element)) ?? false;
}

/** Whether a box is ticked, when the component says so itself. */
function checked(element: LookElement): Formula | null {
  if (!element.source || !element.place) return false;
  const written = attributeOf(element.source.node, 'checked');
  if (written) return conditionOf(valueOfAttribute(written), element.place);
  // a field to type in is never ticked
  return element.tag === 'input' && (element.spreads.length > 0 || !isTyped(element)) ? null : false;
}

function isEmptyField(element: LookElement): Formula | null {
  if (!element.source || !element.place || !isTyped(element)) return false;
  const written = attributeOf(element.source.node, 'value');
  return written ? not(conditionOf(valueOfAttribute(written), element.place)) : null;
}
