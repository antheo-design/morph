import * as t from '@babel/types';
import { importPath } from '../../../shared/layout.js';
import { printProgram } from '../../../shared/markup.js';
import type { NativeContext, NativeConversion } from '../../plan.js';
import { HELPER_FOLDER } from '../../runtime.js';
import type { Look, StyleTree } from '../engine.js';
import { BOX, DEFAULTS } from '../native/box.js';
import { sourcesOf } from '../native/sources.js';
import { TEXT, TEXT_DEFAULTS } from '../native/text.js';
import { isCode, same, SPAN_OF, VARS, WINDOW, type NativeValue } from '../native/values.js';
import { presenceOf, replaces } from '../read/merge.js';
import type { Reaches } from '../read/reach.js';
import { bodyOf, isAnyTag, type LookElement, type Settled } from '../read/tree.js';
import { isSameFormula, leavesOf, questionsOf, vary, World, type Question, type Settle, type Tree } from '../world.js';
import { stillIn } from '../moves.js';
import { asksFor } from '../cascade/hover.js';
import { hearing, matches } from '../cascade/match.js';
import { isNotPainted, messageOf, standsStill, unread } from '../report.js';
import { lossOf } from '../native/lost.js';
import type { Loss } from '../native/reading.js';
import { shortened, type Bag } from './compose.js';
import { withPlatform } from './page.js';
import { isVars, literal } from './sheet.js';
import { SHAPE } from './takes.js';

/** Everything a class can say, as the output's table holds it. */
const ALL = new Map([...BOX, ...TEXT]);

/** What a class string that is only known at run time can ask: things of the phone, not of the element. */
const OF_THE_PHONE: Settle = (question) => (question.kind === 'state' || question.kind === 'test' || question.kind === 'equals' || (question.kind === 'least' && question.of !== null) ? false : undefined);

const keyOf = (set: ReadonlySet<string>): string => [...set].sort().join(' ');

const GROWS = /^flex(?:Grow|Shrink|Basis)$/;

/** Nobody touches it. */
const NOT_USED: Settle = (question) => (question.kind === 'state' ? false : undefined);

interface WithNone {
  element: LookElement;
  /** `asked`: the declarations it is worked out from; `isOther`: it is another than on the web even then */
  properties: ReadonlyMap<string, { asked: ReadonlySet<string>; isOther: boolean }>;
}

/** How an element with classes that are only known at run time is written. */
export interface Handed {
  /**
   * `over`: what is handed over is put on top of the element's own style, which is known. `whole`: the class string is
   * looked up as one, because what is handed over changes what the element's own classes mean.
   */
  mode: 'over' | 'whole';
  /** what the classes that are handed over say about text */
  text: ReadonlySet<string>;
  /** whether one of them is a share of a container, so that the look-up has to know what is around the element */
  isMeasured?: boolean;
}

/** The styles of the classes that components hand each other, as one table of the output. */
export class ClassBook {
  private readonly sets = new Map<string, readonly string[]>();
  private readonly handed = new WeakMap<LookElement, Handed>();
  private used = false;

  constructor(
    private readonly look: Look,
    private readonly conversion: NativeConversion,
    private readonly reaches: Reaches,
  ) {}

  /** The hook of the table, by the name a file has for it. */
  hook(ctx: NativeContext): string {
    this.used = true;
    // asked for here so that the helper is part of the output: the table is what imports it
    ctx.helper('look-classes', 'classTable');
    return ctx.use(importPath(ctx.out, `${HELPER_FOLDER}/classes.ts`), 'useLook');
  }

  of(element: LookElement): Handed {
    const known = this.handed.get(element);
    if (known) return known;
    const found = this.decide(element);
    this.handed.set(element, found);
    return found;
  }

  /**
   * The classes that are handed to some elements and that a row of a table cannot say for them: what they are hangs on
   * the element or on what is around it, or they run, or ask for a finger. When every place that hands them is known,
   * each can be a class of the element with a test for it.
   */
  unfit(elements: readonly LookElement[]): Settled {
    const found = new Map<t.Node, ReadonlySet<string>>();
    for (const element of elements) {
      if (!element.source || !element.open.length || (element.tag === null && !isShape(element) && !isPart(element) && !isAnyTag(element))) continue;
      const reaches = element.open.map(({ code }) => this.reaches.of(code, element));
      const sets = reaches.flatMap((reach) => reach.sets);
      const words = new Set(sets.flatMap((set) => [...set]));
      if (!words.size || words.size > MANY || reaches.some((reach) => reach.any)) continue;
      if (this.isUnfit(element, sets, words)) found.set(element.source.node, words);
    }
    // what was read on the way is read again by whoever writes it
    this.look.looseLosses.splice(0);
    return found;
  }

