import * as t from '@babel/types';
import { attributeName, attributeOf, valueOfAttribute, viewOf, type SourceElement } from '../elements/file.js';
import { call } from '../elements/build.js';
import { movesByState } from '../libraries/takes.js';
import { lookOf } from '../look/engine.js';
import { handsWords } from '../look/moves.js';
import type { ElementPlan, LookAnimation, LookChange, LookTiming, NativeContext, PartMoves, Span, TimingChoice } from '../plan.js';
import { namesIn, renameElement } from '../tree.js';
import { easingCode } from './easing.js';
import { hasMotion } from './elements.js';
import { nameEnds, putEnds, takeEnds, type Player } from './ended.js';

/**
 * CSS transitions and `@keyframes`. Reanimated plays both by the rules of CSS, in native code: a transition that is turned
 * round on its way goes back in the time it has come, and what a keyframe leaves out is the element's own style. So the
 * style says what it said on the web (`transitionProperty`, `animationName`), and the element becomes one Reanimated
 * draws: `Animated.View`, or a component made of its host once for the file.
 */

/** Components of React Native that Reanimated has itself. */
const READY: ReadonlySet<string> = new Set(['View', 'Text', 'Image', 'ScrollView']);
/** Those that can be made animated: each hands its `style` to the view that is its outside. */
const MADE: ReadonlySet<string> = new Set(['TextInput', 'Grid', 'Picture', 'PictureAt', 'KeyboardAvoidingView', 'SafeAreaView', 'Link', 'Details', 'Summary', 'Label', 'Box', 'Element', 'Form', 'Select']);
/** Those whose style is a function of what a finger, or the focus, does with them. */
const ASKING: ReadonlySet<string> = new Set(['Pressable', 'Button', 'TextField']);

/** Those that are drawn by a component they are given (`as`), so that one that moves can be handed in. */
const GIVEN: ReadonlySet<string> = new Set(['Checkbox', 'Radio', 'ScopedText']);

type Host = NonNullable<ElementPlan['host']>;

const isDrawing = (host: Host): boolean => host.from === 'react-native-svg' && host.name === 'Svg';
const isShape = (host: Host): boolean => host.from === 'react-native-svg' && host.name !== 'Svg';
const canMove = (host: Host | null): host is Host => !!host && (READY.has(host.name) || MADE.has(host.name) || ASKING.has(host.name) || GIVEN.has(host.name) || host.from === 'react-native-svg');
/** What an SVG is drawn with. It belongs to the shapes in it, which no style of the view around them reaches. */
const PAINT = /^(?:color|fill\w*|stroke\w*)$/;

/** Takes what Reanimated can move over from the look pass. */
export function takeCss(ctx: NativeContext): void {
  const view = viewOf(ctx);
  let faded = false;
  const players: Player[] = [];
  const isIcon = (element: SourceElement): boolean => lookOf(ctx.conversion).isIcon(view, element);
  // words in a sentence are a part of the Text around them, not a view, and Reanimated moves views
  const isInSentence = ({ node, path }: SourceElement): boolean => {
    const around = path.findParent((one) => one.isJSXElement());
    return ctx.plan(node).isText && !!around?.isJSXElement() && ctx.plan(around.node).isText;
  };
  for (const element of view.elements) {
    const plan = ctx.plan(element.node);
    const { look } = plan;
    for (const part of look?.parts?.values() ?? []) players.push(playerOf(element, part));
    if (!look || !(canMove(plan.host) || movesByState(element.node, plan.host) || hasMotion(ctx, element.node) || isIcon(element)) || isInSentence(element)) continue;
    const isDrawn = !plan.host || isDrawing(plan.host);
    // Motion's own view of an SVG has no other view around it, and of one as such the CSS engine moves the opacity alone
    const can = (property: string): boolean => (property === 'unfold' ? plan.host?.name === 'Grid' && !hasMotion(ctx, element.node) : property !== 'rows' && property !== 'columns') && (!isDrawn || (hasMotion(ctx, element.node) ? property === 'opacity' : !PAINT.test(property)));
    for (const change of look.changes) {
      if (can(change.property) || !PAINT.test(change.property) || change.by === 'choice') continue;
      change.takenBy = 'motion';
      change.stays = true;
      if (!faded) ctx.report('native-still', 'info', 'The colour of an icon changes at once where the web fades it: the words and boxes around it do fade.', element.node.openingElement);
      faded = true;
    }
    const moves = look.changes.filter((change) => can(change.property));
    // a prop that picks one of several looks hardly ever changes: it moves when something else moves anyway
    if (moves.some((change) => change.by !== 'choice')) {
      for (const change of moves) {
        change.takenBy = 'motion';
        change.stays = true;
      }
    }
    for (const run of look.animations) {
      const properties = run.steps.flatMap((step) => [...step.style.keys()]);
      if ((properties.length && properties.every(can)) || (run.named && plan.host && !isDrawn)) run.takenBy = 'motion';
    }
    // a component that is handed its view (`as`) hands no more than it knows on to it
    if (plan.host && (GIVEN.has(plan.host.name) || movesByState(element.node, plan.host))) continue;
    const isMoved = moves.some((change) => change.takenBy === 'motion' && !(isDrawn && PAINT.test(change.property)) && (change.of === 'box' || plan.isText));
    players.push({ element, attrs: plan.attrs, moves: isMoved, runs: takenOf(look.animations) });
  }
  takeEnds(ctx, view, players);
}

