import * as t from '@babel/types';
import type { Ease, ElementLook, ElementPlan, LookAnimation, LookChange, LookTiming, NativeContext, Paint, PartMoves, Span, TimingChoice } from '../plan.js';
import { attributeOf, valueOfAttribute } from '../elements/file.js';
import { canPlay, playAround } from '../elements/plays.js';
import type { Look, Styles, StyleTree } from './engine.js';
import type { Declaration } from './css/sheet.js';
import { longhandsOf } from './css/shorthand.js';
import { byComma, onlyWord, printValue } from './css/value.js';
import { BOX, DEFAULTS, isApart } from './native/box.js';
import { clipIn, cutsWords, filterBox, filteredIn, frostIn, glowIn, gradientIn, insetIn, layersIn, maskIn, needsLayers, outlineIn, ringMask, sweepIn } from './native/paint.js';
import type { Reading } from './native/reading.js';
import { placedBy, sourcesOf } from './native/sources.js';
import { TEXT, TEXT_DEFAULTS } from './native/text.js';
import { running, runs, textOf } from './native/running.js';
import { codeValue, isCode, PLATFORM, same, WINDOW, type NativeValue } from './native/values.js';
import { shapeTransform } from './native/paint.js';
import { isPaused, isPausedAt, runsOf, sameRuns, sameTiming, timingOf, type Run, type Timing } from './native/times.js';
import type { LookElement } from './read/tree.js';
import { atRest, leavesOf, questionsAsked, vary, World, type Question, type Settle, type Tree } from './world.js';
import { movesByState } from '../libraries/takes.js';
import { componentAround, type Asking } from './write/asking.js';
import { answered, sidesOf, togetherBy } from './write/compose.js';
import { timesOf } from './write/run-code.js';
import { isVars, pascal, type Site, type StyleBook } from './write/sheet.js';
import { SHAPE, type Properties } from './write/takes.js';
import { whenever } from './write/when.js';

/** What moves or is painted on the web and that no other pass can take, for the messages. */
export interface Unmoved {
  changes: { property: string; written: string }[];
  animations: { name: string; written: string }[];
  paints: { property: string; written: string; css: string }[];
}

/** A value as it is while an animation runs: what only holds while it does not is not asked. */
function whileOnly<T>(value: Tree<T>, running: Tree<readonly Run[]>, runs: readonly Run[]): Tree<T> {
  const answers = new Map<string, boolean>();
  const find = (at: Tree<readonly Run[]>, asked: readonly (readonly [string, boolean])[]): (typeof asked)[] => ('value' in at ? (sameRuns(at.value, runs) ? [asked] : []) : [...find(at.yes, [...asked, [at.question.key, true]]), ...find(at.no, [...asked, [at.question.key, false]])]);
  const [first, ...more] = find(running, []).map((way) => new Map(way));
  for (const [key, answer] of first ?? []) if (more.every((way) => way.get(key) === answer)) answers.set(key, answer);
  const settled = (at: Tree<T>): Tree<T> => {
    if ('value' in at) return at;
    const answer = answers.get(at.question.key);
    if (answer !== undefined) return settled(answer ? at.yes : at.no);
    return { ...at, yes: settled(at.yes), no: settled(at.no) };
  };
  return answers.size ? settled(value) : value;
}

type Step = LookAnimation['steps'][number];

/** The steps of an animation without what is the same in all of them, and what the element is anyway: `blur(0)`. */
function withoutStill(steps: readonly Step[], rest: Step): Step[] {
  const isStill = (property: string): boolean => {
    const at = rest.style.get(property);
    return at !== undefined && steps.every(({ style }) => style.has(property) && t.isNodesEquivalent(style.get(property) as t.Expression, at));
  };
  const still = new Set([...rest.style.keys()].filter(isStill));
  return steps.map((step) => ({ ...step, style: new Map([...step.style].filter(([property]) => !still.has(property))) }));
}

/** Whether an element is drawn by a helper that lays out the words it is given, and draws them with what it is told to (`wordsAs`). */
export const handsWords = ({ host }: ElementPlan): boolean => !!host?.from.startsWith('helper:') && !host.part && /^(?:Box|Button|Label|Anchor|Select)$/.test(host.name);

/** How a change moves, in each state it may be in. */
export type Moving = LookTiming & Pick<LookChange, 'choices' | 'still' | 'written'>;

/** What has nothing between one value and the next, so that a browser changes it at once as well. */
const AT_ONCE = /^(?:display|position|overflow|flexDirection|flexWrap|justifyContent|align.*|text(?:Align|Decoration.*|Transform)|font(?:Family|Style|Variant)|borderStyle|pointerEvents|background(?:Image|Repeat)|resizeMode|objectFit|userSelect|cursor|mixBlendMode|isolation|backfaceVisibility|numberOfLines)$/;

/** A part of a library that comes or goes just now: some have their transition only then (`enter="transition duration-300"`). */
const isOnItsWay = (q: Question): boolean => q.kind === 'state' && /^(?:enter|leave|transition)$/.test(q.state);

/** What a class that nobody has read yet may move of a box. */
const OPENED = ['backgroundColor', 'borderColor', 'opacity', 'transform', 'width', 'height'] as const;

/** What no style of React Native paints, whoever draws it instead. */
const PAINTS = ['backdrop-filter', 'background-image', 'background-clip', 'mask-image', 'clip-path', 'filter', '-webkit-box-reflect', '-webkit-text-stroke-width', 'box-decoration-break'] as const;

/**
 * What a style alone does not do: values that move to a new one (`transition`), `@keyframes`, and paint that only a
 * drawing library has. It goes into the plan with everything another pass needs to do it; what nobody takes shows
 * without moving, and is said.
 */
export class Moves {
  constructor(
    private readonly look: Look,
    private readonly asking: Asking,
    private readonly book: StyleBook,
    private readonly settle: (element: LookElement) => Settle,
  ) {}