  /** Whether every place that hands an element classes hands it the same ones for as long as it is there. */
  isHandedOnce(element: LookElement, code: t.Expression): boolean {
    const { sets, any } = this.reaches.of(code, element);
    return !any && sets.every((set) => this.reaches.waysIn(set).every((way) => way.size === set.size));
  }

  private isUnfit(element: LookElement, sets: readonly ReadonlySet<string>[], words: ReadonlySet<string>): boolean {
    if (isShape(element)) return this.lostOnShape(element, sets).length > 0;
    if ([...words].some((word) => element.classes.get(word) !== true && (this.stillWith(word).length || this.stateOf(word, element) || this.partOf(word, element)))) return true;
    this.look.looseLosses.splice(0);
    const isOff = sets.some((set) => this.differences(element, set, false).length > 0);
    if (this.look.looseLosses.splice(0).some(({ severity }) => severity === 'warning')) return true;
    return isOff && sets.some((set) => this.differences(element, set, true).length > 0);
  }

  /** Whether every place that hands an element classes makes a row or a grid of the words in it: it is a box then, which has a gap. */
  makesRow(element: LookElement): boolean {
    const ways = this.waysFor(element);
    return ways.length > 0 && this.look.hasWords(element) && ways.every((way) => this.laysOutWith(element, way));
  }

  private waysFor(element: LookElement): readonly ReadonlySet<string>[] {
    return element.source ? element.open.flatMap(({ code }) => this.reaches.of(code, element).sets).flatMap((set) => this.reaches.waysIn(set)) : [];
  }

  private laysOutWith(element: LookElement, set: ReadonlySet<string>): boolean {
    return this.look.laysOut({ ...element, open: [], classes: this.withSet(element, set) });
  }

  /** Says that words stay one text where only some places hand a class that lays them out: a text has no gap and no columns. */
  private sayUnlaid(element: LookElement): void {
    const { file, source } = element;
    if (!source || file?.ctx.elements.get(element.start)?.host?.name !== 'Text' || !this.look.hasWords(element) || this.look.laysOut({ ...element, open: [] })) return;
    const set = this.waysFor(element).find((one) => this.laysOutWith(element, one));
    if (set) file.ctx.report('native-class', 'warning', `The classes "${[...set].join(' ')}" that are handed to this element lay out what is in it, which is one text here, as others hand it none that do: it gets no gap and no columns. Give the element that display itself.`, source.node.openingElement);
  }

  /** The sets of classes an element may be handed; every class of the project by itself when nobody can tell which. */
  private setsFor(element: LookElement): readonly ReadonlySet<string>[] {
    const reaches = element.open.map(({ code }) => this.reaches.of(code, element));
    const found = reaches.flatMap((reach) => reach.sets);
    if (reaches.some((reach) => reach.any)) found.unshift(...(this.alone ??= [...this.reaches.words()].filter((w) => this.look.cascade.knows(w)).map((w) => new Set([w]))));
    // many places hand the same ones
    return [...new Map(found.map((set) => [keyOf(set), set])).values()];
  }

  private alone: readonly ReadonlySet<string>[] | null = null;

  /** What the classes that are handed to an element say about text. What else they are there does not have to be known for it. */
  textOn(element: LookElement): ReadonlySet<string> {
    let names = this.texts.get(element);
    if (!names) this.texts.set(element, (names = element.settled || isShape(element) ? new Set() : this.textIn(this.setsFor(element))));
    return names;
  }

  private readonly texts = new WeakMap<LookElement, ReadonlySet<string>>();