/** Takes what moves of a `::before` or an `::after`: it is a View of its own, with nothing of another library in it. */
function playerOf(element: SourceElement, { changes, animations, attrs }: PartMoves): Player {
  if (changes.some((change) => change.by !== 'choice')) for (const change of changes) change.takenBy = 'motion';
  for (const run of animations) if (run.steps.some((step) => step.style.size)) run.takenBy = 'motion';
  return { element, attrs, moves: changes.some((change) => change.takenBy === 'motion'), runs: takenOf(animations) };
}

const takenOf = (runs: readonly LookAnimation[]): LookAnimation[] => runs.filter((run) => run.takenBy === 'motion');

/** Writes the transitions and animations into the styles, and gives each element a component that plays them. */
export function applyCss(ctx: NativeContext): void {
  const sheet = new Sheet(ctx, 'moves');
  const shapes = new Sheet(ctx, 'draws');
  const made = new Map<string, string>();
  for (const { node } of viewOf(ctx).elements) {
    const plan = ctx.plan(node);
    applyParts(ctx, sheet, node, plan);
    const isDrawn = !plan.host || isDrawing(plan.host);
    const taken = plan.look?.changes.filter((change) => change.takenBy === 'motion' && !(isDrawn && PAINT.test(change.property))) ?? [];
    const animations = plan.look?.animations.filter((run) => run.takenBy === 'motion') ?? [];
    if (!taken.length && !animations.length) continue;
    const name = entryName(node, plan);
    const box = taken.filter((change) => change.of === 'box' || plan.isText);
    const words = taken.filter((change) => change.of === 'words' && !plan.isText);
    if (movesByState(node, plan.host)) {
      const rest = box.find((change) => change.rest)?.rest;
      if (rest) underStyle(node, sheet.add(`${name}Rest`, t.objectExpression([entry('transform', rest)])));
      addStyle(node, [...transitions(ctx, sheet, box, name), ...animated(ctx, sheet, animations, name)], 'style', plan.look?.states);
      addStyle(node, transitions(ctx, sheet, words, `${name}Text`), 'textStyle', plan.look?.states);
      node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('moving'), t.jsxExpressionContainer(t.identifier(ctx.helper('motion-part', 'MOVING')))));
      continue;
    }
    // a shape is drawn by its attributes, and what moves them is an attribute too. Reanimated reads that only where there is no style
    if (plan.host && isShape(plan.host) && !hasMotion(ctx, node) && !attributeOf(node, 'style')) {
      const moving = [...transitions(ctx, shapes, box, name), ...animated(ctx, shapes, animations, name)].map(orNothing);
      if (moving.length) {
        addStyle(node, moving, 'animatedProps');
        renameElement(node, componentFor(ctx, node, plan.host, made));
      }
      continue;
    }
    const parts = [...onceTold(ctx, node, transitions(ctx, sheet, box, name)), ...animated(ctx, sheet, animations, name)];
    if (parts.length) {
      if (plan.host && isShape(plan.host)) intoStyle(node, box.map((change) => change.property));
      const rest = box.find((change) => change.rest)?.rest;
      if (rest) underStyle(node, sheet.add(`${name}Rest`, t.objectExpression([entry('transform', rest)])));
      addStyle(node, parts);
      // an icon of a library has no host, and is drawn by an SVG as well
      if (!hasMotion(ctx, node)) {
        const row = box.find((change) => change.property === 'unfold');
        if (row) asRow(ctx, node, row);
        else if (!plan.host || isDrawing(plan.host)) {
          asDrawing(ctx, node);
          if (!plan.host) putEnds(node, plan);
        }
        else if (GIVEN.has(plan.host.name)) drawnBy(node, plan.isText ? animatedText(ctx) : t.identifier(ctx.helper('motion-press', 'MovingPressable')));
        else renameElement(node, componentFor(ctx, node, plan.host, made));
      }
    }
    if (words.length) {
      const isHanded = handsWords(plan) && !!attributeOf(node, 'textStyle');
      // what the component around them tells its words, those without a style of their own need not say again
      const runs = plan.runs.filter(({ kind, element }) => kind !== 'line' && (!isHanded || attributeOf(element, 'style')));
      // a component that lays out the words it is given takes their style in a prop, and what draws them in another
      if (isHanded) {
        addStyle(node, transitions(ctx, sheet, words, `${name}Text`), 'textStyle');
        node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('wordsAs'), t.jsxExpressionContainer(animatedText(ctx))));
      }
      // words in elements inside this one have the same change, and move by themselves
      for (const { kind, element } of runs) {
        addStyle(element, onceTold(ctx, element, transitions(ctx, sheet, words, `${name}Text`)));
        // words that take over from around them say themselves what they are drawn with
        if (kind === 'text' && t.isJSXIdentifier(element.openingElement.name, { name: ctx.use('react-native', 'Text') })) renameElement(element, `${animatedName(ctx)}.Text`);
        else drawnBy(element, animatedText(ctx));
      }
    }
  }
  nameEnds(ctx);
  sheet.finish();
  shapes.finish();
}