  /** Where what moves asks: a part of a library that moves by itself is told its state in its style, at the moment it changes. */
  private siteOf(element: LookElement): Site {
    const { source, file, start } = element;
    const plan = file?.ctx.elements.get(start);
    if (!source || !plan || !movesByState(source.node, plan.host)) return this.asking.site(element, 'inside');
    return this.asking.site(element, 'style', (this.planOf(plan).states ??= new Map<string, string>()));
  }

  private planOf(plan: ElementPlan): ElementLook {
    return (plan.look ??= { changes: [], animations: [], paints: [] });
  }

  /** What moves of an element, or of its `::before` or `::after`. */
  private movesOf(plan: ElementPlan, part: string): Pick<ElementLook, 'changes' | 'animations'> {
    const look = this.planOf(plan);
    if (!part) return look;
    const parts = (look.parts ??= new Map<string, PartMoves>());
    const own = parts.get(part) ?? { changes: [], animations: [], attrs: new Map() };
    parts.set(part, own);
    return own;
  }

  /** The properties among some styles of an element that move when they change. */
  changes(element: LookElement, plan: ElementPlan, styles: Styles, name: string, of: LookChange['of'], part = ''): void {
    const whole = togetherBy(styles);
    for (const [property, tree] of whole) {
      const moving = this.moving(element, property, tree, part);
      // the words of an element may have their style twice: in the element, and in the Text around those that stand in the source
      if (!moving || (part ? plan.look?.parts?.get(part) : plan.look)?.changes.some((change) => change.property === property && change.of === of)) continue;
      const { timing, by, asked } = moving;
      const full = filled(tree, property);
      const press = asked.find((q) => q.kind === 'state' && q.state === 'pressed' && q.of === element && this.asking.holds(element, 'pressed'));
      const code = (one: StyleTree) => (): t.Expression => this.book.choice(one, `${name}${pascal(property)}`, this.siteOf(element));
      this.movesOf(plan, part).changes.push({
        ...timing,
        property, of, by,
        value: code(press ? answered(full, press, false) : full),
        pressed: press ? code(answered(full, press, true)) : null,
        rest: property === 'transform' ? restOf(tree) : null,
        isStill: timing.still ? () => this.siteOf(element).ask({ kind: 'still', key: 'still' }) ?? t.booleanLiteral(false) : null,
        takenBy: null,
        stays: false,
      });
    }
  }

  /**
   * What moves of an element whose classes are only known when the app runs, and change there: whatever its transition
   * is for, since any of it may be what they say. `of`: whose style is written now, that of the box or of a Text with its words.
   */
  opened(element: LookElement, plan: ElementPlan, of: LookChange['of']): void {
    if (element.tag === null || !element.open.some(({ code }) => this.isTurned(element, code))) return;
    const { changes } = this.planOf(plan);
    const open = (timing: Moving, property: string, whose: LookChange['of']): void =>
      void changes.push({ ...timing, property, of: whose, by: 'state', value: () => t.identifier('undefined'), pressed: null, rest: null, isStill: null, takenBy: null, stays: false });
    if (of === 'box') for (const property of OPENED) {
      const timing = changes.some((change) => change.property === property) ? null : this.timing(element, property);
      if (timing) open(timing, property, 'box');
    }
    const words = !plan.isText && this.look.classes.textOn(element).has('color') ? this.timing(element, 'color') : null;
    if (!words) return;
    const own = changes.find((change) => change.property === 'color' && change.of === 'words');
    if (own) own.by = 'state';
    else if (of === 'words' || handsWords(plan)) open(words, 'color', 'words');
    else this.unmovedOf(element).changes.push({ property: 'color', written: words.written });
  }

  /** Whether code gives something else while its element is on the screen: it reads what the component keeps, or some use of the component hands it that. */
  private isTurned(element: LookElement, code: t.Expression): boolean {
    if (!isGiven(element, code)) return readsOwn(element, code);
    const fn = element.source && componentAround(element.source.path)?.node;
    return !!fn && this.look.usesOf(fn).some((use) => {
      const handed = use.source && (attributeOf(use.source.node, 'className') ?? attributeOf(use.source.node, 'class'));
      const value = handed && valueOfAttribute(handed);
      return !!value && !t.isStringLiteral(value) && !isGiven(use, value) && readsOwn(use, value);
    });
  }

  /** The attributes of a shape that move: `strokeDashoffset={…}` is a style of the lowest rank in CSS, and has its transition. */
  attributes(element: LookElement, plan: ElementPlan, among: Iterable<string>): void {
    const { source } = element;
    if (!source) return;
    for (const property of among) {
      const written = attributeOf(source.node, property);
      const value = written && valueOfAttribute(written);
      if (!value || !holdsCode({ code: value, key: property }) || plan.look?.changes.some((change) => change.property === property)) continue;
      const timing = this.timing(element, property);
      if (!timing) continue;
      this.planOf(plan).changes.push({
        ...timing,
        property,
        of: 'box',
        by: 'state',
        value: () => t.cloneNode(value),
        pressed: null,
        rest: null,
        isStill: timing.still ? () => this.siteOf(element).ask({ kind: 'still', key: 'still' }) ?? t.booleanLiteral(false) : null,
        takenBy: null,
        stays: false,
      });
    }
  }

  private readonly unmoved = new Map<LookElement, Unmoved>();

  unmovedOf(element: LookElement): Unmoved {
    let all = this.unmoved.get(element);
    if (!all) this.unmoved.set(element, (all = { changes: [], animations: [], paints: [] }));
    return all;
  }

  /**
   * A value that moves on the web where no pass can move it: a prop an SVG draws with (its colour, its lines), a text style
   * that is handed over, the style of a library's part, which is told its state only there.
   */
  still(element: LookElement, property: string, tree: StyleTree, part = ''): void {
    const moving = this.moving(element, property === 'size' ? 'width' : property, tree, part);
    if (moving && moving.by !== 'choice') this.unmovedOf(element).changes.push({ property, written: moving.timing.written });
  }

  /** How the transform of a shape gets to its next one, for the component that draws it (see write/shapes.ts); null when it is there at once. */
  turning(element: LookElement, tree: StyleTree): Moving | null {
    const moving = this.moving(element, 'transform', tree);
    return moving && moving.by !== 'choice' ? moving.timing : null;
  }

