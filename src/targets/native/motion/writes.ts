import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { kebabCase } from '../../../ir/style.js';
import { behind } from '../elements/behind.js';
import { attributeOf, bare, valueOfAttribute, viewOf, type FileView, type SourceElement } from '../elements/file.js';
import { memberName } from '../elements/nodes.js';
import { reached } from '../elements/reach.js';
import { playsOf } from '../elements/plays.js';
import { isStatement } from '../elements/words.js';
import { layoutFacts, type Shows } from '../look/facts.js';
import { placeOf, type Place } from '../look/read/place.js';
import type { ElementPlan, NativeContext, NodeWrite } from '../plan.js';
import { lookOf } from '../look/engine.js';
import { filterBoxOf, standsInWords } from '../look/moves.js';
import { hasMotion } from './elements.js';
import { OF_BOX } from './targets.js';
import { callsOf, canTell, HOLE, MEANS_NOTHING, PLAIN, isMixed, textsOf as knownTexts, unread, type Unread } from './written.js';

/**
 * Animation by hand: a loop of `requestAnimationFrame`, a timer or a handler that writes to a node's style, through a ref
 * or to each of a list or a map of nodes. The code stays as it is and writes to the views instead, without a render: with
 * `writeStyle` (native-runtime/element-style.ts) where it can be read here that a phone understands each value, and with
 * `writeCss` (native-runtime/element-written.ts) where the text is only known when it runs or asks for more, such as
 * `visibility`. A write that a view cannot be told stays with the elements pass, which says that it is lost, and why.
 */

const HOSTS: ReadonlySet<string> = new Set(['View', 'Text', 'Pressable', 'Image', 'ScrollView']);
/** Whether a ref on it gives a view that can be told a style. */
const isView = ({ from, name }: NonNullable<ElementPlan['host']>): boolean => (from === 'react-native' && HOSTS.has(name)) || (from === 'helper:text-scope' && name === 'ScopedText');
const LENGTH = /^(?:width|height|(?:min|max)(?:Width|Height)|left|top|right|bottom|margin(?:Left|Top|Right|Bottom)?|padding(?:Left|Top|Right|Bottom)?|borderRadius)$/;
const NUMBER = /^(?:opacity|zIndex)$/;
/** The functions of `transform` that React Native has a step for, and those that show nothing on a flat screen. */
const STEPS: ReadonlySet<string> = new Set(['translate', 'translateX', 'translateY', 'translateZ', 'translate3d', 'scale', 'scaleX', 'scaleY', 'scale3d', 'rotate', 'rotateX', 'rotateY', 'rotateZ', 'skewX', 'skewY', 'perspective']);

/** The texts a value can be, with a hole for each part that is worked out; null when it can be anything. */
function textsOf(value: t.Expression): string[] | null {
  const node = bare(value);
  if (t.isStringLiteral(node)) return [node.value];
  if (t.isTemplateLiteral(node)) return [node.quasis.map((q) => q.value.cooked ?? '').join(HOLE)];
  if (!t.isConditionalExpression(node)) return null;
  const [yes, no] = [textsOf(node.consequent), textsOf(node.alternate)];
  return yes && no && [...yes, ...no];
}

const VALUE = `(?:-?(?:\\d+\\.?\\d*|\\.\\d+)|-?${HOLE})`;
const IS_LENGTH = new RegExp(`^(?:${VALUE}(?:px|%)|0)$`);
const IS_STEP_VALUE = new RegExp(`^${VALUE}(?:px|%|deg|rad|turn|grad)?$`);
const IS_COLOUR = new RegExp(`^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\\([\\d\\s.,%/${HOLE}-]+\\))$`, 'i');

function isTransform(text: string): boolean {
  let rest = text;
  for (const [whole, name = '', given = ''] of text.matchAll(/([a-zA-Z0-9]+)\(([^)]*)\)/g)) {
    if (!STEPS.has(name) || !given.split(/\s*,\s*|\s+/).filter(Boolean).every((one) => IS_STEP_VALUE.test(one))) return false;
    rest = rest.replace(whole, '');
  }
  return rest.trim() === '' && text.trim() !== '';
}

