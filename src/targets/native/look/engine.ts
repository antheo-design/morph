import { existsSync, readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverseText } from './read/candidates.js';
import type { NativeContext, NativeConversion } from '../plan.js';
import { attributeOf, bare, viewOf, type FileView, type SourceElement } from '../elements/file.js';
import { componentFunction, returnsOf } from '../elements/shows.js';
import { framesAtRun } from '../elements/style-at-run.js';
import { Around } from './around.js';
import { Anchors } from './anchors.js';
import { Cascade } from './cascade/cascade.js';
import { attributeFits, fitsBySelf, hasPartStates, isOfParts, isTyped } from './cascade/match.js';
import { Inheritance, holdsUnseen } from './inherit.js';
import { BROWSER_SHEET } from './css/defaults.js';
import type { AttributeTest, Compound, Selector } from './css/selector.js';
import { Sheets, type Rule } from './css/sheet.js';
import { Marks } from './marks.js';
import { Uses } from './uses.js';
import { ownerOf } from './write/asking.js';
import { roomAround, spanAround } from './write/containers.js';
import { DEFAULTS, type NativeProperty } from './native/box.js';
import { draws } from './native/content.js';
import { Insides } from './insides.js';
import { hasCells, isPinned, isRowOfColumns } from './native/grid.js';
import { Reading, type Loss, type ParentLayout, type Spacing } from './native/reading.js';
import { same, type NativeValue } from './native/values.js';
import { moduleName } from './read/classes.js';
import { behind, handedOver, type Behind } from './read/behind.js';
import { isIconElement } from './read/icons.js';
import { placeOf } from './read/place.js';
import { propOf } from './read/handed.js';
import { Reaches } from './read/reach.js';
import { isTaken, StyleReaches, textBy, variableBy } from './read/styles.js';
import { ClassBook } from './write/classes.js';
import { bodyOf, isAnyTag, isSame, lookFileOf, pageTag, readAgain, type Settled, THEME_ATTRIBUTES, THEME_CLASSES, type LookElement, type Standing, type LookFile, type Outside } from './read/tree.js';
import { compileSheet, compileTailwind, isTailwindSheet, usesTailwind, preflightSheet } from './tailwind.js';
import { PaintOrder } from './order.js';
import { failsWithout, settled, varyStyle } from './there.js';
import { leavesOf, sameTree, vary, World, type Formula, type Settle, type Tree } from './world.js';
import { isCssModule } from '../../../analyzer/sheets.js';

/** A style property, worked out in every world that changes it. */
export type StyleTree = Tree<NativeValue | undefined>;
export type Styles = Map<string, StyleTree>;

/**
 * The styles of one conversion: every rule that can reach an element of it, in one cascade, and the native style that
 * comes of it. Everything that writes a style asks here, so what is worked out while compiling and what the output's
 * own table says when it runs come from the same rules.
 */
export class Look {
  /** what could not be read or found, in plain sentences */
  readonly notes: string[] = [];
  /** by the element of the source, because parts of one are read apart from the rest of it */
  private readonly losses = new Map<SourceElement, Loss[]>();
  /** what is lost of classes that are read without the element they will be on */
  readonly looseLosses: Loss[] = [];
  /** the styles of classes that components hand each other */
  readonly classes: ClassBook;
  /** what styles only known at run time say about text */
  readonly styleReaches = new StyleReaches((fn) => this.usesOf(fn), textBy);
  /** the text properties such a style takes from the box around it: `color: 'inherit'` */
  readonly takesReaches = new StyleReaches((fn) => this.usesOf(fn), textBy, isTaken);
  /** which variables of CSS they set */
  readonly varReaches = new StyleReaches((fn) => this.usesOf(fn), variableBy);
  /** which variables come from out of sight */
  readonly fromAround = new Around(this);
  readonly anchors = new Anchors(this);
  /** what elements are for those in other components that ask */
  readonly marks = new Marks(this);
  /** what stands around each use of a component */
  readonly useSites = new Uses(this);
  /** what is painted over what comes after it */
  readonly order = new PaintOrder(this);
  /** where text has its style from */
  readonly inherits = new Inheritance(this);

  /** the variables that `@keyframes` ask for which a `<style>` has only when the app runs; null when nothing makes any */
  readonly framesAtRun: ReadonlySet<string> | null;

  private constructor(
    readonly conversion: NativeConversion,
    readonly cascade: Cascade,
    /** whether Tailwind's base styles are part of the page */
    readonly preflight: boolean,
    private readonly settled: Settled = new Map(),
  ) {
    this.framesAtRun = framesAtRun(conversion);
    this.classes = new ClassBook(this, conversion, new Reaches(conversion, (fn) => this.usesOf(fn)));
  }