  /** The `@keyframes` on a `::before` or an `::after` that stands in a line of words, where nothing moves by itself. */
  stillWords(element: LookElement, part: string): void {
    this.unmovedOf(element).animations.push(...stillIn(this.look, element, this.settle(element), part).animations);
  }

  /** The paint of a library's part, which nobody draws. */
  stillPart(element: LookElement): void {
    this.unmovedOf(element).paints.push(...stillIn(this.look, element, this.settle(element)).paints);
  }

  /** How a property gets from one value to the next, and what makes it change; null when nothing does, or it is there at once on the web too. */
  private moving(element: LookElement, property: string, tree: StyleTree, part = ''): { timing: Moving; by: LookChange['by']; asked: Question[] } | null {
    if (AT_ONCE.test(property)) return null;
    const asked = [...questionsAsked(tree).values()].filter((q) => q.kind === 'test' || q.kind === 'equals' || q.kind === 'state');
    // `width: ${done}%` asks nothing and changes all the same
    const codes = leavesOf(tree).flatMap(codesIn).filter((code) => readsOwn(element, code));
    if (!asked.length && !codes.length) return null;
    const timing = this.timing(element, property, part);
    return timing && { timing, by: this.changedBy(element, asked, codes), asked };
  }

  private changedBy(element: LookElement, asked: readonly Question[], codes: readonly t.Expression[]): LookChange['by'] {
    const kinds = asked.map((q): LookChange['by'] => {
      if (q.kind !== 'test' && q.kind !== 'equals') return 'state';
      const code = q.kind === 'test' ? q.code : q.subject.code;
      if (!isGiven(element, code)) return 'state';
      if (q.kind === 'test' && q.said?.name === 'class' && this.look.classes.isHandedOnce(element, code)) return 'choice';
      return q.kind === 'equals' && ((q.subject.all?.length ?? 0) > 2 || q.subject.table) ? 'choice' : 'prop';
    });
    kinds.push(...codes.map((code) => (isGiven(element, code) ? 'prop' : 'state')));
    return kinds.includes('state') ? 'state' : kinds.includes('prop') ? 'prop' : 'choice';
  }

  /**
   * How a property moves, from the element that says it: text takes its colour over from a box around it, and moves with
   * that. Null when it changes at once.
   */
  private timing(element: LookElement, property: string, part = ''): Moving | null {
    const css = sidesOf(property).flatMap(sourcesOf);
    // a margin that is the part in points of a place moves with that
    const placed = sidesOf(property).filter((side) => placedBy(side).length);
    const cssOf = (r: Reading): readonly string[] => [...css, ...placed.filter((side) => isApart(r, side)).flatMap(placedBy)];
    let from: LookElement = element;
    if (TEXT.has(property) && !part) while (from.parent?.source && !css.some((one) => this.look.cascade.mentions(from, one))) from = from.parent;
    if (!['transition-property', 'transition-duration'].some((one) => this.look.cascade.mentions(from, one, part))) return null;
    // which one holds may depend on the source: the one of the state it goes to, as CSS has it
    const read = (still: boolean): Tree<Timing | null> =>
      vary((w) => timingOf(this.look.read(from, w, part), cssOf(this.look.read(from, w, part))), sameTiming, World.open.settledBy((q) => (q.kind === 'test' || q.kind === 'equals' || isOnItsWay(q) ? undefined : q.kind === 'still' ? still : atRest(q))));
    const tree = read(false);
    const found = leavesOf(tree).find((timing) => timing !== null);
    if (!found) return null;
    const choice = (at: Tree<Timing | null>): TimingChoice => {
      if ('value' in at) return { timing: at.value && this.written(at.value, element) };
      const { question } = at;
      return { key: question.key, test: () => this.siteOf(element).ask(question) ?? t.booleanLiteral(false), yes: choice(at.yes), no: choice(at.no) };
    };
    return { ...this.written(found, element), choices: 'value' in tree ? null : choice(tree), still: leavesOf(read(true)).every((timing) => timing === null) };
  }

  /** Times as the code of the element says them: with the names of what is imported there, and of the variables around it. */
  private written<T extends { seconds: Span; delay: Span; ease: Ease }>(times: T, element: LookElement): T {
    const code = (one: t.Expression): t.Expression => this.book.value(codeValue(one), this.siteOf(element));
    const span = (one: Span): Span => (typeof one === 'number' ? one : { ...one, code: code(one.code) });
    return { ...times, seconds: span(times.seconds), delay: span(times.delay), ease: typeof times.ease === 'string' ? times.ease : { code: code(times.ease.code) } };
  }

