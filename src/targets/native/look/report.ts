import type * as t from '@babel/types';
import type { NativeContext } from '../plan.js';
import { asksFor } from './cascade/hover.js';
import type { Raised } from './cascade/cascade.js';
import { besideIn, classesIn, insideIn, placeOf } from './cascade/match.js';
import { classOf, namesItself, type Selector } from './css/selector.js';
import { asksForParent, type Look } from './engine.js';
import { isUnseen, lossOf, saysNothing } from './native/lost.js';
import type { Loss } from './native/reading.js';
import { standsInWords, type Moves } from './moves.js';
import { pageTag, standsFor, type LookElement, type LookFile } from './read/tree.js';
import { componentAround } from './write/asking.js';
import type { Decider } from './write/decide.js';
import { isDrawnAround, notOnIos, UNKNOWN_ON_IOS } from '../ios-filters.js';

/** What is said about the styles of a file that a phone does not have, each with its place and what to do. */
export function reportLosses(ctx: NativeContext, look: Look, file: LookFile, decider: Decider): void {
  const said = new Set<string>();
  const say = (code: string, severity: 'info' | 'warning', message: string, node: t.Node | null): void => {
    // the same class in ten places of a component is one thing to know
    const key = `${code} ${message}`;
    if (said.has(key)) return;
    said.add(key);
    ctx.report(code, severity, message, node);
  };
  // what is wrong with the style sheets belongs to no element: it is said once, with the first file
  for (const note of look.notes.splice(0)) say('native-style', 'warning', note, null);
  reportStates(look, file, say);
  reportAnchors(look, file, say);
  for (const element of file.elements) {
    const node = element.source?.node.openingElement ?? null;
    for (const loss of together(look.lossesOf(element))) say('native-style', loss.severity, messageOf(loss), node);
    for (const { written, property } of unread(look, element)) {
      if (property === 'order' && decider.ordered.has(element)) continue;
      const lost = lossOf(property);
      // written where the element is put together (write/scene.ts, write/zoom.ts), which says what of it is missing
      if (/^(?:perspective(?:-origin)?|transform-style|zoom|object-position)$/.test(property)) continue;
      if (lost) say('native-style', lost.severity, messageOf({ written, property, why: lost.why }), node);
    }
    for (const { written, part } of inParts(look, element, (one) => ctx.elements.get(one.start)?.host?.name)) say('native-style', 'warning', `${written}: a phone has no style for a part of an element (::${part}), so it is left out: put that part in an element of its own.`, node);
    for (const { written, properties } of notReached(look, element)) say('native-style', 'warning', `${written} (${listed(properties)}): it is for what stands in an element, and <${element.source?.name ?? ''}> is a component, whose root it does not reach here: put an element around the component, or give the component the style.`, node);
    if (look.isUnplaced(element) && !ctx.elements.get(element.start)?.isText) say('native-place', 'info', `<${element.source?.name ?? ''}> is as wide as what is in it on the web. Nothing here uses this component, so what it will stand in is not known: in a column a phone makes it as wide as that, which \`alignSelf: 'flex-start'\` in its style undoes.`, node);
    for (const part of element.unknown) say('native-class', 'warning', 'This part of the class is put together in a way that cannot be read while converting, so it has no style: write whole class names, picked by a condition or from a table.', part);
    for (const state of decider.unaskedOf(element)) say('native-state', 'warning', `${UNASKED[state] ?? (placeOf(state) || besideIn(state) ? 'A style of this element asks which of its siblings it is' : insideIn(state) ? `A style of this element asks whether ${insideIn(state) === 'svg' ? 'a drawing' : `<${insideIn(state)}>`} is in it` : `A style of this element asks whether it is ${state}`)}, which cannot be told here: the element is one of a list, or in another component than the one that asks. That style is left out.`, node);
  }
}

/** The four sides of a box as one: what is lost of `border` for the same reason is one thing to know. */
export function together(losses: readonly Loss[]): Loss[] {
  const whole = (property: string): string => property.replace(/-(?:top|right|bottom|left)(?=-|$)/, '');
  return losses.flatMap((loss) => {
    const same = losses.filter((other) => other.written === loss.written && other.why === loss.why && whole(other.property) === whole(loss.property));
    return same.length < 4 ? [loss] : same[0] === loss ? [{ ...loss, property: whole(loss.property) }] : [];
  });
}