  private decide(element: LookElement): Handed {
    const { settled } = element;
    const sets = this.setsFor(element);
    // all of them are classes of the element by now
    if (settled) return { mode: 'over', text: new Set() };
    if (isShape(element)) return this.onShape(element, sets);
    // a component of the project is no box itself: what its markup does with the classes is said and written there
    if (element.tag === null && (element.file?.outside?.isOurs(element) || isGiven(element))) return { mode: 'over', text: this.textIn(sets) };
    this.sayUnlaid(element);
    const own = [...element.classes.keys()];
    const off: { set: ReadonlySet<string>; property: string }[] = [];
    // when it may be any class of the project, one that is off is enough to say so
    const isAny = element.open.some(({ code }) => this.reaches.of(code, element).any);
    // `on ? 'top-1/2' : '-top-12'` never hands over both: only what comes together counts
    const ways = sets.some((set) => this.differences(element, set, false).length) ? sets.flatMap((set) => this.reaches.waysIn(set)) : sets;
    let whole: boolean | null = null;
    for (const set of ways) {
      if (isAny && whole === false) break;
      const properties = this.differences(element, set, false);
      if (!properties.length) continue;
      off.push(...properties.map((property) => ({ set, property })));
      whole ??= ways.every((one) => !this.differences(element, one, true).length);
    }
    for (const set of sets) this.add(whole ? [...own, ...set] : [...set]);
    if (whole) this.add(own);
    if (off.length && !whole && element.source) {
      const [first] = off;
      element.file?.ctx.report('native-class', 'warning', `The classes "${[...(first?.set ?? [])].join(' ')}" that are handed to this element give it another ${[...new Set(off.map((o) => o.property))].slice(0, 3).join(', ')} than on the web, where its own classes and what is around it count too.`, element.source.node.openingElement);
    }
    this.report(element, sets);
    const isMeasured = (whole ? [[...own, ...sets.flatMap((set) => [...set])]] : sets).some((set) => [...set].some((word) => this.isMeasured(word)));
    // the table asks for it by the name of its file, which has to be in the output for that
    if (isMeasured) element.file?.ctx.helper('look-contain', 'spanOf');
    return { mode: whole ? 'whole' : 'over', text: this.textIn(sets), isMeasured };
  }

  private readonly measured = new Map<string, boolean>();

  /** Whether a class sets something to a share of the container it is used in. */
  private isMeasured(word: string): boolean {
    let is = this.measured.get(word);
    if (is === undefined) this.measured.set(word, (is = [...ALL.keys()].some((name) => leavesOf(this.loose([word], name)).some((value) => value !== undefined && isOfAround(value)))));
    return is;
  }

  /** What classes say about text, whatever element they are on. */
  private textIn(sets: readonly ReadonlySet<string>[]): Set<string> {
    const found = new Set<string>();
    for (const set of sets) {
      const key = keyOf(set);
      let names = this.textBy.get(key);
      if (!names) this.textBy.set(key, (names = [...TEXT.keys()].filter((name) => leavesOf(this.loose([...set], name)).some((v) => v !== undefined))));
      for (const name of names) found.add(name);
    }
    return found;
  }

  private readonly textBy = new Map<string, readonly string[]>();

  /** A shape of a drawing takes its colours and lines from classes, and nothing else. Those are props of it here, which no table of styles holds. */
  private onShape(element: LookElement, sets: readonly ReadonlySet<string>[]): Handed {
    const lost = this.lostOnShape(element, sets);
    const [first] = lost;
    if (first && element.source) element.file?.ctx.report('native-class', 'warning', `The classes "${[...first.set].join(' ')}" that are handed to this shape say its ${[...new Set(lost.map((l) => l.name))].slice(0, 3).join(', ')}, which only the classes written on the shape itself do here: hand it over as an attribute.`, element.source.node.openingElement);
    return { mode: 'over', text: new Set() };
  }

  private lostOnShape(element: LookElement, sets: readonly ReadonlySet<string>[]): { name: string; set: ReadonlySet<string> }[] {
    return sets.flatMap((set) => {
      const real: LookElement = { ...element, open: [], classes: this.withSet(element, set) };
      const plain: LookElement = { ...element, open: [] };
      return [...SHAPE].flatMap(([name, property]) => {
        const equal = vary((world) => same(property(this.look.read(real, world)), property(this.look.read(plain, world))), (a, b) => a === b);
        return leavesOf(equal).every(Boolean) ? [] : [{ name, set }];
      });
    });
  }