  /** The `@keyframes` that run on an element, or on a part of it, each with its steps in terms of React Native. */
  animations(element: LookElement, plan: ElementPlan, name: string, part = ''): void {
    const { cascade } = this.look;
    if (!cascade.mentions(element, 'animation-name', part)) return;
    const { source } = element;
    const settle = this.settle(element);
    const tree = vary((world) => runsOf(this.look.read(element, world, part), this.look.framesAtRun !== null), sameRuns, World.open.settledBy(settle));
    const lists = leavesOf(tree);
    const isDrawn = !part && plan.host?.from === 'react-native-svg' && plan.host.name !== 'Svg';
    const written = writtenOf(this.look, element, ['animation-name'], part);
    const all: LookAnimation[] = [];
    for (const runs of lists.filter((list, i) => lists.findIndex((other) => sameRuns(other, list)) === i)) {
      for (const run of runs) {
        const frames = cascade.sheets.keyframes.get(run.name);
        if (!frames?.length) {
          const named = part ? null : this.named(element, plan, run, settle);
          if (named) all.push({ ...this.written(run, element), named, steps: [], while: this.while(element, tree, (list) => sameRuns(list, runs)), paused: this.paused(element, run.name, settle), written, takenBy: null });
          continue;
        }
        const kinds: Properties = isDrawn ? new Map([...SHAPE, ['transform', shapeTransform]]) : new Map([...BOX, ...(plan.isText && !part ? TEXT : [])]);
        const declared = new Set(frames.flatMap((f) => f.declarations.flatMap((d) => longhandsOf(d.name))));
        const properties = new Map([...kinds].filter(([one]) => sourcesOf(one).some((css) => declared.has(css))));
        const wiped = !isDrawn && !part && declared.has('clip-path') ? new Map<number, readonly (string | number)[] | null>() : null;
        const step = (at: number, declarations: readonly Declaration[] | null): LookAnimation['steps'][number] => {
          // a step wins over every rule of the element, as `style` does over those that are not important
          const items = (declarations ?? []).map((d) => ({ kind: 'set' as const, name: d.name, value: d.value, when: true as const, node: source?.node ?? t.nullLiteral() }));
          const moved: LookElement = !declarations ? element : part ? { ...element, onPart: { part, items } } : { ...element, inline: [...element.inline, ...items] };
          const own = declarations && new Set(declarations.flatMap((d) => longhandsOf(d.name)));
          if (wiped && !wiped.has(at) && (!own || own.has('clip-path'))) wiped.set(at, insetIn(this.look.read(moved, World.certain)));
          const style: Styles = new Map([...properties].filter(([one]) => !own || sourcesOf(one).some((css) => own.has(css))).map(([one, property]) => [one, filled(whileOnly(vary((world) => property(this.look.read(moved, world, part)), same, World.open.settledBy(settle)), tree, runs), one)]));
          const ease = declarations?.findLast((d) => d.name === 'animation-timing-function');
          return {
            at,
            style: new Map([...togetherBy(style)].filter(([, one]) => leavesOf(one).some((v) => v !== undefined)).map(([one, value]) => [one, this.book.choice(value, `${name}${pascal(one)}`, this.siteOf(element))])),
            ease: ease ? printValue(ease.value) : null,
          };
        };
        const said = frames.map((f) => step(f.at, f.declarations));
        // where a step is missing at an end, the element is as it is by itself
        const rest = step(0, null);
        const steps = withoutStill([...(frames[0]?.at === 0 ? [] : [rest]), ...said, ...(frames[frames.length - 1]?.at === 1 ? [] : [step(1, null)])], rest);
        const made: LookAnimation = { ...this.written(run, element), steps, while: this.while(element, tree, (list) => sameRuns(list, runs)), paused: this.paused(element, run.name, settle, part), written, takenBy: null };
        const wipe = wiped && wipeOf(made, wiped);
        if (wipe) this.planOf(plan).paints.push({ property: 'animation-name', css: run.name, paint: { kind: 'wipe', run: wipe }, part: '', while: null, written: made.written, takenBy: null });
        // what else its steps change is played on the element itself
        if (!wipe || steps.some(({ style }) => style.size)) all.push(made);
      }
    }
    if (!isDrawn || !all.some((run) => run.steps.some(({ style }) => style.has('transform')))) this.movesOf(plan, part).animations.push(...all);
    else if (all.every(isPlayable)) this.turns.set(element, all);
    else this.standStill(element, all);
  }

  /**
   * `@keyframes` that a `<style>` has only when the app runs, by the name that is asked for and with what the variables in
   * them are on this element. A part around the element plays them; null, and said, where none can.
   */
  private named(element: LookElement, plan: ElementPlan, run: Run, settle: Settle): LookAnimation['named'] | null {
    const asks = this.look.framesAtRun;
    const { source, file } = element;
    if (!asks || !source || !file) return null;
    if (!canPlay(file.view, source)) {
      this.look.read(element, World.certain).lose('animation-name', 'its @keyframes are made when the app runs, and are only played on a box or on words of its own here');
      return null;
    }
    playAround(plan, true);
    const site = this.siteOf(element);
    const variables = [...asks].flatMap((name): (readonly [string, t.Expression])[] => {
      const tree = vary((world): NativeValue | undefined => {
        const value = this.look.cascade.variable(element, name, world);
        const [first] = value ?? [];
        if (!value || !first) return undefined;
        const r = this.look.read({ ...element, inline: [...element.inline, { kind: 'set', name: 'width', value: [...value], when: true, node: source.node }] }, world);
        const isLength = first.type === 'call' || (first.type === 'number' && first.unit !== '' && !/^(?:deg|g?rad|turn|m?s|%)$/.test(first.unit));
        const text = isLength ? null : textOf(r, value);
        return (isLength ? r.length('width') : undefined) ?? (text ? codeValue(text) : undefined);
      }, same, World.open.settledBy(settle));
      return leavesOf(tree).some((one) => one !== undefined) ? [[name, this.book.choice(tree, `at${pascal(name)}`, site)]] : [];
    });
    return { name: run.asked ? this.book.value(codeValue(run.asked), site) : t.stringLiteral(run.name), variables };
  }

  /** When one of the animations of an element stands still where it is; null for never. */
  private paused(element: LookElement, name: string, settle: Settle, part = ''): (() => t.Expression) | null {
    if (!this.look.cascade.mentions(element, 'animation-play-state', part)) return null;
    const tree = vary((world) => isPaused(this.look.read(element, world, part), name), (a, b) => a === b, World.open.settledBy(settle));
    if (!leavesOf(tree).some(Boolean)) return null;
    return () => whenever(this.book, this.siteOf(element), tree, (does) => does) ?? t.booleanLiteral(true);
  }

  /** The animations of shapes that turn them, which are played by a component of the look (see write/shapes.ts). */
  private readonly turns = new Map<LookElement, readonly LookAnimation[]>();

  turnsOf(element: LookElement): readonly LookAnimation[] {
    return this.turns.get(element) ?? [];
  }

  /** Animations nobody runs. */
  standStill(element: LookElement, runs: readonly LookAnimation[]): void {
    this.unmovedOf(element).animations.push(...runs.map(({ name, written }) => ({ name, written })));
  }