/** The same for the boxes the look pass has made of a `::before` and an `::after`. */
function applyParts(ctx: NativeContext, sheet: Sheet, element: t.JSXElement, plan: ElementPlan): void {
  for (const [part, { changes, animations, attrs }] of plan.look?.parts ?? []) {
    const node = plan.parts?.get(part);
    if (!node) continue;
    const name = `${entryName(element, plan)}${pascal(part)}`;
    const box = changes.filter((change) => change.takenBy === 'motion');
    const moves = [...transitions(ctx, sheet, box, name), ...animated(ctx, sheet, animations.filter((run) => run.takenBy === 'motion'), name)];
    if (!moves.length) continue;
    const rest = box.find((change) => change.rest)?.rest;
    if (rest) underStyle(node, sheet.add(`${name}Rest`, t.objectExpression([entry('transform', rest)])));
    addStyle(node, moves);
    for (const [event, code] of attrs) if (code) node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(event), t.jsxExpressionContainer(code)));
    renameElement(node, `${animatedName(ctx)}.View`);
  }
}

/** `on && moves` as `on ? moves : []`: a list of styles takes a no, a list of animated props does not. */
function orNothing(part: t.Expression): t.Expression {
  if (t.isLogicalExpression(part, { operator: '&&' })) return t.conditionalExpression(part.left, orNothing(part.right), t.arrayExpression([]));
  if (t.isConditionalExpression(part)) return t.conditionalExpression(part.test, orNothing(part.consequent), orNothing(part.alternate));
  if (t.isArrayExpression(part)) return t.arrayExpression(part.elements.map((one) => (t.isExpression(one) ? orNothing(one) : one)));
  return part;
}

const animatedName = (ctx: NativeContext): string => ctx.use('react-native-reanimated', 'default', { as: 'Animated' });

const animatedText = (ctx: NativeContext): t.Expression => t.memberExpression(t.identifier(animatedName(ctx)), t.identifier('Text'));

const drawnBy = (node: t.JSXElement, component: t.Expression): void => void node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('as'), t.jsxExpressionContainer(component)));