  static async of(conversion: NativeConversion): Promise<Look> {
    const sheets = new Sheets();
    const notes: string[] = [];
    sheets.add(BROWSER_SHEET, { origin: 'browser' });
    // `display: 'flex'` of a style is a word of Tailwind too, so where nothing says that a project has it, only a class can
    const said = usesTailwind(conversion);
    const tailwind = said === 'maybe' && ![...conversion.files.values()].some(({ code }) => /\bclass(?:Name)?\b/.test(code)) ? 'no' : said;
    let preflight = false;
    if (tailwind !== 'no') {
      const words = new Set<string>();
      for (const ctx of conversion.files.values()) traverseText(ctx.ast, (word) => void words.add(word));
      try {
        const { css, notes: more } = await compileTailwind(conversion, [...words]);
        // without a sign of Tailwind in the project, only classes that are Tailwind's make it one of its projects
        const used = tailwind === 'yes' || /@layer utilities\s*\{\s*\S/.test(css);
        if (used) {
          sheets.add(css);
          sheets.knowReset(preflightSheet());
          notes.push(...more);
          preflight = true;
        }
      } catch (error) {
        notes.push(`Tailwind could not read the project's style sheet, so its classes have no style: ${error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error)}`);
      }
    }
    for (const rules of conversion.packageRules) sheets.add(rules);
    notes.push(...addComposed(conversion));
    for (const sheet of conversion.css) {
      const { file, rel, code } = sheet;
      // the sheet that loads Tailwind is in what it compiled
      if (/@import\s+(?:url\()?["']tailwindcss|@tailwind\s+\w|@theme\b/.test(code) && !isCssModule(rel)) continue;
      const css = isTailwindSheet(code) ? await compileSheet(conversion, file, code).catch(() => code) : code;
      sheets.add(css, { file, ...(isCssModule(rel) ? { rename: (name: string) => moduleName(conversion.css, sheet, name) } : {}) });
    }
    for (const rules of conversion.rules) sheets.add(rules);
    const look = new Look(conversion, new Cascade(sheets), preflight);
    look.notes.push(...notes);
    bodyOf(conversion).outside = look.outside;
    look.cascade.around = look.fromAround;
    look.cascade.anchors = look.anchors;
    return look;
  }

  /** The same styles read once more, with classes that are handed to some elements as classes of those. */
  withHanded(settled: Settled): Look {
    const { conversion, cascade } = this;
    readAgain(conversion);
    const next = new Look(conversion, cascade, this.preflight, settled);
    next.notes.push(...this.notes);
    bodyOf(conversion).outside = next.outside;
    cascade.around = next.fromAround;
    cascade.anchors = next.anchors;
    return next;
  }

  file(ctx: NativeContext): LookFile {
    return lookFileOf(ctx, (element) => (this.isIcon(viewOf(ctx), element) ? 'svg' : null), this.settled);
  }

  private readonly icons = new Map<SourceElement, boolean>();

  isIcon(view: FileView, element: SourceElement): boolean {
    let is = this.icons.get(element);
    if (is === undefined) this.icons.set(element, (is = isIconElement(view, element)));
    return is;
  }

  element(ctx: NativeContext, node: t.JSXElement): LookElement | null {
    return this.file(ctx).of(node);
  }

  /** What was lost on an element while its style was worked out. */
  lossesOf(element: LookElement): Loss[] {
    if (!element.source) return this.looseLosses;
    let list = this.losses.get(element.source);
    if (!list) this.losses.set(element.source, (list = []));
    return list;
  }

  /** `losses`: where what a phone cannot do is noted; left out for a look at a value nobody is going to write. */
  read(element: LookElement, world: World, part = '', losses = this.lossesOf(element)): Reading {
    return new Reading({
      cascade: this.cascade, element, world, part, losses, touched: false, inline: false,
      parent: (w) => (part ? this.inside(element, w) : this.around(element, w)),
      isHeld: () => !!part || !element.parent?.source || this.isHighBy(element.parent, world),
      isBetween: () => !part && this.isBetween(element),
      isRaised: () => !part && this.order.isRaised(element),
      isApart: () => !part && this.order.isApart(element),
      gives: () => (part ? null : this.spacing(element, world)),
      given: () => (part ? null : this.given(element, world)),
      lender: () => (element.source ? this.inherits.lender(element, 'color', world) : 'known'),
      before: () => (part ? null : siblingBefore(element)),
      ends: () => (part ? { first: false, last: false } : endsOf(element)),
      takesAgain: (one) => this.takesAgain(one),
      room: () => (part ? null : roomAround(this, element)),
      span: (side) => spanAround(this, element, side),
      isLine: () => !part && this.isLine(element),
      spares: () => !part && element.source !== null && this.spared.has(element.source),
    });
  }

  /** elements that may get a box around them for sizes a phone cannot add up (write/spare.ts) */
  readonly spared = new WeakSet<SourceElement>();

  private readonly lines = new WeakMap<LookElement, boolean>();

  private isLine(element: LookElement): boolean {
    let is = this.lines.get(element);
    if (is === undefined) this.lines.set(element, (is = this.hasWords(element) && this.laysOut(element)));
    return is;
  }

  /** Whether an element lays what is in it out, in any world. */
  laysOut(element: LookElement): boolean {
    return this.words(element, 'display').some((display) => /^(?:inline-)?(?:flex|grid)$/.test(display));
  }

  /** Whether what is in an element is more than one thing, and one of them words or something that stands among words. */
  hasWords(element: LookElement): boolean {
    const inside = element.source ? (element.file?.childrenOf(element) ?? []) : [];
    return inside.length > 1 && inside.some(({ element: child }) => !child || this.words(child, 'display').includes('inline'));
  }

  /** The computed word of a property at rest and in every other world: for questions about what kind of box an element is. */
  words(element: LookElement, property: string): string[] {
    const tree = vary((world) => this.read(element, world).word(property), (a, b) => a === b);
    return leavesOf(tree);
  }

  /** Whether something holds for an element in any world. */
  some(element: LookElement, holds: (reading: Reading) => boolean, part = ''): boolean {
    return leavesOf(vary((world) => holds(this.read(element, world, part)), (a, b) => a === b)).some(Boolean);
  }

  /** How an element lays out what is in it. */
  inside(element: LookElement, world: World): ParentLayout {
    if (!element.source) return element.tag === 'body' ? 'unknown' : 'block';
    if (pageTag(element) === null) return 'unknown';
    if (element.file?.ctx.elements.get(element.start)?.isText) return 'text';
    const r = this.read(element, world);
    const display = r.word('display');
    if (/flex$/.test(display)) return r.word('flex-direction').startsWith('column') ? 'column' : 'row';
    if (/grid$/.test(display)) return isRowOfColumns(r) ? 'row' : hasCells(r) || this.isPinned(element) ? 'grid' : this.mayBeHigher(r) ? 'rows' : 'stack';
    return display === 'table-row' ? 'row' : 'block';
  }

  private readonly pinned = new Map<LookElement, boolean>();

  /** Whether something in a grid says which row it stands in. */
  private isPinned(grid: LookElement): boolean {
    let is = this.pinned.get(grid);
    if (is === undefined) this.pinned.set(grid, (is = (grid.file?.childrenOf(grid) ?? []).some(({ element }) => element?.source && this.some(element, isPinned))));
    return is;
  }

  /** Whether the Grid of the output lays an element out, on some screen or in some state. */
  isGrid(element: LookElement): boolean {
    const layouts = vary((world) => this.inside(element, world), (a, b) => a === b);
    return leavesOf(layouts).includes('grid');
  }

  /** Whether a grid may get higher than its rows, which on the web share the height that is left. */
  mayBeHigher(r: Reading): boolean {
    if (r.size('height') ?? r.size('min-height')) return !/^(?:start|center|end|space-.*)$/.test(r.word('align-content'));
    const layout = r.at.parent(r.world);
    if (layout === 'column') return (r.number('flex-grow') ?? 0) !== 0;
    const around = layout === 'row' ? r.around() : null;
    return !!around && /^(?:normal|stretch|)$/.test(r.word('align-self') === 'auto' ? around.word('align-items') : r.word('align-self'));
  }

  /** How what an element stands in lays it out; for the root of a component, how every use of it does. */
  around(element: LookElement, world: World): ParentLayout {
    const { parent } = element;
    if (!parent) return 'unknown';
    const part = parent.source && parent.tag !== null ? null : this.partOf(element);
    if (part) return this.around(part, world);
    if (parent.source) return this.legendOf(parent) === element ? 'block' : this.inside(parent, world);
    return this.uses(element);
  }

  /** The part of a library an element is drawn in the place of: `<Menu.Item render={<button/>}/>`. A component of the project may put more around it. */
  private partOf({ source, file }: LookElement): LookElement | null {
    const at = source?.path.parentPath;
    const attribute = at?.isJSXExpressionContainer() ? at.parentPath : at;
    if (!attribute?.isJSXAttribute() || attribute.node.name.name !== 'render') return null;
    const part = attribute.parentPath?.parentPath;
    const element = part?.isJSXElement() ? file?.of(part.node) : null;
    return element?.source && element.tag === null && !this.componentOf(viewOf(file!.ctx), element.source) ? element : null;
  }

  private used: Map<t.Node, LookElement[]> | null = null;
  private readonly placed = new Map<t.Node, Set<ParentLayout>>();

  /** Every element of the conversion that a component of it stands behind. */
  usesOf(fn: t.Node): readonly LookElement[] {
    if (!this.used) {
      this.used = new Map();
      for (const ctx of this.conversion.files.values()) {
        const view = viewOf(ctx);
        for (const element of this.file(ctx).elements) {
          const { source } = element;
          for (const fn of source ? this.componentsOf(view, source).known : []) {
            const list = this.used.get(fn);
            if (list) list.push(element);
            else this.used.set(fn, [element]);
          }
        }
      }
    }
    return this.used.get(fn) ?? [];
  }

  /** The one element a component of the project always is. */
  rootOf(view: FileView, source: SourceElement): LookElement | null {
    const fn = this.componentOf(view, source);
    const [root, ...more] = fn ? returnsOf(fn) : [];
    if (!fn || !root || more.length) return null;
    for (const ctx of this.conversion.files.values()) {
      const element = this.file(ctx).of(bare(root as t.Expression));
      if (element) return element;
    }
    return null;
  }

  /** The function of a component of the project, and every element that is the outermost of what it draws. */
  topsOf(view: FileView, source: SourceElement): { fn: t.Function; tops: readonly LookElement[] } | null {
    const fn = this.componentOf(view, source);
    return fn && { fn, tops: this.writtenIn(fn).filter((one) => !one.parent?.source && !one.elsewhere) };
  }

  /** What the uses of components say of what they put in them. */
  readonly insides = new Insides((fn) => (this.handedOver.has(fn) ? [] : this.usesOf(fn)));

  /** What selectors ask of elements in other components than the one they are matched in. */
  private readonly outside: Outside = {
    around: (element) => this.standsIn(element, []),
    usedAs: (element) => {
      const fn = !element.parent?.source && !element.elsewhere && element.source ? ownerOf(element.source.path) : null;
      const uses = fn && !this.handedOver.has(fn) ? this.usesOf(fn) : [];
      return uses.length ? uses : null;
    },
    componentIs: ({ source, file }, fn) => !!source && !!file && this.componentOf(file.view, source) === fn,
    brings: (component, compound) => {
      const fn = component.source && component.file && this.componentOf(component.file.view, component.source);
      return !!fn && this.puts(fn, compound, new Set());
    },
    has: (component, compound, atTop, givesNone = false) => {
      const fn = component.source && component.file && this.componentOf(component.file.view, component.source);
      return fn ? this.draws(fn, compound, atTop, givesNone, []) : null;
    },
    holding: ({ source, file }, through = 'children') => {
      const fn = source && file && this.componentOf(file.view, source);
      return fn ? this.holdersIn(fn, through, []) : null;
    },
    knows: ({ classes, attributes }) => classes.every((name) => this.allClasses.has(name)) && attributes.every((test) => this.isNamed(test) || (isOfParts(test.name) && this.hasParts)),
    strangers: (compound, { source }, isMade) => {
      const own = source && ownerOf(source.path);
      return [...this.conversion.files.values()].some((ctx) => this.file(ctx).elements.some((e) => e.source && (!own || (isMade && !!e.elsewhere) || ownerOf(e.source.path) !== own) && fitsBySelf(compound, e) !== false));
    },
    mayHold: (compound, element) => {
      const holds = (one: LookElement): boolean => one.tag === null || isSame(one, element) || holdsUnseen(one) || !one.file || one.file.childrenOf(one).some((slot) => !slot.element || holds(slot.element));
      return [...this.conversion.files.values()].some((ctx) => this.file(ctx).elements.some((one) => fitsBySelf(compound, one) !== false && holds(one)));
    },
    holdsInside: (element, selector) => this.insides.of(element, selector),
    isOurs: ({ source, file }) => !!source && !!file && this.componentOf(file.view, source) !== null,
    variablesOf: (element) => this.varReaches.names(element),
    mark: (compound) => this.marks.nameOf(compound),
    handed: (element, name) => element.open.filter(({ code }) => this.marks.reaches.of(code, element).sets.some((set) => set.has(name))),
    told: (name, asker, ask) => this.useSites.toldBy(name, asker, ask),
    held: (selector) => this.marks.heldName(selector),
    isField: (component) => this.isFieldOf(component, []),
    use: (selector, index, asker, isNear, isHanded) => this.useSites.nameOf(selector, index, asker, isNear, isHanded),
    switchesTheme: () => (this.ownTheme ??= this.setsTheme()),
  };

  /** Whether a component of the project is a field to type in that takes the props it is given. */
  private isFieldOf({ source, file, tag }: LookElement, seen: readonly t.Node[]): boolean {
    if (!source || !file || tag !== null || seen.includes(source.node)) return false;
    const root = this.rootOf(file.view, source);
    return !!root?.spreads.length && (isTyped(root) || this.isFieldOf(root, [...seen, source.node]));
  }

  private ownTheme: boolean | null = null;

  private names: Set<string> | null = null;

  /** Every class an element of the project can have. */
  private get allClasses(): ReadonlySet<string> {
    return (this.names ??= new Set([...this.conversion.files.values()].flatMap((ctx) => this.file(ctx).elements.flatMap((e) => [...e.classes.keys()]))));
  }

  private standsIn(element: LookElement, through: readonly t.Node[]): { at: readonly (Standing | null)[]; open: boolean } {
    const { elsewhere, source, through: prop } = element;
    if (elsewhere) return { at: elsewhere.at.map((one) => ({ in: one, through: prop })), open: elsewhere.unseen };
    const fn = source?.path.findParent((p) => p.isFunction() && this.usesOf(p.node).length > 0)?.node;
    if (!fn || through.includes(fn)) return { at: [null], open: false };
    const each = this.usesOf(fn).map((use) => (use.parent?.source ? { at: [{ in: use.parent, through: use.through }], open: false } : this.standsIn(use, [...through, fn])));
    return { at: each.flatMap((one) => [...one.at]), open: each.some((one) => one.open) };
  }

  /** The elements of a component that show the children it is given, or another prop, through components that hand them on. */
  private holdersIn(fn: t.Function, prop: string, through: readonly t.Node[]): readonly LookElement[] | null {
    if (through.includes(fn)) return null;
    const found: LookElement[] = [];
    for (const one of this.writtenIn(fn)) {
      const { file, source, tag } = one;
      if (!file || !source) return null;
      const shows = file.childrenOf(one).some(({ element, path }) => !element && !!path && t.isExpression(path.node) && propOf(path.node, fn, placeOf(file.view, path.scope)) === prop);
      if (!shows && !(prop === 'children' && holdsWhatIsSpread(fn, source.node))) continue;
      if (tag !== null || isAnyTag(one)) found.push(one);
      else {
        const inner = this.componentOf(file.view, source);
        const more = inner && this.holdersIn(inner, 'children', [...through, fn]);
        if (!more) return null;
        found.push(...more);
      }
    }
    // children that are shown some other way, or by whoever the component stands in
    return found.length ? found : null;
  }

  private parts: boolean | null = null;

  /** Whether the project uses a library whose parts say what they are in. */
  private get hasParts(): boolean {
    return (this.parts ??= [...this.conversion.files.values()].some((ctx) => this.file(ctx).elements.some(hasPartStates)));
  }

  private readonly named = new Map<string, boolean>();

  /** Whether the code of the project has the name of an attribute in it, or of the variable `[style*="--x"]` asks for. */
  private isNamed({ name, value }: AttributeTest): boolean {
    const wanted = name === 'style' ? value.replace(/[\s:]+/g, '') : name;
    let is = this.named.get(wanted);
    if (is === undefined) {
      const inScript = wanted.startsWith('data-') ? `dataset.${wanted.slice('data-'.length).replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}` : wanted;
      this.named.set(wanted, (is = [...this.conversion.files.values()].some(({ code }) => code.includes(wanted) || code.includes(inScript))));
    }
    return is;
  }

  /** Whether what a component draws has an element that fits: always, never, or null for at times. */
  private draws(fn: t.Function, compound: Compound, atTop: boolean, givesNone: boolean, through: readonly t.Node[]): boolean | null {
    if (through.includes(fn)) return false;
    let isAt = false;
    for (const one of this.writtenIn(fn)) {
      const { source, file, tag, parent } = one;
      if (atTop && parent?.source) continue;
      const inner = tag === null && source && file ? this.componentOf(file.view, source) : null;
      const own = givesNone && one.spreads.every((spread) => isGivenTo(fn, spread)) ? { ...one, spreads: [] } : one;
      const isGiven = own.spreads.length > 0 || compound.attributes.some(({ name }) => source && attributeOf(source.node, name));
      const fits = tag === null && !isAnyTag(one) && !hasPartStates(one) ? (inner ? this.draws(inner, compound, atTop, !isGiven, [...through, fn]) : false) : fitsBySelf(compound, own);
      if (fits === false) continue;
      if (fits === true && this.isAlwaysIn(fn, one)) return true;
      isAt = true;
    }
    return isAt ? null : false;
  }

  /** Whether an element is there every time its component is: in the one thing it returns, and under no condition on the way. */
  private isAlwaysIn(fn: t.Function, element: LookElement): boolean {
    const { parent, file } = element;
    if (parent?.source) return !!file?.childrenOf(parent).some((slot) => isSame(slot.element, element) && slot.when === true && !slot.loop) && this.isAlwaysIn(fn, parent);
    const returned = returnsOf(fn);
    return returned.length === 1 && returned.every((one) => element.source?.node === bare(one as t.Expression));
  }

  private puts(fn: t.Node, compound: Compound, seen: Set<t.Node>): boolean {
    if (seen.has(fn)) return false;
    seen.add(fn);
    return this.writtenIn(fn).some((one) => {
      const { classes, attributes, tag } = compound;
      // `.card p strong`: the paragraph is asked for by its tag alone
      const says = classes.length + attributes.length > 0;
      if (one.tag === null && isAnyTag(one)) return fitsBySelf({ ...compound, tag: says ? null : tag, ids: [], pseudos: [] }, one) !== false;
      if (one.tag !== null) return says ? fitsBySelf({ ...compound, tag: null, ids: [], pseudos: [] }, one) !== false : tag === one.tag;
      const inner = one.source && one.file && this.componentOf(one.file.view, one.source);
      return !!inner && this.puts(inner, compound, seen);
    });
  }

  /**
   * Whether the app switches between light and dark on an element of its own (`<div className={dark ? 'dark' : ''}>`,
   * `<div data-theme={theme}>`). What is under it follows that, and no theme of the phone's is around it.
   */
  private setsTheme(): boolean {
    const files = [...this.conversion.files.values()];
    // the class is on the page itself too, put there by next-themes or by a line of the app's own
    if (files.some((ctx) => /\bnext-themes\b|\bdocumentElement\b|\bdocument\.body\b/.test(ctx.code))) return false;
    const isOpen = (fits: Formula | null | undefined): boolean => fits !== undefined && typeof fits !== 'boolean';
    return files.some((ctx) =>
      this.file(ctx).elements.some(
        (e) => e.tag !== null && !/^(?:html|body)$/.test(e.tag) && (THEME_CLASSES.some((name) => isOpen(e.classes.get(name))) || THEME_ATTRIBUTES.some((name) => e.source && attributeOf(e.source.node, name) && isOpen(attributeFits({ name, operator: '=', value: 'dark', ignoreCase: false }, e)))),
      ),
    );
  }

  private readonly again = new Map<LookElement | t.Node, boolean>();

  /** Whether something in an element takes touches although the element takes none. */
  private takesAgain(element: LookElement): boolean {
    return this.once(element, () => {
      const { file, source } = element;
      if (!file || !source) return false;
      if (this.standingIn(element).some((one) => this.takes(one))) return true;
      // `{children}`: what is written in the uses of the component
      if (!file.childrenOf(element).some((slot) => !slot.element)) return false;
      const fn = source.path.findParent((p) => p.isFunction() && this.usesOf(p.node).length > 0);
      return !!fn && this.usesOf(fn.node).some((use) => this.standingIn(use).some((one) => this.takes(one)));
    });
  }

  private takes(one: LookElement): boolean {
    if (this.cascade.mentions(one, 'pointer-events') && this.some(one, (r) => r.winner('pointer-events') !== null && r.word('pointer-events') !== 'none')) return true;
    const fn = one.source && one.file && this.componentOf(one.file.view, one.source);
    return !!fn && this.once(fn, () => this.writtenIn(fn).some((inner) => this.takes(inner)));
  }

  /** Until an answer is known, a component that stands in itself says no. */
  private once(of: LookElement | t.Node, ask: () => boolean): boolean {
    const known = this.again.get(of);
    if (known !== undefined) return known;
    this.again.set(of, false);
    const answer = ask();
    this.again.set(of, answer);
    return answer;
  }

  /** The elements of a file that stand in one of its elements, at any depth. */
  private standingIn(element: LookElement): LookElement[] {
    const isIn = (one: LookElement): boolean => [one.parent, ...(one.elsewhere?.at ?? [])].some((up) => up === element || (!!up?.source && isIn(up)));
    return (element.file?.elements ?? []).filter(isIn);
  }

  /** The elements written in a function of the project. */
  writtenIn(fn: t.Node): readonly LookElement[] {
    if (!this.written) {
      this.written = new Map();
      for (const ctx of this.conversion.files.values()) for (const element of this.file(ctx).elements) {
        for (let at: NodePath | null | undefined = element.source?.path.parentPath; at; at = at.parentPath) {
          if (!at.isFunction()) continue;
          const list = this.written.get(at.node);
          if (list) list.push(element);
          else this.written.set(at.node, [element]);
        }
      }
    }
    return this.written.get(fn) ?? [];
  }

  private written: Map<t.Node, LookElement[]> | null = null;

  private readonly legends = new Map<LookElement, LookElement | null>();

  /** The legend of a `<fieldset>`: it stands above the rest, whatever way that is laid out, unless it floats or is out of the flow. */
  legendOf(element: LookElement): LookElement | null {
    if (element.tag !== 'fieldset') return null;
    let legend = this.legends.get(element);
    if (legend === undefined) {
      const isTaken = (one: LookElement): boolean => this.words(one, 'position').some((p) => /^(?:absolute|fixed)$/.test(p)) || this.words(one, 'float').some((f) => f !== 'none' && f !== '');
      legend = (element.file?.childrenOf(element) ?? []).find((slot) => slot.element?.tag === 'legend' && !slot.loop && !isTaken(slot.element))?.element ?? null;
      this.legends.set(element, legend);
    }
    return legend;
  }

  /** The function of the project that an element of a component calls. */
  componentOf(view: FileView, { name, tag, scope }: SourceElement): t.Function | null {
    if (tag !== null || name.includes('.')) return null;
    const own = view.valueOf(name, scope);
    const other = own ? null : view.imported(name, scope);
    return componentFunction(own ?? other?.view.topLevel(other.exported) ?? null);
  }

  /** The components of the project an element may be, whatever name it goes by; `open` when nobody can say which of those that are handed on. */
  componentsOf(view: FileView, source: SourceElement): Behind {
    const one = this.componentOf(view, source);
    return one ? { known: [one], open: false } : behind(view, source);
  }

  private handed: ReadonlySet<t.Function> | null = null;

  /** The components that are handed on as values, to be drawn by an element nobody can follow. */
  get handedOver(): ReadonlySet<t.Function> {
    return (this.handed ??= handedOver(this.conversion));
  }

  private unnamed: readonly LookElement[] | null = null;

  /** The elements that may be any component that is handed on. */
  get openElements(): readonly LookElement[] {
    return (this.unnamed ??= [...this.conversion.files.values()].flatMap((ctx) => this.file(ctx).elements.filter(({ source }) => source && this.componentsOf(viewOf(ctx), source).open)));
  }

  /** How the places a component is used in lay out its root, when all of them do the same. */
  private uses(element: LookElement): ParentLayout {
    const { elsewhere } = element;
    if (element.isOnPage) return 'block';
    if (elsewhere) return elsewhere.unseen ? 'unknown' : this.shared(new Set(elsewhere.at.map((place) => this.laidOutBy(place))));
    const fn = element.source?.path.findParent((p) => p.isFunction() && this.usesOf(p.node).length > 0);
    if (!fn || !returnsOf(fn.node as t.Function).some((v) => within(v, element.source?.node ?? null))) return 'unknown';
    let layouts = this.placed.get(fn.node);
    if (!layouts) {
      // until it is known, a component that stands in itself is laid out by nobody
      this.placed.set(fn.node, (layouts = new Set()));
      for (const { parent } of this.usesOf(fn.node)) layouts.add(this.laidOutBy(parent));
    }
    return this.shared(layouts);
  }

  /** Whether an inline block is the root of a component that no other element of the conversion is, so that nothing says what it will stand in. */
  isUnplaced(element: LookElement): boolean {
    const { source, parent, elsewhere } = element;
    const fn = source && pageTag(element) !== null && !parent?.source && !elsewhere ? ownerOf(source.path) : null;
    if (!fn || this.usesOf(fn).length || !returnsOf(fn as t.Function).some((value) => within(value, source?.node ?? null))) return false;
    const isInline = this.words(element, 'display').every((display) => /^inline/.test(display)) && !this.words(element, 'position').some((p) => /^(?:absolute|fixed)$/.test(p));
    return isInline && !this.words(element, 'width').some((width) => /%$/.test(width));
  }

  /**
   * Whether a component is a box in a line of text whose place its root cannot say: it is used in rows as well, or the text
   * here is centred. A line of its own around it does.
   */
  standsByLine(ctx: NativeContext, node: t.JSXElement): boolean {
    const use = this.element(ctx, node);
    if (!use?.source || !use.parent?.source) return false;
    const inner = this.topsOf(viewOf(ctx), use.source);
    if (!inner?.tops.length) return false;
    const isInLine = (top: LookElement): boolean => pageTag(top) !== null && this.words(top, 'display').every((display) => /^inline/.test(display)) && !this.words(top, 'position').some((p) => /^(?:absolute|fixed)$/.test(p));
    const boxes = this.blocksAround(use);
    if (!boxes || !inner.tops.every(isInLine)) return false;
    if (boxes.some((box) => this.words(box, 'text-align').some((side) => /^(?:center|right|end)$/.test(side)))) return true;
    return this.usesOf(inner.fn).some((other) => !other.parent?.source || !this.blocksAround(other) || pageTag(other.parent) === null);
  }

  /** Which side the lines in a component stand on that puts what it is given in a block; null where it does not, or nobody can tell. */
  lineSideIn(ctx: NativeContext, node: t.JSXElement): 'start' | 'center' | 'end' | null {
    const element = this.element(ctx, node);
    const fn = element?.source && element.tag === null && !isAnyTag(element) ? this.componentOf(viewOf(ctx), element.source) : null;
    const boxes = fn && this.holdersIn(fn, 'children', []);
    if (!boxes?.every((box) => /^(?:div|section|article|main|aside|header|footer|form|li|nav|figure|fieldset|td|th|dd|blockquote)$/.test(pageTag(box) ?? '') && this.words(box, 'display').every((display) => BLOCKS.test(display)))) return null;
    const sides = new Set(boxes.flatMap((box) => this.words(box, 'text-align')).map((side) => (side === 'center' ? 'center' : /^(?:right|end)$/.test(side) ? 'end' : 'start')));
    const [only = 'start'] = sides;
    return sides.size > 1 ? null : only;
  }

  /** The boxes that lay out what stands beside a component: the one it is in, or those of the component it is given to. Null when nobody can say. */
  boxesAround({ parent, elsewhere }: LookElement): readonly LookElement[] | null {
    if (!parent?.source || elsewhere) return null;
    const fn = parent.tag === null && parent.file && !isAnyTag(parent) ? this.componentOf(parent.file.view, parent.source) : null;
    return pageTag(parent) !== null ? [parent] : fn ? this.holdersIn(fn, 'children', []) : null;
  }

  private items: ReadonlySet<t.Node> | null = null;

  /**
   * The elements at the top of components, and of markup that is held in a name, that are items of a flex or grid box
   * wherever they are shown: what is inline there is not in one line of text. Found before any pass changes the tree.
   */
  findItems(): ReadonlySet<t.Node> {
    return (this.items ??= new Set([...this.conversion.files.values()].flatMap((ctx) => this.file(ctx).elements.flatMap((one) => (one.source && !one.parent?.source && this.isItem(one, []) ? [one.source.node] : [])))));
  }

  /** Whether a fragment that nothing is written around holds such items. */
  holdsItems(fragment: t.JSXFragment): boolean {
    const items = this.findItems();
    let does = false;
    t.traverseFast(fragment, (node) => void (does ||= items.has(node)));
    return does;
  }

  private isItem(element: LookElement, seen: readonly t.Function[]): boolean {
    const { elsewhere, source } = element;
    if (elsewhere) return !elsewhere.unseen && elsewhere.at.length > 0 && elsewhere.at.every((place) => this.laysOutItems(place));
    const fn = source ? ownerOf(source.path) : null;
    if (!fn || seen.includes(fn) || this.handedOver.has(fn)) return false;
    const uses = this.usesOf(fn);
    return uses.length > 0 && uses.every((use) => (use.parent?.source ? (this.boxesAround(use)?.every((box) => this.laysOutItems(box)) ?? false) : this.isItem(use, [...seen, fn])));
  }

  private laysOutItems(box: LookElement): boolean {
    return leavesOf(vary((world) => this.inside(box, world), (a, b) => a === b)).every((layout) => /^(?:row|column|grid|stack|rows)$/.test(layout));
  }

  /** Those boxes, when they are blocks. */
  private blocksAround(use: LookElement): readonly LookElement[] | null {
    const boxes = this.boxesAround(use);
    return boxes?.every((box) => this.words(box, 'display').every((display) => BLOCKS.test(display))) ? boxes : null;
  }

  private laidOutBy(parent: LookElement | null): ParentLayout {
    const layout = parent?.source ? this.inside(parent, World.open.settledBy(() => false)) : 'unknown';
    // `grid md:grid-cols-3`: what is under each other on a phone stands in cells on a larger screen
    return layout === 'stack' && parent && this.isGrid(parent) ? 'grid' : layout;
  }

  /**
   * Whether anything but what is in a box says how high it is. Where nothing does, a share of its height is none: `flex-1`
   * in such a column is as high as its content on the web.
   */
  private isHighBy(element: LookElement, world: World, seen: readonly LookElement[] = []): boolean {
    if (seen.includes(element)) return false;
    const way = [...seen, element];
    const isAroundHigh = (one: LookElement): boolean => {
      const { parent } = one;
      if (parent?.source) return this.isHighBy(parent, world, way);
      const fn = one.source ? ownerOf(one.source.path) : null;
      return !!one.elsewhere || (!!fn && this.usesOf(fn).some((use) => isAroundHigh(use)));
    };
    if (element.tag === null) {
      const fn = element.source && element.file && !isAnyTag(element) ? this.componentOf(element.file.view, element.source) : null;
      const holders = fn && this.holdersIn(fn, 'children', []);
      return !holders || holders.some((one) => this.isHighBy(one, world, way));
    }
    const r = this.read(element, world, '', []);
    const height = r.size('height');
    if (height) return !('share' in height) || isAroundHigh(element);
    // whoever uses the component may say it
    if (element.open.length || element.spreads.length) return true;
    if (/^(?:absolute|fixed)$/.test(r.word('position'))) return r.word('top') !== 'auto' && r.word('bottom') !== 'auto';
    const layout = this.around(element, world);
    if (layout === 'block' || layout === 'text') return false;
    if (layout === 'column') return r.number('flex-grow') !== 0 && isAroundHigh(element);
    if (layout === 'row') {
      const own = r.word('align-self');
      const across = own === 'auto' && element.parent?.source && pageTag(element.parent) !== null ? this.read(element.parent, world, '', []).word('align-items') : own;
      if (!/^(?:auto|normal|stretch|)$/.test(across)) return false;
    }
    return isAroundHigh(element);
  }

  /** One word for how several places lay something out. */
  private shared(layouts: ReadonlySet<ParentLayout>): ParentLayout {
    const [only] = layouts;
    if (layouts.size === 1 && only) return only;
    // what a cell of a grid needs changes nothing in a box that is as high as what is in it
    return layouts.has('grid') && [...layouts].every((l) => l === 'grid' || l === 'stack' || l === 'block') ? 'grid' : 'unknown';
  }

  private between: ReadonlySet<LookElement> | null = null;

  /**
   * Whether an element stands between a box out of the flow and the box that one is placed in. On the web such an element
   * is passed over; on a phone the nearest box counts, unless it says that it is `static`. The way goes through the
   * components of the project: a badge that is one is placed in what is around it where it is used. The same is asked of
   * every box where code reads how far an element is from the box it is placed in (`offsetLeft`).
   */
  private isBetween(element: LookElement): boolean {
    let set = this.between;
    if (!set) {
      const files = [...this.conversion.files.values()];
      const passed = new Set<LookElement>();
      // what is asked meanwhile is what kind of box an element is, which does not hang on this
      this.between = passed;
      const isMeasured = files.some(({ code }) => /\boffset(?:Left|Top|Parent)\b/.test(code));
      for (const ctx of files) for (const one of this.file(ctx).elements) {
        if (this.words(one, 'position').includes('absolute')) this.passUp(one, passed, new Set());
        else if (this.hasPlacedPart(one) && this.passed(one, passed)) this.passUp(one, passed, new Set());
        if (isMeasured && one.tag !== null && !this.holdsPlace(one) && one.file?.childrenOf(one).some((slot) => slot.element?.source)) passed.add(one);
      }
      this.between = set = passed;
    }
    return set.has(element);
  }

  /** `after:absolute` on it, which is placed in what is around it unless it is placed itself. */
  private hasPlacedPart(element: LookElement): boolean {
    return ['before', 'after'].some((part) => this.cascade.mentions(element, 'content', part) && this.some(element, (r) => draws(r) && r.word('position') === 'absolute', part));
  }

  /** Adds what is around an element up to the box a box out of the flow in it is placed in; false once that is found. */
  private passUp(element: LookElement, passed: Set<LookElement>, seen: Set<LookElement>): boolean {
    if (seen.has(element)) return true;
    seen.add(element);
    let below = element;
    for (let up = element.parent; up?.source; below = up, up = up.parent) {
      const fn = up.tag === null && up.file && !isAnyTag(up) ? this.componentOf(up.file.view, up.source) : null;
      if (fn) {
        // `<Card><Badge /></Card>`: what the card puts around it comes first
        const holders = this.holdersIn(fn, below.through ?? 'children', []);
        if (!holders?.map((one) => this.passed(one, passed) && this.climbTo(fn, one, passed, seen)).some(Boolean)) return false;
      } else if (up.tag === null || !this.passed(up, passed)) return false;
    }
    if (below.elsewhere) return below.elsewhere.at.map((place) => this.passed(place, passed) && this.passUp(place, passed, seen)).some(Boolean);
    const own = below.source ? ownerOf(below.source.path) : null;
    if (!own) return true;
    return this.usesOf(own).map((use) => this.passUp(use, passed, seen)).some(Boolean);
  }

  /** Goes from an element of a component to the outermost of it, and no further: whether nothing on the way holds a place. */
  private climbTo(fn: t.Function, element: LookElement, passed: Set<LookElement>, seen: Set<LookElement>): boolean {
    for (let up = element.parent; up?.source; up = up.parent) {
      const inner = up.tag === null && up.file && !isAnyTag(up) ? this.componentOf(up.file.view, up.source) : null;
      if (inner && inner !== fn) {
        const holders = seen.has(up) ? null : this.holdersIn(inner, 'children', []);
        seen.add(up);
        if (!holders?.map((one) => this.passed(one, passed) && this.climbTo(inner, one, passed, seen)).some(Boolean)) return false;
      } else if (up.tag === null || !this.passed(up, passed)) return false;
    }
    return true;
  }

  /** Whether a box out of the flow is placed in this element, in any world. */
  private holdsPlace(element: LookElement): boolean {
    return element.tag === null || this.words(element, 'position').some((p) => p !== 'static') || ['transform', 'translate', 'rotate', 'scale', 'filter', 'backdrop-filter', 'perspective'].some((name) => this.cascade.mentions(element, name));
  }

  private passed(element: LookElement, passed: Set<LookElement>): boolean {
    if (this.holdsPlace(element)) return false;
    passed.add(element);
    return true;
  }

  /** The distance what an element stands in puts between all in it; for the root of a component, which rules do that where it is used. */
  private given(element: LookElement, world: World): Spacing | null {
    if (element.parent?.source) return this.spacing(element.parent, world);
    let rules = this.givenTo.get(element);
    if (!rules) {
      // until it is known, a component that stands in itself is given nothing
      this.givenTo.set(element, (rules = new Set()));
      const places = element.elsewhere ? element.elsewhere.at : (this.outside.usedAs(element) ?? []);
      this.givenTo.set(element, (rules = new Set(places.flatMap((place) => [...(element.elsewhere ? this.doneIn(place) : this.doneByParent(place))]))));
    }
    return rules.size ? { gap: 'row-gap', points: 0, rules } : null;
  }

  private readonly givenTo = new WeakMap<LookElement, ReadonlySet<Rule>>();

  /**
   * Whether a rule for whatever stands in something (`divide-y`) has reached what a component draws there: everything it
   * draws at its top is an element that takes the rule itself.
   */
  isTakenInside(use: LookElement, rule: Rule, seen: readonly t.Node[] = []): boolean {
    const fn = use.source && use.file && this.componentOf(use.file.view, use.source);
    if (!fn || seen.includes(fn) || !returnsOf(fn).every((one) => drawsElements(one))) return false;
    const tops = this.writtenIn(fn).filter((one) => !one.parent?.source && !one.elsewhere);
    return tops.length > 0 && tops.every((top) => {
      if (top.tag === null && top.source && top.file && this.componentOf(top.file.view, top.source)) return this.isTakenInside(top, rule, [...seen, fn]);
      return !this.given(top, World.open)?.rules.has(rule) && [...this.cascade.properties(top)].some((name) => this.cascade.applied(top, name).some((one) => one.rule === rule));
    });
  }

  /** The rules for all children of what an element stands in that are done there, as its `gap`, on any screen. */
  doneByParent(element: LookElement): ReadonlySet<Rule> {
    const { parent } = element;
    if (!parent) return new Set();
    if (!parent.source) return this.given(element, World.open)?.rules ?? new Set();
    return this.doneIn(parent);
  }

  private readonly done = new WeakMap<LookElement, ReadonlySet<Rule>>();

  private doneIn(parent: LookElement): ReadonlySet<Rule> {
    let rules = this.done.get(parent);
    // `<DialogHeader>`: the box in it that shows its children puts the distance between them
    const fn = !rules && parent.tag === null && parent.source && parent.file && !isAnyTag(parent) ? this.componentOf(parent.file.view, parent.source) : null;
    const boxes = fn ? this.holdersIn(fn, 'children', []) : null;
    if (boxes) {
      const [first, ...others] = boxes.map((box) => this.doneIn(box));
      this.done.set(parent, (rules = new Set([...(first ?? [])].filter((rule) => others.every((one) => one.has(rule))))));
    }
    if (!rules) this.done.set(parent, (rules = new Set(leavesOf(vary((world) => this.spacing(parent, world), (a, b) => a?.gap === b?.gap && a?.points === b?.points)).flatMap((spacing) => [...(spacing?.rules ?? [])]))));
    return rules;
  }

  /** The distance a parent puts between all its children (`space-y-4`), told by asking for a child in the middle. */
  private spacing(parent: LookElement, world: World): Spacing | null {
    if (!parent.source) return null;
    const probe: LookElement = { start: -2, source: null, tag: 'div', drawn: null, parent, place: null, classes: new Map(), items: [], open: [], unknown: [], inline: [], spreads: [], file: null, probe: true };
    const rules = new Set<Rule>();
    const at = (side: string): number => {
      const won = this.cascade.winner(probe, `margin-${side}`, world);
      const rule = won?.applied.rule;
      if (!rule || !asksForParent(rule.selector)) return 0;
      const points = this.read(probe, world).points(`margin-${side}`) ?? 0;
      if (points) rules.add(rule);
      return points;
    };
    const [top, bottom, left, right] = [at('top'), at('bottom'), at('left'), at('right')];
    const layout = this.inside(parent, world);
    // margins above and below each other are one margin in a block, and two in a flex box
    const [down, across] = [layout === 'block' ? Math.max(top, bottom) : top + bottom, left + right];
    if (down > 0 && across === 0 && layout !== 'row') return { gap: 'row-gap', points: down, rules };
    if (across > 0 && down === 0 && layout === 'row') return { gap: 'column-gap', points: across, rules };
    return null;
  }

  /** Works out properties of an element in every world that changes them. What nobody changes is left out. */
  styles(element: LookElement, properties: ReadonlyMap<string, NativeProperty>, options: { settle?: Settle; part?: string; defaults?: Readonly<Record<string, string>> } = {}): Styles {
    const { settle, part = '', defaults = DEFAULTS } = options;
    const start = settle ? World.open.settledBy(settle) : World.open;
    const out: Styles = new Map();
    // `hidden md:flex`: how a box that is not there looks says nothing, so it need not be told apart
    const isMissing = (world: World): boolean => {
      const reading = this.read(element, world, part);
      return reading.word('display') === 'none' || (/^(?:before|after)$/.test(part) && !draws(reading));
    };
    const isGone = properties.has('display') || part ? vary(isMissing, (a, b) => a === b, start) : { value: false };
    const comesAndGoes = new Set(leavesOf(isGone)).size > 1;
    for (const [name, property] of properties) {
      const work = (world: World): NativeValue | undefined => plain(name, property(this.read(element, world, part)), defaults);
      const tree = comesAndGoes && name !== 'display' ? settled(where(vary((world) => (isMissing(world) ? GONE : work(world)), same, start))) : varyStyle(work, start);
      if (leavesOf(tree).some((v) => v !== undefined)) out.set(name, tree);
    }
    return out;
  }

  /** A property in the world where only what is certain holds. */
  certain(element: LookElement, name: string, properties: ReadonlyMap<string, NativeProperty>, part = '', defaults = DEFAULTS): NativeValue | undefined {
    const property = properties.get(name);
    return property ? plain(name, property(this.read(element, World.certain, part, [])), defaults) : undefined;
  }
}

/** `<div {...props} />` in a component that takes no `children` out of its props: they are shown there. */
function holdsWhatIsSpread(fn: t.Function, { children, openingElement: { attributes } }: t.JSXElement): boolean {
  if (children.length) return false;
  const [param] = fn.params;
  if (t.isObjectPattern(param) && param.properties.some((one) => t.isObjectProperty(one) && t.isIdentifier(one.key, { name: 'children' }))) return false;
  return attributes.some((one) => t.isJSXSpreadAttribute(one) && isGivenTo(fn, one.argument));
}

/** Whether what is spread is all a component is given, or what it leaves of that. */
function isGivenTo(fn: t.Function, spread: t.Expression): boolean {
  const [param] = fn.params;
  const rest = t.isObjectPattern(param) ? param.properties.find((one) => t.isRestElement(one)) : null;
  const name = t.isIdentifier(param) ? param.name : t.isRestElement(rest) && t.isIdentifier(rest.argument) ? rest.argument.name : null;
  return name !== null && t.isIdentifier(spread, { name });
}

/** CSS modules that no file imports, only another one: `composes: card from './card.module.css'`. */
function addComposed({ css }: NativeConversion): string[] {
  const notes: string[] = [];
  // the list grows while it is walked, so what a found one composes is found too
  for (const { file, rel, code } of css) {
    if (!isCssModule(rel) || !/composes\s*:/i.test(code)) continue;
    const sheet = new Sheets();
    sheet.add(code);
    for (const { name, from } of sheet.composed) {
      if (from === null || from === 'global') continue;
      const other = { file: resolve(dirname(file), from), rel: posix.normalize(posix.join(posix.dirname(rel), from)) };
      if (css.some((known) => known.rel === other.rel)) continue;
      if (existsSync(other.file)) css.push({ ...other, code: readFileSync(other.file, 'utf8') });
      else notes.push(`${rel}: .${name} composes classes from ${from}, which is not there, so their style is left out.`);
    }
  }
  return notes;
}

/** Stands for a value nobody sees, until the one beside it takes its place. */
const GONE = 'morph:gone';

function where(tree: StyleTree): StyleTree {
  if ('value' in tree) return tree;
  const [yes, no] = [where(tree.yes), where(tree.no)];
  const isGone = (side: StyleTree): boolean => 'value' in side && side.value === GONE;
  // the value beside it may be one that cannot be worked out while the element is gone
  const stays = (side: StyleTree): boolean => leavesOf(side).some((value) => failsWithout(value, tree.question));
  const nothing: StyleTree = { value: undefined };
  if (isGone(yes)) return stays(no) ? { question: tree.question, yes: nothing, no } : no;
  if (isGone(no)) return stays(yes) ? { question: tree.question, yes, no: nothing } : yes;
  return sameTree(yes, no, same) ? yes : { question: tree.question, yes, no };
}

function plain(name: string, value: NativeValue | undefined, defaults: Readonly<Record<string, string>>): NativeValue | undefined {
  return value === undefined || JSON.stringify(value) === defaults[name] ? undefined : value;
}

/** Whether a selector says what the element stands in: `.space-y-4 > *`. */
export const asksForParent = (selector: Selector): boolean => selector.compounds.length > 1 || selector.compounds.some((c) => c.pseudos.some((p) => (p.name === 'is' || p.name === 'where') && p.of?.some(asksForParent)));

/** The element right before another one, when it is always that one. */
function siblingBefore(element: LookElement): LookElement | null {
  const { file, parent } = element;
  if (!file || !parent?.source) return null;
  const slots = file.childrenOf(parent);
  const before = slots[slots.findIndex((s) => isSame(s.element, element)) - 1];
  return before?.when === true && !before.loop ? before.element : null;
}

/** Whether an element is always the first, and always the last, of those it stands with. */
function endsOf(element: LookElement): { first: boolean; last: boolean } {
  const { file, parent } = element;
  if (!file || !parent?.source) return { first: false, last: false };
  const slots = file.childrenOf(parent);
  const at = slots.findIndex((s) => isSame(s.element, element));
  const isOne = at !== -1 && !slots[at]?.loop;
  return { first: isOne && at === 0, last: isOne && at === slots.length - 1 };
}

/** Whether all an expression draws is elements that are written in it, or nothing. */
function drawsElements(node: t.Expression): boolean {
  const one = bare(node);
  if (t.isJSXElement(one) || t.isNullLiteral(one) || t.isBooleanLiteral(one) || t.isIdentifier(one, { name: 'undefined' })) return true;
  if (t.isJSXFragment(one)) return one.children.every((child) => (t.isJSXText(child) ? !child.value.trim() : t.isJSXExpressionContainer(child) ? t.isJSXEmptyExpression(child.expression) || drawsElements(child.expression) : !t.isJSXSpreadChild(child) && drawsElements(child)));
  if (t.isConditionalExpression(one)) return drawsElements(one.consequent) && drawsElements(one.alternate);
  if (t.isLogicalExpression(one)) return one.operator === '&&' && drawsElements(one.right);
  return false;
}

export function within(root: t.Node, wanted: t.Node | null): boolean {
  let found = false;
  t.traverseFast(root, (n) => {
    if (n === wanted) found = true;
  });
  return found;
}


const looks = new WeakMap<NativeConversion, Look | Promise<Look>>();

/** Reads the styles of a conversion. Every pass that needs them may ask; they are read once. */
const BLOCKS = /^(?:block|inline-block|list-item|flow-root|table-cell)$/;

export async function startLook(conversion: NativeConversion): Promise<void> {
  if (!looks.has(conversion)) looks.set(conversion, Look.of(conversion));
  looks.set(conversion, await (looks.get(conversion) as Look | Promise<Look>));
}

const settledFor = new WeakSet<NativeConversion>();

/**
 * Finds the elements for which a class that is handed over is something else than a row of a table, once the passes
 * before the look have said what the elements are, and begins anew with those classes as their own.
 */
export function settleHanded(conversion: NativeConversion): void {
  if (settledFor.has(conversion)) return;
  settledFor.add(conversion);
  const look = lookOf(conversion);
  const settled = look.classes.unfit([...conversion.files.values()].flatMap((ctx) => look.file(ctx).elements));
  if (settled.size) looks.set(conversion, look.withHanded(settled));
}

export function lookOf(conversion: NativeConversion): Look {
  const look = looks.get(conversion);
  if (!(look instanceof Look)) throw new Error('the look pass has to begin before anything asks for a style');
  return look;
}