  /** What only a drawing library paints on an element, or on a part of it. */
  paints(element: LookElement, plan: ElementPlan, part = ''): void {
    for (const property of PAINTS) {
      const isInWords = !part && standsInWords(element, plan);
      const stepped = property === 'filter' && !isInWords && plan.host?.from !== 'react-native-svg';
      if (!this.look.cascade.mentions(element, property, part) && !(stepped && this.look.cascade.mentions(element, 'animation-name', part))) continue;
      const tree = vary((world): Drawn | null => {
        const r = this.look.read(element, world, part);
        // it goes around the letters of one Text; what stands in that has letters of its own
        if (property === '-webkit-text-stroke-width' && (part || isInWords || holdsElements(element))) return painted(r, property) === null ? null : { css: painted(r, property) ?? '', paint: null, run: null };
        // the phone gives each line of words in a sentence its own background
        if (property === 'box-decoration-break' && isInWords) return null;
        const css = property === 'filter' && isInWords ? filterOf(r) : painted(r, property);
        const played = stepped ? this.filterPlayed(r, part) : null;
        // a glow holds nothing that could be drawn anew at each step
        if (played && (css === null || filteredIn(r))) return { css: played, paint: part ? null : filterBox(r), run: null };
        if (css === null) return null;
        const run = property === 'background-image' && !part ? this.repainted(element, world, r) : null;
        return { css, paint: (run && layersIn(r)) ?? paintIn(r, property), run };
      }, isSame, World.open.settledBy(this.settle(element)));
      const said: Drawn[] = [];
      for (const one of leavesOf(tree)) {
        if (one === null || said.some((other) => isSame(other, one))) continue;
        said.push(one);
        const paint = this.painted(one.paint, element);
        if (one.run && paint?.kind === 'layers' && element.file) {
          paint.run = this.runCode(element.file.ctx, one.run, element);
          // that is all there is of it, unless its steps have a style as well
          const { animations } = this.planOf(plan);
          const left = animations.filter(({ name, steps }) => name !== one.run?.name || steps.some(({ style }) => style.size));
          animations.splice(0, animations.length, ...left);
        }
        this.planOf(plan).paints.push({ property, css: one.css, paint, part, while: this.while(element, tree, (value) => isSame(value, one)), written: writtenOf(this.look, element, stepped && !this.look.cascade.mentions(element, property, part) ? ['animation-name'] : [property], part), takenBy: null });
      }
    }
  }

  /** What the `@keyframes` on an element say of its `filter`, where a view around it could play that; null when they say nothing of it. */
  private filterPlayed(r: Reading, part: string): string | null {
    if (!this.look.cascade.mentions(r.at.element, 'animation-name', part)) return null;
    const values = runsOf(r, this.look.framesAtRun !== null).flatMap(({ name }) => (this.look.cascade.sheets.keyframes.get(name) ?? []).flatMap(({ declarations }) => declarations.filter((d) => d.name === 'filter').map((d) => printValue(d.value))));
    return values.some((value) => value !== 'none') && (part || filterBox(r)) ? values.join(' ') : null;
  }

  /**
   * `@keyframes` that turn the angle or move the stops of a background: `to { --angle: 360deg }`. Only a variable that
   * `@property` gives a type has anything between two values. Null when none do, or more than one at a time.
   */
  private repainted(element: LookElement, world: World, r: Reading): Repaint | null {
    const { cascade } = this.look;
    if (!cascade.mentions(element, 'animation-name')) return null;
    const node = element.source?.node ?? t.nullLiteral();
    const imageIn = (declarations: readonly Declaration[]): t.Expression | null => {
      const items = declarations.map((d) => ({ kind: 'set' as const, name: d.name, value: d.value, when: true as const, node }));
      return layersIn(this.look.read({ ...element, inline: [...element.inline, ...items] }, world))?.image ?? null;
    };
    const all = runsOf(r, this.look.framesAtRun !== null).flatMap((run, i): Repaint[] => {
      const frames = (cascade.sheets.keyframes.get(run.name) ?? []).flatMap((frame) => {
        const variables = frame.declarations.filter((d) => d.name.startsWith('--'));
        return variables.length ? [{ at: frame.at, variables, ease: frame.declarations.findLast((d) => d.name === 'animation-timing-function') }] : [];
      });
      const names = new Set(frames.flatMap(({ variables }) => variables.map((d) => d.name)));
      if (!names.size || [...names].some((name) => !cascade.sheets.properties.has(name)) || frames.some(({ variables }) => new Set(variables.map((d) => d.name)).size !== names.size)) return [];
      if (frames[0]?.at !== 0) frames.unshift({ at: 0, variables: [], ease: undefined });
      if (frames[frames.length - 1]?.at !== 1) frames.push({ at: 1, variables: [], ease: undefined });
      const steps = frames.flatMap(({ at, variables, ease }) => {
        const image = imageIn(variables);
        return image ? [{ at, image, ease: ease ? printValue(ease.value) : null }] : [];
      });
      if (steps.length !== frames.length) return [];
      const bent = this.bent(frames, run, imageIn);
      if (bent) return [{ ...run, steps, bent, paused: isPausedAt(r, i) }];
      return steps.some(({ image }) => !isSame(image, steps[0]?.image)) ? [{ ...run, steps, paused: isPausedAt(r, i) }] : [];
    });
    const running = all.filter((one) => !one.paused);
    return running.length > 1 ? null : (running[0] ?? all[all.length - 1] ?? null);
  }