  private withSet(element: LookElement, set: ReadonlySet<string>): LookElement['classes'] {
    const [text = ''] = set;
    const [none, merged] = [this.bare.get(element)?.element.classes, element.open[0]?.merged ?? []];
    // what is there without it stays when nothing of that gives way to it
    if (none && set.size === 1 && !none.has(text) && !element.items.some((i) => i.kind === 'word' && i.merged.some((m) => merged.includes(m)) && replaces(text, i.text, this.conversion.project.root))) return new Map(none).set(text, true);
    const items = [...element.items.filter((i) => i.kind === 'word'), ...[...set].map((text) => ({ kind: 'word' as const, text, when: true as const, merged: element.open[0]?.merged ?? [] }))];
    return presenceOf(items, this.conversion.project.root);
  }

  /** Says once what is lost of the classes that are handed to an element, and where classes nobody hands it here come from. */
  private report(element: LookElement, sets: readonly ReadonlySet<string>[]): void {
    const { file, source } = element;
    if (!file || !source || element.tag === null) return;
    const say = (severity: 'info' | 'warning', code: string, message: string): void => {
      if (this.said.has(message)) return;
      this.said.add(message);
      file.ctx.report(code, severity, message, source.node.openingElement);
    };
    if (!sets.length) say('info', 'native-class', "The classes others give this component are looked up in the output's own table (morph-native/classes.ts), which holds those of the files that are converted together. Convert the files that use it with it.");
    for (const loss of this.look.looseLosses.splice(0)) say(loss.severity, 'native-style', messageOf(loss));
    for (const { property, written } of unread(this.look, looseElement(this.conversion, [...new Set(sets.flatMap((s) => [...s]))]))) {
      const lost = lossOf(property);
      if (lost) say(lost.severity, 'native-style', messageOf({ property, written, why: lost.why }));
    }
    // what the element has anyway runs there: the same class handed to it once more adds nothing
    for (const word of new Set(sets.flatMap((s) => [...s]))) {
      if (element.classes.get(word) === true) continue;
      const still = this.stillWith(word);
      for (const { code, message } of still) say('warning', code, message);
      const state = still.length ? null : this.stateOf(word, element);
      if (state) say('warning', 'native-state', `${word} is handed to this element, and a class that is handed over cannot ask its state (${state}): that style is left out.`);
      const part = still.length || state ? null : this.partOf(word, element);
      if (part) say('warning', 'native-style', `${word} is handed to this element, and a class that is handed over cannot reach a part of it (::${part}): that style is left out.`);
    }
  }

  private readonly still = new Map<string, readonly { code: string; message: string }[]>();

  /** What a class does on the web that a row of the table cannot: a row is a style, which neither runs nor knows a finger. */
  private stillWith(word: string): readonly { code: string; message: string }[] {
    const known = this.still.get(word);
    if (known) return known;
    const element = looseElement(this.conversion, [word]);
    const { animations, paints } = stillIn(this.look, element, OF_THE_PHONE);
    const isForPress = this.look.cascade.rulesOf(word).some((rule) => asksFor(rule.selector, 'active'));
    const found = [
      ...animations.map((one) => ({ code: 'native-still', message: standsStill(one) })),
      ...paints.map((one) => ({ code: 'native-still', message: isNotPainted(one) })),
      ...(isForPress ? [{ code: 'native-state', message: `${word} is handed to this element, and a class that is handed over cannot ask whether the element is pressed: that style is left out.` }] : []),
    ];
    this.still.set(word, found);
    return found;
  }

  /** The part of an element a class is for (`placeholder:text-red-500`): a row of the table is a style of the element itself. */
  private partOf(word: string, element: LookElement): string | null {
    const { tag } = element;
    const shows = (part: string): boolean => /^(?:before|after)$/.test(part) || (part === 'placeholder' && (tag === 'input' || tag === 'textarea')) || (part === 'file-selector-button' && tag === 'input') || (/^first-/.test(part) && tag !== 'input') || (part === 'marker' && /^(?:li|ul|ol|summary)$/.test(tag ?? '')) || (part === 'backdrop' && tag === 'dialog');
    return this.look.cascade.rulesOf(word).find(({ selector }) => selector.part !== null && shows(selector.part))?.selector.part ?? null;
  }