function componentFor(ctx: NativeContext, node: t.JSXElement, host: Host, made: Map<string, string>): string {
  const { name: written } = node.openingElement;
  if (host.from === 'react-native' && READY.has(host.name)) return `${animatedName(ctx)}.${host.name}`;
  if (host.from === 'react-native' && host.name === 'Pressable') return ctx.helper('motion-press', 'MovingPressable');
  // what another pass made of it already stays
  if (!t.isJSXIdentifier(written)) return `${animatedName(ctx)}.View`;
  const local = written.name;
  let name = made.get(local);
  if (!name) {
    const taken = namesIn(ctx.ast);
    const wanted = `Moving${local.replace(/^(?:Native|Svg)(?=[A-Z])/, '')}`;
    name = wanted;
    for (let i = 2; taken.has(name); i++) name = `${wanted}${i}`;
    made.set(local, name);
    // Reanimated types the ref of a function component as the function; our own say what they give
    const create = ASKING.has(host.name) || (host.from.startsWith('helper:') && attributeOf(node, 'ref')) ? ctx.helper('motion-press', 'createMoving') : isShape(host) && attributeOf(node, 'ref') ? ctx.helper('motion-svg', 'movingShape') : ctx.use('react-native-reanimated', 'createAnimatedComponent');
    ctx.prelude.module.push(constant(name, t.callExpression(t.identifier(create), [t.identifier(local)])));
  }
  return name;
}

/** `<ChevronDown size={16} />` as `<MovingSvg as={ChevronDown} size={16} />`: a view around the drawing moves in its place. */
function asDrawing(ctx: NativeContext, node: t.JSXElement): void {
  const written = nameCode(node.openingElement.name);
  if (!written) return;
  // `<ScopedIcon as={Star}>` is a drawing that is told what to draw
  const told = attributeOf(node, 'as');
  if (told) told.name = t.jsxIdentifier('icon');
  node.openingElement.attributes.unshift(t.jsxAttribute(t.jsxIdentifier('as'), t.jsxExpressionContainer(written)));
  renameElement(node, ctx.helper('motion-svg', 'MovingSvg'));
}

/** `<Grid rows={open ? ['1fr'] : ['0fr']}>` as `<MovingRow share={open ? 1 : 0}>`: a height that moves. */
function asRow(ctx: NativeContext, node: t.JSXElement, row: LookChange): void {
  const { openingElement } = node;
  const rows = attributeOf(node, 'rows');
  openingElement.attributes = openingElement.attributes.filter((a) => a !== rows);
  openingElement.attributes.unshift(t.jsxAttribute(t.jsxIdentifier('share'), t.jsxExpressionContainer(row.value())));
  renameElement(node, ctx.helper('motion-row', 'MovingRow'));
}

function nameCode(name: t.JSXOpeningElement['name']): t.Expression | null {
  if (t.isJSXIdentifier(name)) return t.identifier(name.name);
  if (!t.isJSXMemberExpression(name)) return null;
  const object = nameCode(name.object);
  return object && t.memberExpression(object, t.identifier(name.property.name));
}

const constant = (name: string, value: t.Expression): t.Statement => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), value)]);

/** A name for the entry of an element: the one its style has already, or what it is. */
function entryName(node: t.JSXElement, plan: ElementPlan): string {
  const style = attributeOf(node, 'style');
  let found: string | null = null;
  if (style) t.traverseFast(valueOfAttribute(style), (n) => void (found ??= t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.property) && t.isIdentifier(n.object) && /styles\d*$/i.test(n.object.name) ? n.property.name : null));
  const tag = plan.source.split('.').pop() ?? 'box';
  return found ?? tag.replace(/[^A-Za-z0-9]+(.)?/g, (_, next: string | undefined) => (next ?? '').toUpperCase());
}

const strings = (values: readonly string[]): t.Expression => (values.length === 1 ? t.stringLiteral(values[0] ?? '') : t.arrayExpression(values.map((value) => t.stringLiteral(value))));
const entry = (name: string, value: t.Expression): t.ObjectProperty => t.objectProperty(t.isValidIdentifier(name, false) ? t.identifier(name) : t.stringLiteral(name), value);
const number = (value: number): t.Expression => (value < 0 ? t.unaryExpression('-', t.numericLiteral(-value)) : t.numericLiteral(value));

/** A time as Reanimated takes it: a number is in milliseconds. */
export function milliseconds(ctx: NativeContext, span: Span): t.Expression {
  if (typeof span === 'number') return number(Math.round(span * 1e6) / 1e3);
  const code = t.cloneNode(span.code);
  return span.isText ? t.callExpression(t.identifier(ctx.helper('motion-time', 'milliseconds')), [code]) : code;
}