  /**
   * A gradient that hangs on the sine of an angle, or on another function that goes no straight way from one step to the
   * next: what it is at many places on that way. Null where the steps say it all.
   */
  private bent(frames: readonly { at: number; variables: readonly Declaration[]; ease: unknown }[], run: Run, imageIn: (declarations: readonly Declaration[]) => t.Expression | null): Bent | null {
    const [first, last, ...more] = frames;
    if (!first || !last || more.length || first.ease || run.ease !== 'linear') return null;
    const ways = [...first.variables, ...last.variables].filter((one, i, all) => all.findIndex((other) => other.name === one.name) === i).map((one) => {
      const ends = [first, last].map(({ variables }) => variables.find(({ name }) => name === one.name)?.value ?? this.look.cascade.sheets.properties.get(one.name)?.initial ?? []);
      const [a, b] = ends.map((value) => (value.length === 1 && value[0]?.type === 'number' ? value[0] : null));
      return a && b && (a.unit === b.unit || !a.value) ? { ...one, from: a.value, to: b.value, unit: b.unit } : null;
    });
    const imageAt = (along: number): Pieces | null => {
      const image = imageIn(ways.flatMap((one) => (one ? [{ ...one, value: [{ type: 'number' as const, value: one.from + (one.to - one.from) * along, unit: one.unit }] }] : [])));
      return image && piecesOf(image);
    };
    if (ways.some((one) => !one)) return null;
    const [start, middle, end] = [imageAt(0), imageAt(0.37), imageAt(1)];
    const isStraight = start && middle && end && isAlike(start, middle) && isAlike(start, end) && middle.numbers.every((n, i) => Math.abs(n - ((start.numbers[i] ?? 0) * 0.63 + (end.numbers[i] ?? 0) * 0.37)) < 0.02);
    if (!start || isStraight) return null;
    const all = Array.from({ length: PLACES + 1 }, (_, i) => imageAt(i / PLACES)).filter((one): one is Pieces => !!one && isAlike(start, one));
    if (all.length <= PLACES) return null;
    const moving = start.numbers.map((n, i) => all.some(({ numbers }) => numbers[i] !== n));
    let at = 0;
    const image = start.text((n) => (moving[at++] ? '§' : n));
    return { image, numbers: all.map(({ numbers }) => numbers.filter((_, i) => moving[i])) };
  }

  /** `{ name: 'turn', steps: [{ at: 0, image: 'conic-gradient(…)' }, …], duration: 3000, ease: 'linear', times: 'infinite' }` */
  private runCode(ctx: NativeContext, run: Repaint, element: LookElement): t.Expression {
    const site = this.siteOf(element);
    const entry = (name: string, value: t.Expression): t.ObjectProperty => t.objectProperty(t.identifier(name), value);
    const steps = run.steps.map(({ at, image, ease }) =>
      t.objectExpression([entry('at', t.numericLiteral(at)), entry('image', t.isStringLiteral(image) ? image : this.book.value(codeValue(image), site)), ...(ease ? [entry('ease', t.stringLiteral(ease))] : [])]),
    );
    const said = run.bent
      ? t.callExpression(t.identifier(ctx.helper('skin-run', 'bent')), [t.isStringLiteral(run.bent.image) ? run.bent.image : this.book.value(codeValue(run.bent.image), site), t.valueToNode(run.bent.numbers) as t.Expression])
      : t.arrayExpression(steps);
    return t.objectExpression([entry('name', t.stringLiteral(run.name)), entry('steps', said), ...timesOf(ctx, this.written(run, element)), ...(run.paused ? [entry('paused', t.booleanLiteral(true))] : [])]);
  }

  /** A paint as the code of the element says it: with the names of what is imported there, and of the variables around it. */
  private painted(paint: Paint | null, element: LookElement): Paint | null {
    if (paint?.kind === 'layers' || paint?.kind === 'mask') {
      const { kind, ...said } = paint;
      const site = this.siteOf(element);
      return { kind, ...(Object.fromEntries(Object.entries(said).map(([name, code]) => [name, code === true || t.isStringLiteral(code) ? code : this.book.value(codeValue(code), site)])) as typeof said) };
    }
    if (paint?.kind === 'cut' && paint.gradient === null) {
      const layers = this.painted(paint.layers, element);
      return layers?.kind === 'layers' ? { ...paint, layers } : null;
    }
    if (paint?.kind === 'outline') {
      const site = this.siteOf(element);
      const here = <T extends number | string>(value: T | t.Expression): T | t.Expression => (typeof value === 'object' ? this.book.value(codeValue(value), site) : value);
      return { ...paint, width: here(paint.width), color: here(paint.color) };
    }
    if (paint?.kind === 'clip' && typeof paint.shape !== 'string') return { ...paint, shape: this.book.value(codeValue(paint.shape), this.siteOf(element)) };
    if ((paint?.kind !== 'cut' && paint?.kind !== 'fade') || typeof paint.gradient === 'string') return paint;
    return { ...paint, gradient: this.book.value(codeValue(paint.gradient), this.siteOf(element)) };
  }

  /** The condition under which a tree gives a certain value; null when it always does. */
  private while<T>(element: LookElement, tree: Tree<T>, isWanted: (value: T) => boolean): (() => t.Expression) | null {
    if (leavesOf(tree).every(isWanted)) return null;
    return () => whenever(this.book, this.siteOf(element), tree, isWanted) ?? t.booleanLiteral(true);
  }
}

/** What an element is painted with, as it is read, and the `@keyframes` that change it. */
interface Drawn {
  css: string;
  paint: Paint | null;
  run: Repaint | null;
}

type Repaint = Run & { steps: { at: number; image: t.Expression; ease: string | null }[]; bent?: Bent; paused: boolean };

/** A gradient with a mark for each number that moves, and those numbers at places as far from each other as the next. */
interface Bent {
  image: t.Expression;
  numbers: number[][];
}

/** On how many places of its way a gradient is looked at: three waves in one turn still look round. */
const PLACES = 48;

/** A gradient as code, by the numbers that are known in it. */
interface Pieces {
  numbers: number[];
  code: readonly t.Expression[];
  frame: string;
  text: (number: (written: string) => string) => t.Expression;
}