  /** The state of an element that a class asks for before it says anything: a row of the table is read without knowing any. */
  private stateOf(word: string, element: LookElement): string | null {
    const rules = this.look.cascade.rulesOf(word).filter(({ selector }) => !selector.part);
    if (!rules.length) return null;
    const real: LookElement = { ...element, open: [], classes: new Map(element.classes).set(word, true) };
    for (const { selector } of rules) {
      const found = questionsOf(matches(selector, real, hearing(selector))).find((question) => question.kind === 'state');
      if (found?.kind === 'state') return found.state;
    }
    return null;
  }

  private readonly said = new Set<string>();

  private add(words: readonly string[]): void {
    const sorted = [...new Set(words)].sort();
    if (sorted.length) this.sets.set(sorted.join(' '), sorted);
  }

  /** The properties an element would have another value for than on the web, with some classes handed to it. */
  private differences(element: LookElement, set: ReadonlySet<string>, whole: boolean): string[] {
    const real: LookElement = { ...element, open: [], classes: this.withSet(element, set) };
    const words = whole ? [...real.classes].filter(([, when]) => when === true).map(([name]) => name) : [...set];
    const start = World.open.settledBy(NOT_USED);
    // of one class most properties hear nothing, and an element that may get any class of the project is asked about each
    const plain = whole || words.length !== 1 ? null : this.withNone(element);
    const [word = ''] = words;
    const said = plain && this.saidBy(word);
    if (said) this.look.looseLosses.push(...said.losses);
    // with tailwind-merge a class can take others of the element away
    const others = plain && [word, ...[...plain.element.classes].filter(([name, when]) => { const now = real.classes.get(name); return now === undefined || !isSameFormula(now, when); }).map(([name]) => name)];
    if (plain && others) this.look.cascade.alike(real, plain.element, others);
    const changed = others?.map((name) => this.look.cascade.changedBy(name));
    const hears = (name: string): boolean => {
      const known = plain?.properties.get(name);
      return !known || !changed || !said || said.names.has(name) || (GROWS.test(name) && hears('position')) || changed.some((names) => (names.size < known.asked.size ? [...names].some((asked) => known.asked.has(asked)) : [...known.asked].some((asked) => names.has(asked))));
    };
    // made once: what applies to an element is worked out for each new one, and there are many properties and worlds
    const alone = this.looseOf(words);
    const under = whole ? { ...element, classes: new Map(), open: [] } : element;
    // nothing else shows of an element that is not there
    const display = ALL.get('display');
    const isGone = (world: World): boolean => {
      if (display?.(this.look.read(real, world)) !== 'none') return false;
      const reading = this.look.read(alone, world);
      const said = display(reading);
      return (reading.at.touched && said !== undefined ? said : display(this.look.read(under, world))) === 'none';
    };
    const isShown = !hears('display');
    return [...ALL].flatMap(([name, property]) => {
      if (isShown && !hears(name)) return plain?.properties.get(name)?.isOther ? [name] : [];
      const equal = vary((world) => {
        if (name !== 'display' && isGone(world)) return true;
        const wanted = property(this.look.read(real, world));
        const reading = this.look.read(alone, world);
        const said = property(reading);
        const drawn = reading.at.touched && said !== undefined ? said : property(this.look.read(under, world));
        return same(wanted, drawn) || isSameThere(wanted, drawn);
      }, (a, b) => a === b, start);
      return leavesOf(equal).every(Boolean) ? [] : [name];
    }).filter((name) => !(GROWS.test(name) && isApart(this.look.read(real, start).word('position'))));
  }

  private readonly bare = new WeakMap<LookElement, WithNone>();

  /** An element whose place for classes stays empty: which declarations each property hangs on, and which are another then. */
  private withNone(element: LookElement): WithNone {
    let known = this.bare.get(element);
    if (known) return known;
    const { cascade } = this.look;
    const real: LookElement = { ...element, open: [], classes: this.withSet(element, new Set()) };
    const other = new Set(this.differences(element, new Set(), false));
    const start = World.open.settledBy(NOT_USED);
    const properties = new Map([...ALL].map(([name, property]) => {
      const asked = cascade.askedOf(real, () => void vary((world) => property(this.look.read(real, world)), same, start));
      return [name, { asked, isOther: other.has(name) }];
    }));
    this.bare.set(element, (known = { element: real, properties }));
    return known;
  }