/** What would move or be painted on the web and that no other pass has taken. */
export function reportStill(ctx: NativeContext, file: LookFile, moves: Moves): void {
  const said = new Set<string>();
  const say = (severity: 'info' | 'warning', message: string, element: LookElement): void => {
    if (said.has(message)) return;
    said.add(message);
    ctx.report('native-still', severity, message, element.source?.node.openingElement ?? null);
  };
  for (const element of file.elements) {
    const plan = ctx.elements.get(element.start);
    const look = plan?.look;
    const byClass = new Map<string, Set<string>>();
    // `variant` and `size` do not change while the component is on screen
    const parts = [...(look?.parts?.values() ?? [])];
    const changes = [...(look?.changes ?? []), ...parts.flatMap((part) => part.changes)].filter((change) => !change.takenBy && change.by !== 'choice');
    const unmoved = moves.unmovedOf(element);
    // a part that is drawn as an element of the author's hands it all to that one, which moves it
    const drawn = element.tag === null ? file.drawnAs(element).filter((one) => standsFor(one) === element) : [];
    const isMovedInside = (property: string): boolean => drawn.length > 0 && drawn.every((one) => !!ctx.elements.get(one.start)?.look?.changes.some((change) => change.property === property && change.takenBy));
    // the words in an element, or in a component inside, take the change over from the box around them, and what draws them there
    const isTaken = ({ written, property }: { written: string; property: string }): boolean => {
      for (let around: LookElement | null = element; around?.source; around = around.parent)
        if (ctx.elements.get(around.start)?.look?.changes.some((change) => change.of === 'words' && change.takenBy && change.property === property && change.written === written)) return true;
      return false;
    };
    for (const { written, property } of [...changes.filter((change) => change.of !== 'words' || !isTaken(change)), ...unmoved.changes.filter((change) => !isTaken(change))].filter(({ property }) => !isMovedInside(property))) byClass.set(written, (byClass.get(written) ?? new Set()).add(property));
    for (const [written, properties] of byClass) say('warning', `${written}: ${listed([...properties])} ${properties.size > 1 ? 'change' : 'changes'} at once here, without moving there.`, element);
    for (const run of [...[...(look?.animations ?? []), ...parts.flatMap((part) => part.animations)].filter((one) => !one.takenBy), ...unmoved.animations]) say('warning', standsStill(run), element);
    for (const paint of [...(look?.paints ?? []).filter((one) => !one.takenBy && one.paint?.kind !== 'wipe'), ...unmoved.paints]) say('warning', isNotPainted(paint, standsInWords(element, plan)), element);
    for (const { paint } of (look?.paints ?? []).filter((one) => !one.takenBy)) if (paint?.kind === 'wipe') say('warning', standsStill(paint.run), element);
  }
}

export const standsStill = ({ name, written }: { name: string; written: string }): string => `${written}: the element stands still here, because its @keyframes ${name} are not run.`;
export const isNotPainted = ({ property, written, css }: { property: string; written: string; css: string }, inWords = false): string =>
  `${written === property ? property : `${written} (${property})`}: ${property === 'filter' ? (inWords ? 'a phone draws no filter on some of the words of a line' : unfiltered(css)) : (UNPAINTED[property] ?? 'no style of a phone paints it')}.`;

/** What of a filter iOS leaves out: the first of its functions, or something that shows only when the app runs. */
function unfiltered(css: string): string {
  const name = [...css.matchAll(/([\w-]+)\(/g)].map(([, one = '']) => one).find(isDrawnAround);
  return name ? notOnIos(name) : UNKNOWN_ON_IOS;
}

const UNPAINTED: Readonly<Record<string, string>> = {
  'backdrop-filter': 'what is behind the element is not blurred: give it a colour that covers more, or put a BlurView of expo-blur behind it',
  'background-clip': 'the words have one colour of the gradient, because a phone does not cut words out of a picture',
  'background-image': 'this gradient does not show, because a phone draws only straight and round ones',
  'mask-image': 'nothing is faded out, because a style of a phone has no mask',
  '-webkit-box-reflect': 'the element has no mirror image, which only a box that lets its content out can have here',
  '-webkit-text-stroke-width': 'an outline goes around the letters of an element that holds nothing but words here: say it on each of those that do',
  'box-decoration-break': 'the lines of its words share one background here, because only an element that holds nothing but words, and does not play them with Motion, has one for each line',
  'clip-path': 'the element keeps its whole shape, because a phone cuts a box only along its corners',
};

const listed = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? ''));

