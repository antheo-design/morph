import { INHERITED, INITIAL } from '../css/defaults.js';
import { formulaOf } from '../css/media.js';
import { classOf, compareWeight, type Compound, type Selector } from '../css/selector.js';
import type { Rule, Sheets } from '../css/sheet.js';
import { longhandsOf, longhandValue } from '../css/shorthand.js';
import { onlyWord, parseValue, substitute, type Part } from '../css/value.js';
import type { Around } from '../around.js';
import type { Anchors } from '../anchors.js';
import { isAnyTag, pageTag, type LookElement } from '../read/tree.js';
import { all, type Formula, type World } from '../world.js';
import { HoverShown } from './hover.js';
import { classesIn, hearing, matches, type Doubt } from './match.js';

/** A declaration that applies to an element, and when. The list of an element is in the order the cascade prefers them. */
export interface Applied {
  /** the property as it is written, which may be a shorthand */
  name: string;
  value: readonly Part[];
  when: Formula;
  important: boolean;
  origin: 'browser' | 'author' | 'inline';
  /** the class it comes with, or what else it is written in; for messages */
  written: string;
  line: number;
  /** the rule it stands in; null for `style` */
  rule: Rule | null;
}

/** What wins for one property. */
export interface Winner {
  applied: Applied;
  /** its value with variables put in */
  value: readonly Part[];
}

export interface Raised extends Omit<Doubt, 'kind'> {
  /** `shown`: a style for hover that a phone always has */
  kind: Doubt['kind'] | 'shown';
  element: LookElement;
  rule: Rule;
}

const EMPTY: readonly Applied[] = [];

/**
 * The cascade of CSS over the elements of the source (CSS Cascading 5): which declaration wins for a property, what a
 * variable holds at an element, what a child takes over. Everything is asked in a world, so an answer that depends on
 * something is worked out once for each way it can be.
 */
export class Cascade {
  private readonly buckets = new Map<string, Rule[]>();
  private readonly known = new WeakMap<LookElement, Map<string, Map<string, Applied[]>>>();
  /** what selectors asked that could not be answered, for the messages */
  readonly doubts: Raised[] = [];
  private readonly hover = new HoverShown((element) => this.rulesFor(element));

  /** what variables an element only gets when the app runs; none without it */
  around: Around | null = null;
  /** what a library tells its content about what that hangs on */
  anchors: Anchors | null = null;

  constructor(readonly sheets: Sheets) {
    for (const rule of sheets.rules) for (const key of keysOf(rule.selector)) this.bucket(key).push(rule);
  }

  private bucket(key: string): Rule[] {
    let rules = this.buckets.get(key);
    if (!rules) this.buckets.set(key, (rules = []));
    return rules;
  }

  /** The rules that may be about an element, by its tag and its classes. */
  private rulesFor(element: LookElement): Set<Rule> {
    const rules = new Set<Rule>(this.buckets.get('*'));
    const tag = pageTag(element);
    if (tag) for (const rule of this.buckets.get(tag) ?? []) rules.add(rule);
    // `<Tag>`: every rule for a tag, but what a browser and a reset say, which the helper that makes the element knows (native-runtime/element-tags)
    if (isAnyTag(element)) for (const [key, list] of this.buckets) if (/^[a-z]/.test(key)) for (const rule of list) if (rule.origin !== 'browser' && !this.sheets.isReset(rule)) rules.add(rule);
    for (const name of element.classes.keys()) for (const rule of this.buckets.get(`.${name}`) ?? []) rules.add(rule);
    return rules;
  }