/** Whether a phone understands every value that is written to a property. */
function isUnderstood(property: string, value: t.Expression): boolean {
  if (NUMBER.test(property)) return !(textsOf(value) ?? ['1']).some((text) => text.trim() === '' || !/^[\d.\u0000-]+$/.test(text));
  const texts = textsOf(value);
  if (!texts) return false;
  if (property === 'transform') return texts.every(isTransform);
  if (LENGTH.test(property)) return texts.every((text) => IS_LENGTH.test(text.trim()));
  return property === 'backgroundColor' && texts.every((text) => IS_COLOUR.test(text.trim()));
}

/** One property that a write sets; `key` where which one it is shows only when it runs: `node.style[property] = value`. */
interface Entry {
  name: string | null;
  key: t.Expression | null;
  value: t.Expression;
}

interface StyleWrite {
  element: t.Expression;
  entries: Entry[];
}

const holderOf = (holder: t.Node | null | undefined): t.Expression | null => {
  const style = t.isExpression(holder) ? bare(holder) : null;
  return (t.isMemberExpression(style) || t.isOptionalMemberExpression(style)) && !style.computed && t.isIdentifier(style.property, { name: 'style' }) && t.isExpression(style.object) ? style.object : null;
};

/** `background-color` as `backgroundColor` */
const camel = (property: string): string => (property.startsWith('--') ? property : property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()));
const named = (name: string, value: t.Expression): Entry => ({ name: PLAIN[camel(name)] ?? camel(name), key: null, value });

/** What `el.style.opacity = '0.5'`, `Object.assign(el.style, { … })` or `el.style.setProperty('opacity', '0.5')` writes. */
function styleWrite(node: t.Node): StyleWrite | null {
  if (t.isAssignmentExpression(node, { operator: '=' }) && (t.isMemberExpression(node.left) || t.isOptionalMemberExpression(node.left))) {
    const element = holderOf(node.left.object);
    const name = memberName(node.left);
    if (!element || name === 'cssText') return null;
    return { element, entries: [name === null && t.isExpression(node.left.property) ? { name, key: node.left.property, value: node.right } : named(name ?? '', node.right)] };
  }
  if (!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) return null;
  const [first, second] = node.arguments;
  const method = memberName(node.callee);
  if (method === 'setProperty' || method === 'removeProperty') {
    const element = t.isMemberExpression(node.callee) || t.isOptionalMemberExpression(node.callee) ? holderOf(node.callee.object) : null;
    const value = method === 'removeProperty' ? t.stringLiteral('') : second;
    return element && t.isStringLiteral(first) && t.isExpression(value) ? { element, entries: [named(first.value, value)] } : null;
  }
  const element = method === 'assign' ? holderOf(first) : null;
  if (!element || !t.isObjectExpression(second) || node.arguments.length !== 2 || !second.properties.length) return null;
  const entries = second.properties.map((p) => (t.isObjectProperty(p) && !p.computed && t.isExpression(p.value) && (t.isIdentifier(p.key) || t.isStringLiteral(p.key)) ? named(t.isIdentifier(p.key) ? p.key.name : p.key.value, p.value) : null));
  return entries.every((one) => one !== null) ? { element, entries } : null;
}

/** Whether a view can be told a write by itself, each of its values known to be one a phone understands: `el.style.opacity = '0.5'`. */
export const directWrite = (node: t.Node): boolean => styleWrite(node)?.entries.every((one) => one.name !== null && isUnderstood(one.name, one.value)) ?? false;

/** Whether each view of a list can be told a write by itself, as far as its texts say: what takes a value back is none. */
export function tellsEach(view: FileView, path: NodePath): boolean {
  const made = isStatement(path) ? styleWrite(path.node) : null;
  const told = made?.entries.flatMap((entry) => toldBy(view.ctx, entry, placeOf(view, path.scope))) ?? [];
  return told.length > 0 && told.every(({ names, texts }) => names.every((name) => canTell(name) && texts.every((text) => text.trim() !== '' && !unread(name, text)?.isWorse)));
}