const UNASKED: Readonly<Record<string, string>> = {
  least: 'A style of this element asks how wide the container around it is',
  pressed: 'A style of this element asks whether it is pressed',
  focused: 'A style of this element asks whether a field has the focus',
  'focus-within': 'A style of this element asks whether a field in it has the focus',
  checked: 'A style of this element asks whether a box is ticked',
  'placeholder-shown': 'A style of this element asks whether a field is empty',
};

/** `backdrop-blur (backdrop-filter): …` */
export const messageOf = ({ written, property, why }: { written: string; property: string; why: string }): string => `${written === property ? property : `${written} (${property})`}: ${why}.`;

interface Unread {
  property: string;
  written: string;
}

/** Declarations of the project's own rules for properties the conversion does not write. */
export function* unread(look: Look, element: LookElement): Generator<Unread> {
  if (pageTag(element) === null) return;
  for (const property of look.cascade.properties(element)) {
    if (!lossOf(property) || (property === 'float' && isItem(look, element))) continue;
    const own = look.cascade.applied(element, property).filter(({ origin, rule, written, name }) => origin === 'inline' || (origin === 'author' && (written !== name || rule?.file)));
    const [first] = own;
    // `float-none`, `order-none`: what a phone does anyway
    if (first && own.some(({ value }) => !saysNothing(property, value))) yield { property, written: first.written };
  }
}

/** Whether an element is laid out by a flex box or a grid on every screen, where nothing floats on the web either. */
const isItem = (look: Look, { parent }: LookElement): boolean => !!parent?.source && look.words(parent, 'display').every((display) => /(?:flex|grid)$/.test(display));

type HostOf = (element: LookElement) => string | undefined;

/** The parts of an element that no style of a phone reaches, by what has them. */
const PARTS: readonly { part: string; has: (element: LookElement, hostOf: HostOf) => boolean }[] = [
  { part: 'first-letter', has: ({ tag }) => tag !== null },
  { part: 'first-line', has: ({ tag }) => tag !== null },
  { part: 'marker', has: (element, hostOf) => hostOf(element) === 'List' || element.tag === 'summary' || (element.tag === 'li' && !!element.parent && hostOf(element.parent) === 'List') },
];

const isOfText = (property: string): boolean => /^(?:color|font-|line-height|letter-spacing|text-)/.test(property);
const classIn = (selector: Selector | undefined, { classes }: LookElement): boolean => !!selector && [...classesOf(selector)].some((name) => classes.has(name));

/** The author's own styles for such a part. */
function* inParts(look: Look, element: LookElement, hostOf: HostOf): Generator<{ written: string; part: string }> {
  for (const { part, has } of PARTS) {
    if (!has(element, hostOf)) continue;
    for (const property of look.cascade.properties(element, part)) {
      const own = look.cascade.applied(element, property, part).find(({ origin, rule, written, name }) => origin === 'author' && (written !== name || rule?.file));
      // a list has the colour and the font of its markers itself, those its class gives the items in it too
      const list = part !== 'marker' ? null : hostOf(element) === 'List' ? element : element.tag === 'li' ? element.parent : null;
      if (list && isOfText(property) && (list === element || look.cascade.applied(list, property, part)[0]?.rule === own?.rule || classIn(own?.rule?.selector, list))) continue;
      if (own && !isUnseen(property)) yield { written: own.written === property ? `::${part}` : own.written, part };
    }
  }
}

type Say = (code: string, severity: 'info' | 'warning', message: string, node: t.Node | null) => void;

/** What a library tells the content of a popover, asked by something in that content. */
function reportAnchors(look: Look, file: LookFile, say: Say): void {
  for (const [element, names] of look.anchors.unheard) {
    if (element.file !== file) continue;
    say('native-anchor', 'warning', `<${element.source?.name}> asks for ${[...names].join(', ')}, which only the content itself is told on a phone, so its style is left out: put the class on the content.`, element.source?.node.openingElement ?? null);
  }
}