  private readonly sayings = new Map<string, { names: ReadonlySet<string>; losses: readonly Loss[] }>();

  /** The properties a class says something of by itself, and what is lost of it. */
  private saidBy(word: string): { names: ReadonlySet<string>; losses: readonly Loss[] } {
    let known = this.sayings.get(word);
    if (known) return known;
    const alone = this.looseOf([word]);
    const losses: Loss[] = [];
    const start = World.open.settledBy(NOT_USED);
    const names = new Set([...ALL].flatMap(([name, property]) => {
      const touched = vary((world) => {
        const reading = this.look.read(alone, world, '', losses);
        property(reading);
        return reading.at.touched;
      }, (a, b) => a === b, start);
      return leavesOf(touched).some(Boolean) ? [name] : [];
    }));
    this.sayings.set(word, (known = { names, losses }));
    return known;
  }

  private readonly loosely = new Map<string, LookElement>();

  /** An element with nothing but some classes. */
  private looseOf(words: readonly string[]): LookElement {
    const key = words.join(' ');
    let element = this.loosely.get(key);
    if (!element) this.loosely.set(key, (element = looseElement(this.conversion, words)));
    return element;
  }

  /**
   * A property as classes by themselves say it, in every state of the phone; undefined where they say nothing. What is
   * the way of React Native anyway counts only when a class sets the property itself: `flex` says nothing of wrapping.
   */
  private loose(words: readonly string[], name: string): StyleTree {
    const property = ALL.get(name);
    const element = this.looseOf(words);
    const isSet = sourcesOf(name).some((css) => this.look.cascade.mentions(element, css));
    const plain = DEFAULTS[name] ?? TEXT_DEFAULTS[name];
    return vary((world) => {
      const reading = this.look.read(element, world);
      const value = property?.(reading);
      return reading.at.touched && (isSet || JSON.stringify(value) !== plain) ? value : undefined;
    }, same, World.open.settledBy(OF_THE_PHONE));
  }

  /**
   * Adds rows for classes that say something else together than one after the other. What the table gives for a set of
   * classes is compared with what the cascade gives, so a set that is still wrong gets a row of its own.
   */
  private together(words: readonly string[], joint: Joint[]): void {
    const inOrder = this.look.cascade.inOrder(words);
    const start = World.open.settledBy(OF_THE_PHONE);
    const isAlways = (tree: Tree<boolean>): boolean => leavesOf(tree).every(Boolean);
    for (const name of ALL.keys()) {
      const plain = DEFAULTS[name] ?? TEXT_DEFAULTS[name];
      const filled = (tree: StyleTree, world: World): NativeValue | undefined => valueIn(tree, world) ?? (plain === undefined ? undefined : (JSON.parse(plain) as NativeValue));
      const agrees = (a: StyleTree, b: StyleTree): boolean => isAlways(vary((world) => same(filled(a, world), filled(b, world)), (x, y) => x === y, start));
      const wanted = this.loose(words, name);
      const others = joint.filter((row) => row.values.has(name) && row.words.every((w) => words.includes(w)));
      const said = [...inOrder.map((w) => this.loose([w], name)), ...others.map((row) => row.values.get(name) ?? { value: undefined })];
      const given = vary((world) => said.map((tree) => valueIn(tree, world)).findLast((v) => v !== undefined), same, start);
      if (agrees(wanted, given)) continue;
      const needed = others.length ? inOrder : inOrder.filter((w) => !agrees(wanted, this.loose(words.filter((other) => other !== w), name)));
      // it has to be said also where it is only what React Native does anyway: one of the classes said something else
      const told = vary((world) => filled(wanted, world), same, start);
      const known = joint.find((row) => row.words.join(' ') === needed.join(' '));
      if (known) known.values.set(name, told);
      else joint.push({ words: needed, values: new Map([[name, told]]) });
    }
  }