/** One value for all, or a list with one for each when they differ. */
function each<T>(items: readonly T[], read: (item: T) => t.Expression): t.Expression {
  const values = items.map(read);
  const [first] = values;
  return first && values.every((value) => t.isNodesEquivalent(value, first)) ? first : t.arrayExpression(values);
}

/** A change with the timing it has in one state. */
type Timed = LookTiming & Pick<LookChange, 'property' | 'isStill'>;

/**
 * The transitions of an element. Where their timing depends on something itself, each side of that is a style of its own:
 * CSS moves a change by what the new style says, and so does Reanimated.
 */
function transitions(ctx: NativeContext, sheet: Sheet, changes: readonly LookChange[], name: string): t.Expression[] {
  const all = [...new Map(changes.map((change) => [change.property, change])).values()];
  const sides = (list: readonly { change: LookChange; choice: TimingChoice }[], wanted: string): t.Expression[] => {
    const asked = list.flatMap(({ choice }) => ('test' in choice ? [choice] : []))[0];
    if (!asked) return played(ctx, sheet, list.flatMap(({ change, choice }) => ('timing' in choice && choice.timing ? [{ ...choice.timing, property: change.property, isStill: change.isStill }] : [])), wanted);
    const side = (yes: boolean): t.Expression | null => {
      const parts = sides(list.map(({ change, choice }) => ({ change, choice: answeredTo(choice, asked.key, yes) })), yes ? `${wanted}When` : wanted);
      return parts.length > 1 ? t.arrayExpression(parts) : (parts[0] ?? null);
    };
    const [yes, no] = [side(true), side(false)];
    if (yes && no) return t.isNodesEquivalent(yes, no) ? [yes] : [t.conditionalExpression(asked.test(), yes, no)];
    // a condition may be a number or a text, and only a yes or no is no style by itself
    if (yes) return [t.logicalExpression('&&', truth(asked.test()), yes)];
    return no ? [t.logicalExpression('&&', negated(asked.test()), no)] : [];
  };
  const moves = sides(all.map((change) => ({ change, choice: change.choices ?? { timing: change } })), name);
  // Reanimated moves a view from the style it had only when that one named its transitions too, if with no time
  const isAtTimes = all.some(({ choices }) => choices && isWithout(choices));
  return isAtTimes && moves.length ? [sheet.add(`${name}Ready`, t.objectExpression([entry('transitionProperty', strings(all.map(({ property }) => (property === 'unfold' ? 'height' : property)))), entry('transitionDuration', number(0))])), ...moves] : moves;
}

/** Whether there is a state in which nothing moves. */
const isWithout = (choice: TimingChoice): boolean => ('timing' in choice ? !choice.timing : isWithout(choice.yes) || isWithout(choice.no));

/** A timing once a question is answered. */
function answeredTo(choice: TimingChoice, key: string, yes: boolean): TimingChoice {
  if ('timing' in choice) return choice;
  if (choice.key === key) return answeredTo(yes ? choice.yes : choice.no, key, yes);
  return { ...choice, yes: answeredTo(choice.yes, key, yes), no: answeredTo(choice.no, key, yes) };
}

const isTruth = (code: t.Expression): boolean => (t.isUnaryExpression(code, { operator: '!' }) || t.isBooleanLiteral(code) || (t.isBinaryExpression(code) && /^(?:[=!]==?|[<>]=?|in|instanceof)$/.test(code.operator)));
const negated = (code: t.Expression): t.Expression => t.unaryExpression('!', code);
const truth = (code: t.Expression): t.Expression => (isTruth(code) ? code : negated(negated(code)));

/** Transitions whose timing is the same in every state, as entries of a style. */
function played(ctx: NativeContext, sheet: Sheet, all: readonly Timed[], name: string): t.Expression[] {
  // those that people who ask for less motion do without stand apart
  const groups = [all.filter((change) => !change.isStill), all.filter((change) => change.isStill)].filter((group) => group.length);
  const [plain = [], calm] = groups;
  const style = (list: readonly Timed[]): t.ObjectExpression =>
    t.objectExpression([
      entry('transitionProperty', strings(list.map((change) => (change.property === 'unfold' ? 'height' : change.property)))),
      entry('transitionDuration', each(list, (change) => milliseconds(ctx, change.seconds))),
      ...(list.some((change) => change.delay) ? [entry('transitionDelay', each(list, (change) => milliseconds(ctx, change.delay)))] : []),
      entry('transitionTimingFunction', each(list, (change) => easingCode(ctx, change.ease))),
    ]);
  if (!all.length) return [];
  if (groups.length === 1) {
    const isStill = plain[0]?.isStill;
    const moves = sheet.add(name, style(plain));
    return [isStill ? t.logicalExpression('&&', t.unaryExpression('!', isStill()), moves) : moves];
  }
  // a later entry replaces the one before it, so it says everything
  const isStill = calm?.[0]?.isStill;
  return isStill ? [t.conditionalExpression(isStill(), sheet.add(`${name}Still`, style(plain)), sheet.add(name, style(all)))] : [];
}