const stillness = (element: ElementPlan, node: t.JSXElement): boolean => ['className', 'style'].some((name) => {
  const attribute = attributeOf(node, name);
  let moves = false;
  if (attribute) t.traverseFast(attribute, (n) => void (moves ||= (t.isStringLiteral(n) && /\btransition/.test(n.value)) || (t.isTemplateElement(n) && /\btransition/.test(n.value.raw)) || (t.isIdentifier(n) && /^transition/.test(n.name))));
  return moves && !element.look?.changes.length;
});

/** A property with every text it can be given, by one of the calls that lead to the write or by the write itself. */
interface Told {
  names: readonly string[];
  texts: readonly string[];
}

function toldBy(ctx: NativeContext, { name, key, value }: Entry, place: Place): Told[] {
  if (name !== null) return [{ names: [name], texts: knownTexts(value, place) }];
  const own = (property: t.Expression, at: Place): readonly string[] => {
    const texts = knownTexts(property, at);
    if (!texts.some((text) => text.includes(HOLE))) return texts;
    return [...(ctx.oracle.literalValues(ctx.file, property.loc) ?? [HOLE])].map(String);
  };
  if (!key) return [];
  // `setStyle(node, 'opacity', x)`: which value goes with which property, call by call
  const binding = t.isIdentifier(key) ? place.scope.getBinding(key.name) : undefined;
  const fn = binding?.kind === 'param' ? place.scope.getFunctionParent()?.path : undefined;
  const calls = fn?.isFunction() && fn.node.params.some((p) => p === binding?.identifier) ? callsOf(fn) : null;
  if (!fn?.isFunction() || !calls?.length) return [{ names: own(key, place), texts: knownTexts(value, place) }];
  const { params } = fn.node;
  const [property, given] = [key, value].map((one) => params.findIndex((p) => t.isIdentifier(p) && t.isIdentifier(bare(one), { name: p.name })));
  return calls.map((call) => {
    const at = { ...place, scope: call.scope };
    const [named, valued] = [call.node.arguments[property ?? -1], call.node.arguments[given ?? -1]];
    return { names: t.isExpression(named) ? own(named, at) : [HOLE], texts: t.isExpression(valued) ? knownTexts(valued, at) : knownTexts(value, place) };
  });
}

/** A write that goes to a view, or to each view of a list. */
interface Direct extends StyleWrite {
  /** what it asks for of what was written before: `el.style.transform` */
  reads?: string;
  /** each value is known to be one a phone understands */
  isPlain: boolean;
  /** a place or a size that adds points to a share */
  isSum?: boolean;
  /** what the elements show like by themselves, where code hides them or takes something back */
  own: Shows | null;
}

const taken = new WeakMap<NativeContext, Map<t.Node, Direct>>();

/** The elements a node can be, in whatever file they are written; empty when something else can be behind it. */
function elementsOf(view: FileView, element: t.Expression, path: NodePath): ReadonlySet<SourceElement> {
  const here = behind(view, element, path);
  if (here.complete && !here.asked) return here.elements;
  const anywhere = reached(view, element, path.scope);
  return anywhere.complete ? anywhere.elements : new Set();
}

/** Whether what code reads of a style is only ever what code wrote: the `style` of the element says nothing of it. */
function saysNothing({ node }: SourceElement, property: string): boolean {
  const given = attributeOf(node, 'style');
  const style = given ? bare(valueOfAttribute(given)) : null;
  return !style || (t.isObjectExpression(style) && style.properties.every((p) => t.isObjectProperty(p) && !p.computed && (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : property) !== property));
}