  /** Writes the table as a file of the output, when a component reads classes from it. */
  finish(): void {
    if (!this.used) return;
    const words = this.look.cascade.inOrder([...new Set([...this.sets.values()].flat())]);
    const rows = new Map(words.map((word) => [word, rowOf(new Map([...ALL.keys()].map((name) => [name, this.loose([word], name)])))]));
    const joint: Joint[] = [];
    for (const set of [...this.sets.values()].sort((a, b) => a.length - b.length)) if (set.length > 1) this.together(set, joint);
    const silent = words.filter((word) => !rows.get(word)?.size);
    const property = (name: string, value: t.Expression): t.ObjectProperty => t.objectProperty(/^[A-Za-z_$][\w$]*$/.test(name) ? t.identifier(name) : t.stringLiteral(name), value);
    const table = t.objectExpression([
      property('classes', t.objectExpression([...rows].filter(([, row]) => row.size).map(([word, row]) => property(word, rowNode(row))))),
      ...(joint.length ? [property('together', t.arrayExpression(joint.map((row) => t.arrayExpression([t.stringLiteral(row.words.join(' ')), rowNode(rowOf(row.values))]))))] : []),
      ...(silent.length ? [property('silent', t.stringLiteral(silent.join(' ')))] : []),
    ]);
    const hook = t.exportNamedDeclaration(t.variableDeclaration('const', [t.variableDeclarator(t.identifier('useLook'), t.callExpression(t.identifier('classTable'), [table]))]));
    let usesPlatform = false;
    t.traverseFast(table, (n) => void (usesPlatform ||= t.isMemberExpression(n) && t.isIdentifier(n.object, { name: 'Platform' })));
    // the table is made once, outside any component: the size of the screen is the one the app started with
    const usesWindow = readWindow(table);
    const usesSpan = readSpans(table);
    const native = [...(usesWindow ? ['Dimensions'] : []), ...(usesPlatform ? ['Platform'] : [])];
    const body: t.Statement[] = [t.importDeclaration([t.importSpecifier(t.identifier('classTable'), t.identifier('classTable'))], t.stringLiteral('./look-classes')), ...(native.length ? [t.importDeclaration(native.map((name) => t.importSpecifier(t.identifier(name), t.identifier(name))), t.stringLiteral('react-native'))] : []), ...(usesSpan ? [t.importDeclaration([t.importSpecifier(t.identifier('spanOf'), t.identifier('spanOf'))], t.stringLiteral('./look-contain'))] : []), hook];
    t.addComment(hook, 'leading', '* The native style of the classes that components hand each other, which each reads when it runs. ');
    this.conversion.write({ path: `${HELPER_FOLDER}/classes.ts`, contents: printProgram(body), kind: 'module' });
  }
}

/** So many classes that a test for each would be more than anybody reads. */
const MANY = 60;

/** Whether an element is a part of a library that the output draws itself: its classes are those of the box the part is. */
const isPart = ({ file, start }: LookElement): boolean => file?.ctx.elements.get(start)?.host?.from.startsWith('helper:lib-') ?? false;

/** Whether an element is a component that somebody hands over (`const Given = as`): it gets the classes as they are, and its own markup puts them on something. */
const isGiven = (element: LookElement): boolean => {
  const { file, source, start } = element;
  return !!source && !isAnyTag(element) && !file?.ctx.elements.get(start)?.host && file?.view.packageOf(source.name.split('.')[0] ?? '', source.scope) === null;
};

/** What is taken out of the row it stands in neither grows nor shrinks with it. */
const isApart = (position: string | null): boolean => position === 'absolute' || position === 'fixed';

type Row = Map<string, { when: Conditions; bag: Bag }>;
interface Joint {
  words: string[];
  values: Map<string, StyleTree>;
}
type Conditions = Partial<Record<'dark' | 'portrait' | 'rtl' | 'ios', boolean> & Record<'width' | 'below' | 'height' | 'shorter', number>>;

const looseElement = (conversion: NativeConversion, words: readonly string[]): LookElement => ({ start: -3, source: null, tag: 'div', drawn: null, parent: bodyOf(conversion), place: null, classes: new Map(words.map((w) => [w, true])), items: [], open: [], unknown: [], inline: [], spreads: [], file: null });

function valueIn(tree: StyleTree, world: World): NativeValue | undefined {
  if ('value' in tree) return tree.value;
  return valueIn(world.ask(tree.question) ? tree.yes : tree.no, world);
}