const NUMBERS = /(?<![\w#.-])-?(?:\d+(?:\.\d+)?|\.\d+)(?=[a-z%]|[\s,)]|$)/gi;

function piecesOf(image: t.Expression): Pieces | null {
  const texts = t.isStringLiteral(image) ? [image.value] : t.isTemplateLiteral(image) ? image.quasis.map((q) => q.value.cooked ?? '') : null;
  if (!texts) return null;
  const code = t.isTemplateLiteral(image) ? (image.expressions as t.Expression[]) : [];
  return {
    numbers: texts.flatMap((text) => (text.match(NUMBERS) ?? []).map(Number)),
    code,
    frame: texts.map((text) => text.replace(NUMBERS, '§')).join('\0'),
    text: (number) => {
      const made = texts.map((text) => text.replace(NUMBERS, number));
      return t.isStringLiteral(image) ? t.stringLiteral(made[0] ?? '') : t.templateLiteral(made.map((text, i) => t.templateElement({ raw: text.replace(/[\\`]|\$\{/g, '\\$&'), cooked: text }, i === made.length - 1)), [...code]);
    },
  };
}

const isAlike = (a: Pieces, b: Pieces): boolean => a.frame === b.frame && a.code.length === b.code.length && a.code.every((one, i) => t.isNodesEquivalent(one, b.code[i] as t.Expression));

const ENDS = ['top', 'right', 'bottom', 'left'] as const;

/** An animation of the sides an element is cut at, as one of the box it is seen through; null when a step of it is another shape. */
function wipeOf(run: LookAnimation, cuts: ReadonlyMap<number, readonly (string | number)[] | null>): LookAnimation | null {
  if (cuts.size < 2 || [...cuts.values()].some((sides) => !sides)) return null;
  const steps = run.steps.filter(({ at }) => cuts.has(at)).map((step) => ({ ...step, style: new Map(ENDS.map((end, i) => [end, t.valueToNode(cuts.get(step.at)?.[i] ?? 0) as t.Expression])) }));
  return { ...run, steps };
}

/** Whether every value of an animation that turns a shape is a transform or a number, which is what its component mixes. */
const isPlayable = ({ steps }: LookAnimation): boolean => steps.every(({ style }) => [...style].every(([name, value]) => name === 'transform' || !(t.isStringLiteral(value) || t.isTemplateLiteral(value) || t.isArrayExpression(value))));

/** The `@keyframes` that would run on an element, and the paint only a drawing library has. */
export function stillIn(look: Look, element: LookElement, settle: Settle, part = ''): Omit<Unmoved, 'changes'> {
  const { cascade } = look;
  const values = <T extends string | null>(read: (r: Reading) => T): Set<T> => new Set(leavesOf(vary((world) => read(look.read(element, world, part)), (a, b) => a === b, World.open.settledBy(settle))));
  const names = cascade.mentions(element, 'animation-name', part) ? [...values((r) => JSON.stringify(runsOf(r).flatMap((run) => (isPaused(r, run.name) ? [] : [run.name]))))].flatMap((text) => JSON.parse(text) as string[]) : [];
  return {
    animations: [...new Set(names)].filter((name) => cascade.sheets.keyframes.get(name)?.length).map((name) => ({ name, written: writtenOf(look, element, ['animation-name'], part) })),
    paints: PAINTS.flatMap((property) => {
      const [css] = cascade.mentions(element, property, part) ? [...values((r) => painted(r, property))].filter((one) => one !== null) : [];
      return css === undefined ? [] : [{ property, written: writtenOf(look, element, [property], part), css }];
    }),
  };
}

/** Where nothing is said, what React Native does by itself is what a value moves from or to. */
function filled(tree: StyleTree, property: string): StyleTree {
  if ('question' in tree) return { question: tree.question, yes: filled(tree.yes, property), no: filled(tree.no, property) };
  const [side = property] = sidesOf(property);
  const plain = DEFAULTS[side] ?? TEXT_DEFAULTS[side];
  return tree.value === undefined && plain !== undefined ? { value: JSON.parse(plain) as string } : tree;
}

/** The steps of the longest transform in a tree, each doing nothing, when some leaf has no transform at all. */
function restOf(tree: StyleTree): t.Expression | null {
  const lists = leavesOf(tree).map((value) => (Array.isArray(value) ? (value as readonly unknown[]) : []));
  const longest = lists.reduce((a, b) => (b.length > a.length ? b : a), []);
  if (!longest.length || lists.every((list) => list.length)) return null;
  const steps = longest.flatMap((step) => (typeof step === 'object' && step !== null ? Object.keys(step) : []));
  return t.arrayExpression(steps.map((name) => t.objectExpression([t.objectProperty(t.identifier(name), name.startsWith('scale') ? t.numericLiteral(1) : /^(?:rotate|skew)/.test(name) ? t.stringLiteral('0deg') : t.numericLiteral(0))])));
}

const FIXED: ReadonlySet<string> = new Set([PLATFORM, WINDOW.vw, WINDOW.vh, 'undefined', 'Math']);

/** The code a value holds that is worked out when it runs, also inside a list or a shadow. */
function codesIn(value: unknown): t.Expression[] {
  if (isCode(value)) return value.fixed ? [] : [value.code];
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(codesIn) : [];
}

/** Whether a value is worked out from something the component has, which can be something else the next time. */
function holdsCode(value: unknown): boolean {
  if (isCode(value)) {
    let has = false;
    t.traverseFast(value.code, (node) => void (has ||= t.isIdentifier(node) && !FIXED.has(node.name)));
    return has;
  }
  return typeof value === 'object' && value !== null && Object.values(value).some(holdsCode);
}

/** Whether an expression is only made of what the component is given, by whoever uses it or by a variable from around it. */
function isGiven({ source }: LookElement, code: t.Expression): boolean {
  let [given, other] = [false, false];
  t.traverseFast(code, (node) => {
    given ||= isVars(node);
    const binding = t.isIdentifier(node) ? source?.scope.getBinding(node.name) : undefined;
    if (binding?.kind === 'param' || (binding && isDefaulted(binding.path.node))) given = true;
    else if (binding && binding.kind !== 'module' && !binding.path.parentPath?.parentPath?.isProgram()) other = true;
  });
  return given && !other;
}

/** Whether an expression reads something of the component around the element: what the file holds beside it stays as it is. */
function readsOwn({ source }: LookElement, code: t.Expression): boolean {
  let own = false;
  t.traverseFast(code, (node) => {
    own ||= isVars(node);
    const binding = t.isIdentifier(node) ? source?.scope.getBinding(node.name) : undefined;
    if (binding && binding.kind !== 'module' && !binding.scope.path.isProgram()) own = true;
  });
  return own;
}

/** `const { variant = 'solid', ...rest } = props`. */
const isDefaulted = (node: t.Node): boolean => t.isVariableDeclarator(node) && t.isObjectPattern(node.id) && t.isIdentifier(node.init) && /props$/i.test(node.init.name);

/** How a view stands around an element for its `filter`, on every screen and in every state. */
export function filterBoxOf(look: Look, element: LookElement, settle: Settle): Extract<Paint, { kind: 'filter' }> | null {
  const [first = null, ...others] = leavesOf(vary((world) => filterBox(look.read(element, world)), isSame, World.open.settledBy(settle)));
  // a box that takes what it is given and fills what it has holds for all of them
  return first && others.length ? { kind: 'filter', fits: 'both', fills: 'both' } : first;
}

/** Whether an element is some of the words of a line, which no view can stand around. */
export const standsInWords = ({ file, parent }: LookElement, plan: ElementPlan | undefined): boolean => !!plan?.inSentence || (!!parent && !!file?.ctx.elements.get(parent.start)?.isText);

/** Whether anything is seen of the box of an element. */
const isPaintedOn = (r: Reading): boolean => ['background-color', 'background-image', 'box-shadow', 'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style'].some((name) => r.winner(name) && !/^(?:none|transparent)$/.test(onlyWord(r.value(name)) ?? ''));

/** A filter as it is written; null for none. */
function filterOf(r: Reading): string | null {
  const value = r.value('filter');
  return !value.length || onlyWord(value) === 'none' ? null : printValue(value);
}

/** The value of a property that needs a drawing library; null where it is not set, or where a style does it. */
function painted(r: Reading, property: (typeof PAINTS)[number]): string | null {
  const value = r.value(property);
  const key = onlyWord(value);
  if (!value.length || key === 'none') return null;
  // words cut out of a gradient: what is painted is the gradient
  if (property === 'background-clip') return key === 'text' && onlyWord(r.value('background-image')) !== 'none' ? printValue(r.value('background-image')) : null;
  if (property === 'background-image' && cutsWords(r)) return null;
  // it says something of words that stand in more than one line, and are painted on
  if (property === 'box-decoration-break') return key === 'clone' && !r.at.part && r.word('display') === 'inline' && r.word('white-space') !== 'nowrap' && isPaintedOn(r) ? key : null;
  // straight and round gradients are styles (see paint.ts); a picture is an <img> of its own
  // `sr-only`: a point in size, so that nothing is left to cut. It has to stay there for people who have it read out
  if (property === 'clip-path' && isPoint(r)) return null;
  if (property === '-webkit-text-stroke-width' && value.every((p) => p.type === 'number' && p.value === 0)) return null;
  // what else a filter does is a style (see paint.ts), which says what of it is lost
  if (property === 'filter' && !glowIn(r) && !filteredIn(r)) return null;
  if (property === 'background-image' && !value.some((p) => p.type === 'call' && /conic-gradient$|^repeating-/.test(p.name)) && !needsLayers(r)) return null;
  return printValue(value);
}

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The same for whoever paints it: colours and lengths worked out. Null for what cannot be read, or is more than one thing. */
function paintIn(r: Reading, property: (typeof PAINTS)[number]): Paint | null {
  switch (property) {
    case 'backdrop-filter':
      return frostIn(r);
    case 'background-image':
      return needsLayers(r) ? layersIn(r) : sweepIn(r);
    case 'background-clip': {
      const gradient = gradientIn(r, 'background-image', false) ?? runningGradient(r, 'background-image');
      if (gradient !== null) return { kind: 'cut', gradient };
      const layers = layersIn(r);
      if (!layers) return null;
      // it is the words that cut it
      const { clip: _, ...rest } = layers;
      return { kind: 'cut', gradient: null, layers: rest };
    }
    case 'mask-image': {
      if (ringMask(r)) return { kind: 'ring' };
      // a mask that is smaller than the element repeats, or shows only a piece
      const isWhole = !r.value('mask-size').some((p) => p.type === 'number' && !(p.value === 100 && p.unit === '%'));
      const gradient = isWhole ? (gradientIn(r, 'mask-image', true) ?? (beginsGradient(r) ? runningGradient(r, 'mask-image') : null)) : null;
      return gradient === null ? maskIn(r) : { kind: 'fade', gradient };
    }
    case 'clip-path':
      return clipIn(r);
    case 'filter':
      return glowIn(r) ?? filteredIn(r);
    case 'box-decoration-break':
      // what a drawing library paints is one picture for the whole element
      return needsLayers(r) || sweepIn(r) ? null : { kind: 'lines' };
    case '-webkit-box-reflect':
      return null;
    case '-webkit-text-stroke-width':
      return outlineIn(r);
  }
}

/** Whether an element has others among its words. */
const holdsElements = ({ source }: LookElement): boolean => !!source && source.node.children.some((child) => t.isJSXElement(child) || t.isJSXFragment(child));

/** Whether a mask that is put together when the app runs says by its first words that it is a gradient. */
function beginsGradient(r: Reading): boolean {
  const [first] = r.value('mask-image');
  return /^\s*(?:linear|radial)-gradient/.test(first?.type === 'call' ? first.name : first?.type === 'code' && t.isTemplateLiteral(first.code) ? (first.code.quasis[0]?.value.cooked ?? '') : '');
}

/** A gradient that is put together when the app runs, `linear-gradient(90deg, ${from}, ${to})`, as code; null when it is none of one layer. */
function runningGradient(r: Reading, property: 'background-image' | 'mask-image'): t.Expression | null {
  const value = r.value(property);
  if (!runs(r, value) || byComma(value).length > 1) return null;
  // a picture is none, also where a part of its address is only known when the app runs
  const [first] = value;
  const begins = first?.type === 'call' ? `${first.name}(` : first?.type === 'code' && t.isTemplateLiteral(first.code) ? (first.code.quasis[0]?.value.cooked ?? '') : '';
  if (begins && !/^\s*(?:linear|radial)-gradient\(/.test(begins)) return null;
  const made = running(r, property, value, 'cssGradient');
  return isCode(made) ? made.code : null;
}

const isPoint = (r: Reading): boolean => r.word('overflow-x') !== 'visible' && ['width', 'height'].every((side) => (r.points(side) ?? 2) <= 1);

function writtenOf(look: Look, element: LookElement, properties: readonly string[], part = ''): string {
  return [...new Set(properties.flatMap((one) => look.cascade.applied(element, one, part)[0]?.written ?? []))].join(' ');
}