/** Whether the same code has written a style right before it reads it: `a.style.transform = x; b.style.transform = a.style.transform`. */
function isWrittenBefore(path: NodePath, element: t.Expression, name: string): boolean {
  for (let at: NodePath | null = path; at && !at.isFunction(); at = at.parentPath) {
    if (!at.inList || !at.isStatement()) continue;
    for (const { node } of at.getAllPrevSiblings()) {
      const made = t.isExpressionStatement(node) ? styleWrite(node.expression) : null;
      if (made && t.isNodesEquivalent(bare(made.element), bare(element)) && made.entries.some((one) => one.name === name)) return true;
    }
  }
  return false;
}

/** `el.style.transform` as a value: what was written to it last, and nothing before. */
function takeRead(view: FileView, write: NodeWrite, path: NodePath): Direct | null {
  const { node } = path;
  const element = t.isMemberExpression(node) || t.isOptionalMemberExpression(node) ? holderOf(node.object) : null;
  const name = memberName(node);
  if (!element || name === null || !canTell(name) || /^(?:visibility|pointerEvents)$/.test(name)) return null;
  const elements = [...elementsOf(view, element, path)];
  const isSaid = isWrittenBefore(path, element, name);
  if (!elements.length || !elements.every((one) => one.tag !== null && (isSaid || saysNothing(one, name)) && isView(one.view.ctx.plan(one.node).host ?? NO_HOST))) return null;
  write.takenBy = 'motion';
  return { element, entries: [], isPlain: false, own: null, reads: name };
}
const NO_HOST: NonNullable<ElementPlan['host']> = { from: '', name: '' } as NonNullable<ElementPlan['host']>;

/** Takes over the writes a phone's view can be told. */
export function takeWrites(ctx: NativeContext): void {
  const writes = new Map<t.Node, Direct>();
  taken.set(ctx, writes);
  const open = new Map(ctx.writes.filter((w) => w.what === 'style' && w.takenBy === null).map((w) => [w.node, w]));
  if (!open.size) return softenPlays(ctx, []);
  const found: Found[] = [];
  const view = viewOf(ctx);
  view.program.traverse({
    enter(path) {
      const write = open.get(path.node);
      const read = write && takeRead(view, write, path);
      if (read) writes.set(path.node, read);
      const made = write && styleWrite(path.node);
      if (made) found.push(new Found(view, write, made, path));
    },
  });
  softenPlays(ctx, found);
  // what is hidden by one write is faded by another
  const hides = new Set(found.flatMap((one) => (one.sets(/^(?:visibility|pointerEvents)$/) ? [...one.elements] : [])));
  const said = new Set<SourceElement>();
  for (const one of found) {
    const direct = one.take(hides, found);
    if (!direct) continue;
    writes.set(one.path.node, direct);
    for (const element of one.elements) {
      if (!said.has(element) && stillness(element.view.ctx.plan(element.node), element.node)) ctx.report('native-still', 'warning', 'What code writes to the style of this element shows at once here, where its transition takes it there on the web.', one.path.node);
      said.add(element);
    }
  }
}

const playedNames = (ctx: NativeContext, node: t.Node): string[] => playsOf(ctx).flatMap(({ elements, moves }) => (elements.some((one) => one.node === node) ? [...moves.keys()] : []));

/** Lets a view of SwiftUI stand around some elements for a filter that code gives them; false when it cannot be around all. */
function softens(elements: readonly SourceElement[], namesOf: (node: t.Node) => readonly string[], css: string): boolean {
  const boxes = elements.map(({ node, view: { ctx } }) => {
    const plan = ctx.plan(node);
    const look = lookOf(ctx.conversion);
    const element = look.file(ctx).of(node);
    const isOfBox = plan.host?.from !== 'react-native-svg' && namesOf(node).every((name) => name === 'pointerEvents' || OF_BOX.test(name));
    const paint = isOfBox && element && !standsInWords(element, plan) ? filterBoxOf(look, element, () => undefined) : null;
    return paint && { plan, paint };
  });
  if (!boxes.length || !boxes.every((one) => one !== null)) return false;
  for (const { plan, paint } of boxes) {
    const look = (plan.look ??= { changes: [], animations: [], paints: [] });
    const known = look.paints.filter((one) => one.paint?.kind === 'filter');
    for (const { paint: one } of known) if (one?.kind === 'filter') one.tells = true;
    if (!known.length) look.paints.push({ property: 'filter', css, paint: { ...paint, tells: true }, part: '', while: null, written: 'filter', takenBy: null });
  }
  return true;
}