  /** The declarations for each single property of an element, or of a part of it (`before`), the winning ones first. */
  private declarations(element: LookElement, part: string, asked?: string): Map<string, Applied[]> {
    if (this.watched?.element === element) this.watched.asked.add(askedOf(part, asked));
    let parts = this.known.get(element);
    if (!parts) this.known.set(element, (parts = new Map()));
    const known = parts.get(part);
    if (known) return known;
    const found: { rule: Rule; when: Formula }[] = [];
    const like = this.likes.get(element);
    if (like) this.declarations(like.other, part);
    const kept = this.fits.get(element);
    for (const rule of this.rulesFor(element)) {
      if ((rule.selector.part ?? '') !== part) continue;
      const held = part ? null : this.hover.held(rule, element);
      if (held) {
        const when = all(held.fit, ...held.rule.around.map(formulaOf));
        if (when === false) continue;
        found.push({ rule: held.rule, when });
        this.doubts.push({ kind: 'shown', what: ':hover', element, rule });
        continue;
      }
      const same = like && !like.but.some((name) => this.asksAbout(rule, name)) ? like.fits.get(rule) : undefined;
      const { fit, raised } = same ?? fitOf(rule, element);
      kept?.set(rule, { fit, raised });
      const when = all(fit, ...rule.around.map(formulaOf));
      // of classes by themselves nothing is said, and a list of them would keep all of them alive
      if (element.file) for (const doubt of raised) this.doubts.push({ ...doubt, element, rule });
      if (when !== false) found.push({ rule, when });
    }
    const out = new Map<string, Applied[]>();
    const put = (applied: Applied): void => {
      for (const longhand of longhandsOf(applied.name)) {
        const list = out.get(longhand);
        if (list) list.push(applied);
        else out.set(longhand, [applied]);
      }
    };
    const inOrder = (important: boolean): void => {
      const sorted = found.filter(({ rule }) => rule.declarations.some((d) => d.important === important)).sort((a, b) => this.compare(b.rule, a.rule, important));
      for (const { rule, when } of sorted) {
        // in one rule the last declaration wins
        for (const d of [...rule.declarations].reverse()) if (d.important === important) put({ name: d.name, value: d.value, when, important, origin: rule.origin, written: classOf(rule.selector) ?? d.name, line: d.line, rule });
      }
    };
    inOrder(true);
    // `style` wins over every rule that is not important; what stands after an object nobody can read is written after it
    for (const item of [...(!part ? element.inline : element.onPart?.part === part ? element.onPart.items : [])].reverse()) if (item.kind === 'set') put({ name: item.name, value: item.value, when: item.when, important: false, origin: 'inline', written: item.name, line: item.node.loc?.start.line ?? 0, rule: null });
    inOrder(false);
    parts.set(part, out);
    return out;
  }

  private readonly fits = new WeakMap<LookElement, Fits>();
  private readonly likes = new WeakMap<LookElement, { other: LookElement; fits: Fits; but: readonly string[] }>();
  private readonly classesOf = new WeakMap<Rule, ReadonlySet<string>>();

  /** Says that an element is another one but for some of its classes, before anything of it is asked: most rules fit both alike. */
  alike(element: LookElement, other: LookElement, but: readonly string[]): void {
    let fits = this.fits.get(other);
    if (!fits) {
      this.fits.set(other, (fits = new Map()));
      this.known.delete(other);
    }
    this.likes.set(element, { other, fits, but });
  }

  private asksAbout(rule: Rule, name: string): boolean {
    let names = this.classesOf.get(rule);
    if (!names) this.classesOf.set(rule, (names = new Set(classesAsked(rule.selector))));
    return names.has(name) || names.has(EVERY);
  }

  private watched: { element: LookElement; asked: Set<string> } | null = null;

  /** Which properties of an element are asked for while something is worked out; `all` when it goes through every one. */
  askedOf(element: LookElement, work: () => void): ReadonlySet<string> {
    const [before, asked] = [this.watched, new Set<string>()];
    this.watched = { element, asked };
    try {
      work();
    } finally {
      this.watched = before;
    }
    return asked;
  }

  private byClass: Map<string, Set<string>> | null = null;

  /** The questions, as `askedOf` names them, that a class on an element can give another answer to. */
  changedBy(name: string): ReadonlySet<string> {
    if (!this.byClass) {
      this.byClass = new Map();
      for (const { selector, declarations } of this.sheets.rules) {
        const names = classesAsked(selector);
        if (!names.length) continue;
        const asked = declarations.flatMap((d) => longhandsOf(d.name)).map((longhand) => askedOf(selector.part ?? '', longhand));
        if (asked.length) asked.push(askedOf(selector.part ?? ''));
        for (const one of names) {
          const known = this.byClass.get(one) ?? new Set();
          this.byClass.set(one, known);
          for (const each of asked) known.add(each);
        }
      }
    }
    const [own, all] = [this.byClass.get(name), this.byClass.get(EVERY)];
    return own && all ? new Set([...own, ...all]) : (own ?? all ?? NOTHING);
  }

  private readonly byVariable = new Map<string, Rule[]>();