/**
 * The animations of an element. Several at once are lists in one entry, as in CSS; those of another moment (one while it is
 * open, one while it is not) are an entry of their own, and only one of them is there at a time.
 */
export function animated(ctx: NativeContext, sheet: Sheet, runs: readonly LookAnimation[], name: string): t.Expression[] {
  const moments = new Map<string, LookAnimation[]>();
  for (const run of runs) {
    const key = run.while ? JSON.stringify(run.while(), (k, v: unknown) => (/^(?:loc|start|end|extra)$/.test(k) ? undefined : v)) : '';
    moments.set(key, [...(moments.get(key) ?? []), run]);
  }
  return [...moments.values()].map((list) => {
    const [first] = list;
    const isSame = (read: (run: LookAnimation) => unknown, plain: unknown): boolean => list.every((run) => read(run) === plain);
    const style = t.objectExpression([
      entry('animationName', list.length === 1 && first ? keyframes(ctx, first) : t.arrayExpression(list.map((run) => keyframes(ctx, run)))),
      entry('animationDuration', each(list, (run) => milliseconds(ctx, run.seconds))),
      ...(isSame((run) => run.delay, 0) ? [] : [entry('animationDelay', each(list, (run) => milliseconds(ctx, run.delay)))]),
      entry('animationTimingFunction', each(list, (run) => easingCode(ctx, run.ease))),
      ...(isSame((run) => run.times, 1) ? [] : [entry('animationIterationCount', each(list, (run) => (run.times === 'infinite' ? t.stringLiteral('infinite') : number(run.times))))]),
      ...(isSame((run) => run.direction, 'normal') ? [] : [entry('animationDirection', each(list, (run) => t.stringLiteral(run.direction)))]),
      ...(isSame((run) => run.fill, 'none') ? [] : [entry('animationFillMode', each(list, (run) => t.stringLiteral(run.fill)))]),
      ...(isSame((run) => run.paused ?? null, null) ? [] : [entry('animationPlayState', each(list, (run) => stateOf(run.paused?.() ?? null)))]),
    ]);
    const moves = sheet.add(`${name}${first ? pascal(first.name) : ''}`, style);
    return first?.while ? t.logicalExpression('&&', first.while(), moves) : moves;
  });
}

/** `paused` for as long as a condition holds. */
const stateOf = (paused: t.Expression | null): t.Expression => (paused === null ? t.stringLiteral('running') : t.isBooleanLiteral(paused, { value: true }) ? t.stringLiteral('paused') : t.conditionalExpression(paused, t.stringLiteral('paused'), t.stringLiteral('running')));

const pascal = (name: string): string => name.replace(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, first: string) => first.toUpperCase()).replace(/[^A-Za-z0-9]/g, '');

function keyframes(ctx: NativeContext, { steps, named }: LookAnimation): t.Expression {
  if (named) return call(ctx.helper('look-frames', 'namedFrames'), named.name, ...(named.variables.length ? [t.objectExpression(named.variables.map(([name, value]) => entry(name, value)))] : []));
  const at = (share: number): string => (share === 0 ? 'from' : share === 1 ? 'to' : `${Math.round(share * 1e5) / 1e3}%`);
  const turns = evened(steps.map(({ style }) => style.get('transform')));
  return t.objectExpression(
    steps.map((step, i) =>
      entry(at(step.at), t.objectExpression([...[...step.style].map(([property, value]) => entry(property, property === 'transform' ? (turns[i] ?? value) : value)), ...(step.ease ? [entry('animationTimingFunction', easingCode(ctx, step.ease))] : [])])),
    ),
  );
}