/** The filters that `el.animate()` plays, which iOS draws by a view around the element, or not at all. */
function softenPlays(ctx: NativeContext, found: readonly Found[]): void {
  if (ctx.conversion.project.iosFilters) return;
  for (const { node, elements, moves } of playsOf(ctx)) {
    const texts = moves.get('filter')?.map((text) => text ?? HOLE);
    const lost = (isSoft: boolean): string | undefined => texts?.flatMap((text) => unread('filter', text, isSoft) ?? [])[0]?.why;
    if (!texts || !lost(false)) continue;
    const names = (one: t.Node): string[] => [...playedNames(ctx, one), ...found.filter((write) => [...write.elements].some((other) => other.node === one)).flatMap((write) => write.names)];
    const why = lost(softens(elements, names, texts[0] ?? ''));
    if (why) ctx.report('native-animation', 'warning', `The filter in these keyframes does not show on every phone: ${why}.`, node);
  }
}

/** One write of the source, with the elements it can reach. */
class Found {
  readonly elements: ReadonlySet<SourceElement>;
  private readonly told: readonly Told[];

  constructor(private readonly view: FileView, private readonly write: NodeWrite, private readonly made: StyleWrite, readonly path: NodePath) {
    const { ctx } = view;
    made.entries = made.entries.filter(({ name }) => name === null || !MEANS_NOTHING.test(name));
    this.told = made.entries.flatMap((entry) => toldBy(ctx, entry, placeOf(view, path.scope)));
    const own = write.element && view.elements.find((e) => e.node.openingElement.start === write.element?.start);
    this.elements = own ? new Set([own]) : elementsOf(view, made.element, path);
  }

  get names(): readonly string[] {
    return this.told.flatMap(({ names }) => names);
  }

  sets(property: RegExp): boolean {
    return this.told.some(({ names }) => names.some((name) => property.test(name)));
  }

  /** Whether this adds points to a share for something that another write says of the same element as well: that one has to take the points back. */
  private addsUpFor(other: Found): boolean {
    const names = this.told.flatMap((one) => (one.texts.some(isMixed) ? one.names : []));
    return names.some((name) => other.names.includes(name)) && [...this.elements].some((element) => other.elements.has(element));
  }

  /** How the write goes to the view. Null when it cannot, with the reason in the write. */
  take(hides: ReadonlySet<SourceElement>, all: readonly Found[]): Direct | null {
    const { write, made, view: { ctx }, path } = this;
    if (!made.entries.length) {
      write.isIdle = true;
      return null;
    }
    const why = this.refusal();
    if (why) {
      if (why !== true) write.why = why;
      return null;
    }
    const isShowing = this.sets(/^(?:visibility|pointerEvents)$/) || (this.sets(/^opacity$/) && [...this.elements].some((e) => hides.has(e)));
    const shows = isShowing ? this.shows() : null;
    if (isShowing && !shows) {
      write.why = 'how it shows by itself hangs on something, so it is not known what comes back: give it the same opacity and visibility at all times, or keep the value in state';
      return null;
    }
    const isSoft = this.soften(all);
    for (const { names, texts } of this.told) {
      const less = names.flatMap((name) => texts.flatMap((text) => (isMixed(text) ? [] : (unread(name, text, isSoft) ?? []))))[0];
      if (less) ctx.report('native-style', 'warning', `What code writes to ${names.map((name) => `style.${name}`).join(' or ')} shows otherwise on a phone: ${less.why}.`, path.node);
    }
    write.takenBy = 'motion';
    return { ...made, isSum: all.some((one) => one.addsUpFor(this)), isPlain: !isShowing && made.entries.every(({ name, value }) => name !== null && isUnderstood(name, value)), own: shows };
  }