  /** The value of the first declaration for a variable on an element, whenever that holds; null when it has none. Nothing is said of it. */
  declared(element: LookElement, name: string): readonly Part[] | null {
    if (this.watched?.element === element) this.watched.asked.add(askedOf('', name));
    const own = element.inline.find((item): item is Extract<typeof item, { kind: 'set' }> => item.kind === 'set' && item.name === name);
    if (own) return own.value;
    let rules = this.byVariable.get(name);
    if (!rules) this.byVariable.set(name, (rules = this.sheets.rules.filter((rule) => !rule.selector.part && rule.declarations.some((d) => d.name === name))));
    if (!rules.length) return null;
    const about = this.rulesFor(element);
    const rule = rules.find((one) => about.has(one) && matches(one.selector, element, hearing(one.selector)) !== false);
    return rule?.declarations.find((d) => d.name === name)?.value ?? null;
  }

  declares(element: LookElement, name: string): boolean {
    return this.declared(element, name) !== null;
  }

  /** Positive when `a` wins over `b`. */
  private compare(a: Rule, b: Rule, important: boolean): number {
    // the page wins over the browser, and the other way round for important rules; so do later layers
    const turn = important ? -1 : 1;
    if (a.origin !== b.origin) return (a.origin === 'author' ? 1 : -1) * turn;
    const layers = this.sheets.rank(a.layer) - this.sheets.rank(b.layer);
    return layers * turn || compareWeight(a.weight, b.weight) || a.order - b.order;
  }

  /** Whether a rule is about a class. */
  knows(name: string): boolean {
    return this.buckets.has(`.${name}`);
  }

  /** The rules whose last part names a class. */
  rulesOf(name: string): readonly Rule[] {
    return this.buckets.get(`.${name}`) ?? [];
  }

  /** Classes in the order the cascade prefers them, the winning ones last. */
  inOrder(words: readonly string[]): string[] {
    const last = (word: string): Rule | null => (this.buckets.get(`.${word}`) ?? []).reduce<Rule | null>((best, rule) => (!best || this.compare(rule, best, false) > 0 ? rule : best), null);
    return words
      .map((word) => ({ word, rule: last(word) }))
      .sort((a, b) => (a.rule && b.rule ? this.compare(a.rule, b.rule, false) : Number(!!a.rule) - Number(!!b.rule)))
      .map(({ word }) => word);
  }

  /** Whether anything is declared for a property, whenever it holds. */
  mentions(element: LookElement, property: string, part = ''): boolean {
    return this.declarations(element, part, property).has(property);
  }

  /** The properties something is declared for. */
  properties(element: LookElement, part = ''): IterableIterator<string> {
    return this.declarations(element, part).keys();
  }

  applied(element: LookElement, property: string, part = ''): readonly Applied[] {
    return this.declarations(element, part, property).get(property) ?? EMPTY;
  }

  /** The declaration that wins for a property, its variables put in; null when nothing valid is declared. */
  winner(element: LookElement, property: string, world: World, part = ''): Winner | null {
    let skipped: Applied['origin'] | null = null;
    for (const applied of this.applied(element, property, part)) {
      if (skipped === 'author' && applied.origin !== 'browser') continue;
      if (!world.holds(applied.when)) continue;
      const value = property.startsWith('--') ? substitute(applied.value, (name) => (name === property ? null : this.variable(element, name, world, part))) : this.taken(applied, element, property, world, part);
      // a variable without a value makes the declaration count as unset; it does not hand over to the next one
      if (!value) return null;
      const key = onlyWord(value);
      if (key === 'revert') {
        skipped = 'author';
        continue;
      }
      if (key === 'revert-layer') continue;
      return { applied, value };
    }
    return null;
  }

  private taken(applied: Applied, element: LookElement, property: string, world: World, part: string): readonly Part[] | null {
    const value = this.whole(applied, element, world, part);
    return value ? longhandValue(applied.name, value, property) : null;
  }

  /** What a declaration says as it is written, its variables put in; null when one of them has no value. */
  whole(applied: Applied, element: LookElement, world: World, part = ''): readonly Part[] | null {
    return substitute(applied.value, (name) => this.variable(element, name, world, part));
  }

  /** What a variable holds at an element. */
  variable(element: LookElement, name: string, world: World, part = ''): readonly Part[] | null {
    return this.held(element, name, world, part, []) ?? this.anchors?.value(element, name) ?? null;
  }