/** What a part of a library says of itself, and what an element finds on the screen, comes after it is drawn first, which is no change to move for. */
function onceTold({ told, placed }: NativeContext, node: t.JSXElement, moves: t.Expression[]): t.Expression[] {
  const style = attributeOf(node, 'style');
  const names = style ? [...namesIn(style)] : [];
  const once = [
    ...names.filter((one) => told.has(one)).slice(0, 1).map((name) => t.binaryExpression('!==', t.identifier(name), t.nullLiteral())),
    ...names.filter((one) => placed.has(one)).slice(0, 1).map((name) => t.memberExpression(t.identifier(name), t.identifier('settled'))),
  ];
  return once.length ? moves.map((move) => once.reduceRight<t.Expression>((left, one) => t.logicalExpression('&&', one, left), move)) : moves;
}

/** What a transform is where it does nothing. */
const RESTS: Readonly<Record<string, t.Expression>> = Object.fromEntries([...['translateX', 'translateY'].map((name) => [name, t.numericLiteral(0)]), ...['scale', 'scaleX', 'scaleY'].map((name) => [name, t.numericLiteral(1)]), ...['rotate', 'rotateX', 'rotateY', 'rotateZ', 'skewX', 'skewY'].map((name) => [name, t.stringLiteral('0deg')])]);

/** The transforms of all steps with the same functions in the same order, as CSS reads them: `scale(1)` stands where a step leaves out the scale the others have. */
function evened(transforms: readonly (t.Expression | undefined)[]): (t.Expression | undefined)[] {
  const namesOf = (transform: t.Expression | undefined): string[] | null => {
    if (!t.isArrayExpression(transform)) return null;
    const names = transform.elements.map((one) => (t.isObjectExpression(one) && one.properties.length === 1 && t.isObjectProperty(one.properties[0]) && t.isIdentifier(one.properties[0].key) ? one.properties[0].key.name : null));
    return names.every((name) => name !== null) ? names : null;
  };
  const all = transforms.map(namesOf);
  const longest = all.reduce<readonly string[]>((most, names) => (names && names.length > most.length ? names : most), []);
  return transforms.map((transform, i) => {
    const names = all[i];
    if (!names || !t.isArrayExpression(transform) || names.length === longest.length) return transform;
    let taken = 0;
    const whole = longest.map((name) => (names[taken] === name ? transform.elements[taken++] : RESTS[name] && t.objectExpression([entry(name, t.cloneNode(RESTS[name]))])));
    return taken === names.length && whole.every(Boolean) ? t.arrayExpression(whole.map((one) => one ?? null)) : transform;
  });
}

/** Moves attributes of a shape into its style, which it reads as well. */
function intoStyle(node: t.JSXElement, names: readonly string[]): void {
  const { openingElement } = node;
  const moved = names.flatMap((name) => attributeOf(node, name) ?? []);
  if (!moved.length) return;
  openingElement.attributes = openingElement.attributes.filter((a) => !t.isJSXAttribute(a) || !moved.includes(a));
  addStyle(node, [t.objectExpression(moved.map((a) => entry(attributeName(a), valueOfAttribute(a))))]);
}

/** Puts a style under the one an element has: whatever that says wins. */
function underStyle(node: t.JSXElement, under: t.Expression): void {
  const own = attributeOf(node, 'style');
  if (!own) return;
  const written = valueOfAttribute(own);
  const joined = (style: t.Expression): t.Expression => t.arrayExpression([under, ...(t.isArrayExpression(style) ? style.elements : [style])]);
  if (t.isArrowFunctionExpression(written) && t.isExpression(written.body)) written.body = joined(written.body);
  else own.value = t.jsxExpressionContainer(joined(written));
}

/**
 * Adds to the style of an element, also to one that is a function of what a finger does. `states` are the names by which
 * the parts ask what a part of a library is in, which its style is handed.
 */