  /**
   * Lets a view of SwiftUI stand around the elements for the `filter` that is written, which it is told of. The code then
   * has the box around that one, so all else that is written has to be of the box: where it is, and how large.
   */
  private soften(all: readonly Found[]): boolean {
    if (!this.sets(/^filter$/)) return false;
    const names = (node: t.Node): string[] => [...all.filter((one) => [...one.elements].some((other) => other.node === node)).flatMap(({ told }) => told.flatMap((one) => one.names)), ...playedNames(this.view.ctx, node)];
    return softens([...this.elements], names, this.told.flatMap((one) => (one.names.includes('filter') ? one.texts : []))[0] ?? '');
  }

  /** Why no view can be told this; true when there is nothing more to say than that it is lost. */
  private refusal(): string | true | null {
    const { elements, path, told } = this;
    if (!elements.size || !isStatement(path)) return true;
    for (const { node, view: { ctx } } of elements) {
      const { host, look } = ctx.plan(node);
      if (!host || !isView(host) || hasMotion(ctx, node) || (look && this.isMoved(look))) return true;
    }
    for (const { names, texts } of told) {
      for (const name of names) {
        if (name.includes(HOLE)) return 'which property it is shows only when it runs: give its name a type that says the few it can be';
        if (!canTell(name)) return `a view cannot be told its ${name} while the app runs. Keep the value in state and give it to the element's style`;
        const isAddedUp = [...elements].every(({ node, view }) => layoutFacts(view, node).addsUp(name));
        const lost = texts.map((text) => (text.trim() && !(isAddedUp && isMixed(text)) ? unread(name, text) : null)).find((one): one is Unread => !!one?.isWorse);
        if (lost) return `${names.length > 1 || this.write.name === null ? `style.${name}: ` : ''}${lost.why}`;
        const css = name === 'background' ? ['background-color', 'background-image'] : [kebabCase(name)];
        const facts = [...elements].map(({ node, view }) => layoutFacts(view, node));
        if (texts.some((text) => !text.trim()) && facts.some((f) => css.some((one) => f.isClassed(one)))) return `once ${name} is taken back, what its classes say of it shows again, which a view does not know`;
        const beside = name === 'transform' ? ['translate', 'rotate', 'scale'].find((one) => facts.some((f) => f.gives(one))) : undefined;
        if (beside) return `the element has a ${beside} of its own, which a phone keeps in the same place as its transform: write both in one text`;
      }
    }
    return null;
  }

  /** Whether the styles of an element move what is written: there a view cannot be told without them knowing. An animation that runs only at times wins while it does, here as in a browser. */
  private isMoved({ changes, animations }: NonNullable<ElementPlan['look']>): boolean {
    const isWritten = (property: string): boolean => this.told.some(({ names }) => names.some((name) => name.includes(HOLE) || name.startsWith(property) || property.startsWith(name)));
    return changes.some(({ property }) => isWritten(property)) || animations.some((run) => run.while === null && run.steps.some(({ style }) => [...style.keys()].some(isWritten)));
  }

  /**
   * What all the elements show like by themselves; null when they are not the same, or it is not known. An opacity that
   * hangs on something is asked of the element while the app runs, for which a part stands around it (native-runtime/element-showing.tsx).
   */
  private shows(): Shows | null {
    const elements = [...this.elements];
    const [first, ...others] = elements.map(({ node, view }) => layoutFacts(view, node).shows);
    if (!first || !others.every((one) => one?.touches === first.touches && one.isHidden === first.isHidden)) return null;
    if (first.opacity !== null && others.every((one) => one?.opacity === first.opacity)) return first;
    const plans = elements.map(({ node, view }) => view.ctx.plan(node));
    // what moves it over time is told by the look, not by what the component says
    if (plans.some(({ look }) => look && (look.changes.some((one) => one.property === 'opacity') || look.animations.some((run) => run.steps.some(({ style }) => style.has('opacity')))))) return null;
    for (const { wraps } of plans) if (!wraps.some(({ name }) => name === 'Showing')) wraps.push({ by: 'motion', name: 'Showing', from: 'helper:element-showing', props: new Map() });
    return { ...first, opacity: null };
  }
}