/** What selectors asked that a phone never has, or that nobody can tell. One note per component for each. */
function reportStates(look: Look, file: LookFile, say: Say): void {
  const groups = new Map<string, { kind: 'hover' | 'focus' | 'shown'; classes: Set<string>; element: LookElement }>();
  const starts = new Set(file.elements.map((e) => e.start));
  for (const raised of look.cascade.doubts) {
    const { element, rule } = raised;
    if (element.file !== file || !starts.has(element.start) || rule.origin === 'browser') continue;
    // `.list *` reaches the elements in a component of the project by themselves, and is asked there
    if (element.tag === null && isForAll(rule.selector) && file.outside?.isOurs(element)) continue;
    const written = classOf(rule.selector) ?? '';
    if ((!written && !rule.file) || rule.declarations.every(({ name }) => isUnseen(name))) continue;
    const kind = kindOf(raised);
    if (kind === 'hover' || kind === 'focus' || kind === 'shown') {
      const component = element.source ? (componentAround(element.source.path)?.node.start ?? -1) : -1;
      const group = groups.get(`${component} ${kind}`) ?? { kind, classes: new Set(), element };
      group.classes.add(written || raised.what);
      groups.set(`${component} ${kind}`, group);
      continue;
    }
    const node = element.source?.node.openingElement ?? null;
    if (kind === 'outside') say('native-state', 'warning', `${written || 'A style of this element'} asks about an element ${/^[<[]/.test(raised.what) ? raised.what : `with the class "${raised.what}"`} that is not in this component, so its style is left out: hand what it asks for over as a prop.`, node);
    else say('native-state', 'warning', `${written || raised.what} asks for something that is not said in this file (${raised.what}), so its style is left out: pick the class by a condition instead.`, node);
  }
  for (const { kind, classes, element } of groups.values()) {
    const [first = '', ...more] = classes;
    const list = `${first}${more.length ? ` and ${more.length} more` : ''}`;
    if (kind === 'shown') say('native-hover', 'info', `What is only there under a pointer is always there on a phone, so that it can be pressed: ${list}.`, element.source?.node.openingElement ?? null);
    else say(`native-${kind}`, 'info', kind === 'hover' ? `Styles for hover are left out, because nothing rests on a phone's screen: ${list}.` : `Styles for the keyboard's focus are left out, because on a phone only text fields have it: ${list}.`, element.source?.node.openingElement ?? null);
  }
}

/** A rule that also asks for hover is one for hover, whatever else it asks. */
function kindOf({ kind, rule }: Raised): Raised['kind'] {
  return kind === 'shown' ? kind : kind !== 'focus' && asksFor(rule.selector, 'hover') ? 'hover' : kind === 'outside' && asksFor(rule.selector, 'focus') ? 'focus' : kind;
}

/** Rules for whatever stands in something (`-space-x-2`, `divide-y`) where a component of the project stands in it. */
function* notReached(look: Look, element: LookElement): Generator<{ written: string; properties: string[] }> {
  const { source, file, tag } = element;
  if (tag !== null || !source || !file || !look.componentOf(file.view, source)) return;
  const done = look.doneByParent(element);
  const byClass = new Map<string, string[]>();
  for (const property of look.cascade.properties(element)) {
    const [lost] = look.cascade.applied(element, property).filter(({ origin, rule, value }) => origin === 'author' && rule && !done.has(rule) && !namesItself(rule.selector) && !isForAll(rule.selector) && asksForParent(rule.selector) && !saysNothing(property, value) && !look.isTakenInside(element, rule));
    const written = lost?.rule && [...classesOf(lost.rule.selector)][0];
    if (written && !isUnseen(property)) byClass.set(written, [...(byClass.get(written) ?? []), property]);
  }
  for (const [written, properties] of byClass) yield { written, properties };
}

/** Whether a rule is for everything in an element, at any depth. */
const isForAll = (selector: Selector): boolean => !namesItself(selector) && selector.combinators[selector.combinators.length - 1] === ' ';

const classesOf = (selector: Selector): string[] => selector.compounds.flatMap(classesIn);