  private held(element: LookElement, name: string, world: World, part: string, seen: readonly string[]): readonly Part[] | null {
    const registered = this.sheets.properties.get(name);
    const own = seen.includes(name) ? null : this.ownVariable(element, name, world, part, [...seen, name]);
    // a part of an element takes over from the element
    const from = part ? element : element.parent;
    const above = (): readonly Part[] | null => (from ? this.held(from, name, world, '', seen) : null) ?? registered?.initial ?? null;
    // in a `style` nobody can read it may stand too, which wins over all but an important rule
    const isOpen = !part && !seen.includes(name) && this.around?.opens(element, name) && !this.applied(element, name).some((one) => one.important && world.holds(one.when));
    if (isOpen && this.around) return this.around.read(name, `around:${element.start}`, own ?? above());
    if (own) return own;
    if (registered && !registered.inherits) return registered.initial;
    const place = part ? null : this.around?.place(element, name);
    return place && this.around ? this.around.read(name, place, above()) : above();
  }

  private ownVariable(element: LookElement, name: string, world: World, part: string, seen: readonly string[]): readonly Part[] | null {
    for (const applied of this.applied(element, name, part)) {
      if (!world.holds(applied.when)) continue;
      const key = onlyWord(applied.value);
      if (key === 'initial') return null;
      if (key === 'inherit' || key === 'unset') return null;
      return substitute(applied.value, (other) => (seen.includes(other) ? null : this.held(element, other, world, part, seen) ?? this.anchors?.value(element, other) ?? null));
    }
    return null;
  }

  /** The value a property has at an element, taken over from around it where CSS does so. */
  value(element: LookElement, property: string, world: World, part = ''): readonly Part[] {
    const won = this.winner(element, property, world, part);
    const key = won ? onlyWord(won.value) : 'unset';
    if (won && key !== 'inherit' && key !== 'unset' && key !== 'initial') return won.value;
    const takes = key === 'inherit' || (key === 'unset' && INHERITED.has(property));
    const from = part ? element : element.parent;
    if (takes && from) return this.value(from, property, world);
    return initial(property);
  }

  /**
   * Where an inherited value comes from: the element that sets it, or null when no element of the component does and it
   * comes from the page.
   */
  setter(element: LookElement, property: string, world: World): LookElement | null {
    for (let at: LookElement | null = element; at?.source; at = at.parent) {
      const won = this.winner(at, property, world);
      const key = won ? onlyWord(won.value) : 'unset';
      if (won && key !== 'inherit' && key !== 'unset') return at;
    }
    return null;
  }
}

const EVERY = '*';
const askedOf = (part: string, name: string = EVERY): string => `${part} ${name}`;

const NOTHING: ReadonlySet<string> = new Set();

/** Whether a part of a selector asks for the text of the classes: `[class*="icon-"]`. */
const asksClass = (compound: Compound): boolean => compound.attributes.some(({ name }) => name === 'class') || compound.pseudos.some((p) => p.of?.some((s) => s.compounds.some(asksClass)));

/** The classes a selector names anywhere, and `EVERY` when it reads their text. */
const classesAsked = (selector: Selector): string[] => selector.compounds.flatMap((compound) => [...classesIn(compound), ...(asksClass(compound) ? [EVERY] : [])]);

interface Fit {
  fit: Formula;
  raised: readonly Doubt[];
}
type Fits = Map<Rule, Fit>;

function fitOf(rule: Rule, element: LookElement): Fit {
  const raised: Doubt[] = [];
  return { fit: matches(rule.selector, element, hearing(rule.selector, (doubt) => void raised.push(doubt))), raised };
}

const initials = new Map<string, readonly Part[]>();

function initial(property: string): readonly Part[] {
  let value = initials.get(property);
  if (!value) initials.set(property, (value = parseValue(INITIAL[property] ?? '')));
  return value;
}


/** Where a rule is looked for: by a class or the tag its last compound needs, else among those that fit anything. */
function keysOf(selector: Selector): Set<string> {
  const last = selector.compounds[selector.compounds.length - 1];
  return last ? new Set(keysIn(last)) : new Set(['*']);
}

function keysIn(compound: Compound): string[] {
  const [name] = compound.classes;
  if (name !== undefined) return [`.${name}`];
  for (const pseudo of compound.pseudos) {
    if (!pseudo.of || (pseudo.name !== 'is' && pseudo.name !== 'where')) continue;
    const inner = pseudo.of.flatMap((s) => [...keysOf(s)]);
    if (inner.length && !inner.includes('*')) return inner;
  }
  return [compound.tag ?? '*'];
}