/** Written to the same element, one after the other: all in one, as a view is told a style as a whole. */
function together(path: NodePath, first: Direct, writes: Map<t.Node, Direct>): Direct {
  const statement = path.parentPath;
  if (!statement?.isExpressionStatement() || !statement.inList || !isStill(first.element)) return first;
  const all = { ...first, entries: [...first.entries] };
  for (let next = statement.getNextSibling(); next.isExpressionStatement(); next = statement.getNextSibling()) {
    const more = writes.get(next.node.expression);
    const names = new Set(all.entries.map((one) => one.name));
    if (!more || !t.isNodesEquivalent(bare(more.element), bare(all.element)) || names.has(null) || more.entries.some((one) => one.name === null || names.has(one.name))) break;
    writes.delete(next.node.expression);
    all.entries.push(...more.entries);
    all.isPlain &&= more.isPlain;
    all.isSum ||= more.isSum;
    all.own ??= more.own;
    const [entry] = more.entries;
    if (entry && next.node.leadingComments) SAID.set(entry, next.node.leadingComments);
    next.node.leadingComments = null;
    next.remove();
  }
  return all;
}

/** What the source says above a write that goes in with the one before. */
const SAID = new WeakMap<Entry, t.Comment[]>();

/** Whether a node can be asked for once in place of many times: `node`, `box.current`. */
const isStill = (node: t.Expression): boolean => {
  const value = bare(node);
  return t.isIdentifier(value) || ((t.isMemberExpression(value) || t.isOptionalMemberExpression(value)) && !value.computed && t.isExpression(value.object) && isStill(value.object));
};

function styleOf(entries: readonly Entry[]): t.ObjectExpression {
  return t.objectExpression(entries.map((entry) => {
    const property = entry.name === null && entry.key ? t.objectProperty(entry.key, entry.value, true) : t.objectProperty(t.identifier(entry.name ?? ''), entry.value, false, t.isIdentifier(entry.value, { name: entry.name ?? '' }));
    const said = SAID.get(entry);
    if (said) property.leadingComments = said;
    return property;
  }));
}

/** What the elements show like by themselves, where that is not the usual and the write does not say it. */
function ownLook({ own, entries }: Direct): t.ObjectExpression | null {
  if (!own) return null;
  const says = (name: string): boolean => entries.some((one) => one.name === name);
  const given = [
    ...(own.isHidden && !says('visibility') ? [t.objectProperty(t.identifier('visibility'), t.stringLiteral('hidden'))] : []),
    ...(own.opacity !== null && own.opacity !== 1 && !says('opacity') ? [t.objectProperty(t.identifier('opacity'), t.numericLiteral(own.opacity))] : []),
    ...(own.touches !== 'auto' ? [t.objectProperty(t.identifier('pointerEvents'), t.stringLiteral(own.touches))] : []),
  ];
  return given.length ? t.objectExpression(given) : null;
}

/** `ref.current.style.opacity = '1'` as `writeStyle(ref.current, { opacity: '1' })`. */
export function applyWrites(ctx: NativeContext): void {
  const writes = taken.get(ctx);
  if (!writes?.size) return;
  viewOf(ctx).program.traverse({
    enter(path: NodePath) {
      const first = writes.get(path.node);
      if (!first) return;
      writes.delete(path.node);
      if (first.reads !== undefined) return void path.replaceWith(t.callExpression(t.identifier(ctx.helper('element-kept', 'writtenText')), [first.element, t.stringLiteral(first.reads)]));
      const write = together(path, first, writes);
      const own = ownLook(write);
      const name = write.isPlain && !write.isSum ? ctx.helper('element-style', 'writeStyle') : ctx.helper('element-written', write.isSum ? 'writeSums' : 'writeCss');
      path.replaceWith(t.callExpression(t.identifier(name), [write.element, styleOf(write.entries), ...(own ? [own] : [])]));
    },
  });
}