/** Properties by the conditions they hold under. */
function rowOf(values: ReadonlyMap<string, StyleTree>): Row {
  const row: Row = new Map();
  for (const [name, tree] of values) {
    for (const { when, value } of placesOf(tree, [])) {
      if (value === undefined) continue;
      const key = JSON.stringify(when);
      const part = row.get(key) ?? { when, bag: new Map() };
      row.set(key, part);
      part.bag.set(name, value);
    }
  }
  return row;
}

function placesOf(tree: StyleTree, path: readonly { question: Question; yes: boolean }[]): { when: Conditions; value: NativeValue | undefined }[] {
  if ('question' in tree) return [...placesOf(tree.yes, [...path, { question: tree.question, yes: true }]), ...placesOf(tree.no, [...path, { question: tree.question, yes: false }])];
  const when: Conditions = {};
  for (const { question, yes } of path) {
    if (question.kind === 'dark' || question.kind === 'portrait' || question.kind === 'rtl' || question.kind === 'ios') when[question.kind] = yes;
    if (question.kind !== 'least') continue;
    const [least, less] = question.side === 'width' ? (['width', 'below'] as const) : (['height', 'shorter'] as const);
    if (yes) when[least] = Math.max(when[least] ?? 0, question.points);
    else when[less] = Math.min(when[less] ?? Infinity, question.points);
  }
  return [{ when, value: tree.value }];
}

/** Puts the size of the window where a viewport unit stood; whether there was one. */
function readWindow(table: t.Expression): boolean {
  let found = false;
  t.traverseFast(table, (node) => {
    if (!t.isObjectProperty(node) && !t.isBinaryExpression(node) && !t.isCallExpression(node)) return;
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      const sized = (one: unknown): unknown => {
        const side = t.isIdentifier(one as t.Node, { name: WINDOW.vw }) ? 'width' : t.isIdentifier(one as t.Node, { name: WINDOW.vh }) ? 'height' : null;
        if (!side) return one;
        found = true;
        return t.memberExpression(t.callExpression(t.memberExpression(t.identifier('Dimensions'), t.identifier('get')), [t.stringLiteral('window')]), t.identifier(side));
      };
      Reflect.set(node, key, Array.isArray(child) ? child.map(sized) : sized(child));
    }
  });
  return found;
}

/** Whether a value is worked out from what is around the element that has it. */
function isOfAround(value: NativeValue): boolean {
  let is = false;
  if (isCode(value)) t.traverseFast(value.code, (node) => void (is ||= isVars(node)));
  return is;
}

const PLACE = new RegExp(`${VARS}(?:top|around:-?\\d+)`, 'g');

/** Whether two values are one share of the container around, each read at its own element: the look-up reads that of the element it is for. */
function isSameThere(a: NativeValue | undefined, b: NativeValue | undefined): boolean {
  return isCode(a) && isCode(b) && isOfAround(a) && a.key.replace(PLACE, VARS) === b.key.replace(PLACE, VARS);
}

/** Gives the shares of a container their names in the table's file; whether there was one. */
function readSpans(table: t.Expression): boolean {
  let found = false;
  t.traverseFast(table, (node) => {
    if (!t.isIdentifier(node)) return;
    if (node.name === SPAN_OF) [found, node.name] = [true, 'spanOf'];
    else if (node.name.startsWith(VARS)) node.name = 'vars';
  });
  return found;
}

function rowNode(row: Row): t.Expression {
  const style = (bag: Bag): t.Expression => {
    const object = t.objectExpression([...shortened(bag, new Map([['flexGrow', 2]]))].map(([name, value]) => t.objectProperty(t.identifier(name), isCode(value) ? withPlatform(value.code) : literal(value))));
    return [...bag.values()].some(isOfAround) ? t.arrowFunctionExpression([t.identifier('vars')], object) : object;
  };
  const parts = [...row.values()];
  const [only] = parts;
  if (only && parts.length === 1 && !Object.keys(only.when).length) return style(only.bag);
  return t.arrayExpression(parts.map(({ when, bag }) => t.arrayExpression([literal(when), style(bag)])));
}

/** Whether an element is a shape in a drawing, and not the drawing. */
function isShape(element: LookElement): boolean {
  const host = element.file?.ctx.elements.get(element.start)?.host;
  return host?.from === 'react-native-svg' && host.name !== 'Svg';
}