function addStyle(node: t.JSXElement, parts: readonly t.Expression[], prop: 'style' | 'textStyle' | 'animatedProps' = 'style', states?: ReadonlyMap<string, string>): void {
  if (!parts.length) return;
  const { openingElement } = node;
  const joined = (style: t.Expression | null): t.Expression => {
    const list = style ? [...(t.isArrayExpression(style) ? style.elements : [style]), ...parts] : [...parts];
    return list.length === 1 && t.isExpression(list[0]) ? list[0] : t.arrayExpression(list);
  };
  const named = new Set(parts.flatMap((part) => [...namesIn(part)]));
  const asked = [...(states ?? [])].filter(([, name]) => named.has(name));
  const given = (names: readonly (readonly [string, string])[]): t.ObjectProperty[] => names.map(([state, name]) => t.objectProperty(t.identifier(state), t.identifier(name), false, state === name));
  const own = attributeOf(node, prop);
  const written = own ? valueOfAttribute(own) : null;
  if (written && t.isArrowFunctionExpression(written) && t.isExpression(written.body)) {
    written.body = joined(written.body);
    const [state] = written.params;
    if (t.isObjectPattern(state)) state.properties.push(...given(asked.filter(([, name]) => !state.properties.some((one) => t.isObjectProperty(one) && t.isIdentifier(one.value, { name })))));
    else if (asked.length) written.params = [t.objectPattern(given(asked))];
    return;
  }
  const value = asked.length ? t.arrowFunctionExpression([t.objectPattern(given(asked))], joined(written)) : joined(written);
  if (own) own.value = t.jsxExpressionContainer(value);
  else openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(prop), t.jsxExpressionContainer(value)));
}

/**
 * The entries of one file, written once each: `const moves = css.create({ … })`. What moves shapes stands in a table of its
 * own, because the type of `css.create` knows the styles of views and words only.
 */
export class Sheet {
  private readonly entries = new Map<string, t.ObjectExpression>();
  private readonly name: string;

  constructor(
    private readonly ctx: NativeContext,
    private readonly kind: 'moves' | 'draws' | 'wipes',
  ) {
    const taken = namesIn(ctx.ast);
    let name: string = kind;
    for (let i = 2; taken.has(name); i++) name = `${kind}${i}`;
    this.name = name;
  }

  /** The style as an entry. What is only known where it is used stands beside it there: `[moves.dot, { animationDelay: i * 150 }]`. */
  add(wanted: string, style: t.ObjectExpression): t.Expression {
    const running = style.properties.filter((p) => !this.isFixed(t.objectExpression([p])));
    if (running.length === style.properties.length) return style;
    if (running.length) return t.arrayExpression([this.add(wanted, t.objectExpression(style.properties.filter((p) => !running.includes(p)))), t.objectExpression(running)]);
    for (const [name, known] of this.entries) if (t.isNodesEquivalent(known, style)) return this.of(name);
    let name = wanted;
    for (let i = 2; this.entries.has(name); i++) name = `${wanted}${i}`;
    this.entries.set(name, style);
    return this.of(name);
  }

  private of(name: string): t.Expression {
    return t.memberExpression(t.identifier(this.name), t.identifier(name));
  }

  /** Whether every value is a plain one, or an easing. */
  private isFixed(node: t.Node): boolean {
    if (t.isObjectExpression(node)) return node.properties.every((p) => t.isObjectProperty(p) && this.isFixed(p.value));
    if (t.isArrayExpression(node)) return node.elements.every((e) => e !== null && this.isFixed(e));
    if (t.isUnaryExpression(node)) return this.isFixed(node.argument);
    if (t.isCallExpression(node)) return t.isIdentifier(node.callee) && ['cubicBezier', 'linear', 'steps'].some((name) => t.isIdentifier(node.callee, { name: this.ctx.use('react-native-reanimated', name) })) && node.arguments.every((a) => this.isFixed(a));
    return t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node) || t.isNullLiteral(node);
  }

  finish(): void {
    if (!this.entries.size) return;
    const sheet = t.objectExpression([...this.entries].map(([name, style]) => entry(name, style)));
    if (this.kind === 'draws') {
      const type = (from: string, name: string, ...given: t.TSType[]): t.TSType => t.tsTypeReference(t.identifier(this.ctx.use(from, name, { type: true })), given.length ? t.tsTypeParameterInstantiation(given) : null);
      const entries = t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), type('react-native-reanimated', 'CSSStyle', type('react-native-svg', 'PathProps'))]));
      this.ctx.prelude.module.push(constant(this.name, t.tsSatisfiesExpression(sheet, entries)));
      return;
    }
    const css = this.ctx.use('react-native-reanimated', 'css');
    this.ctx.prelude.module.push(constant(this.name, t.callExpression(t.memberExpression(t.identifier(css), t.identifier('create')), [sheet])));
  }
}
