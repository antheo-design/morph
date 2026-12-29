import * as t from '@babel/types';
import { attributeName, attributeOf, viewOf, type SourceElement } from '../../elements/file.js';
import { hostName, rootRuns, writeChildren } from '../../elements/apply.js';
import { attribute, element as made, words } from '../../elements/build.js';
import { jsxNameOf, renameElement } from '../../tree.js';
import type { NativeContext, TextRun } from '../../plan.js';
import type { LookFile } from '../read/tree.js';
import { leavesOf } from '../world.js';
import type { StyleTree } from '../engine.js';
import type { Asking } from './asking.js';
import type { DecidedPart, Decision, Open, Written } from './decide.js';
import { guarded, whenever } from './when.js';
import { sidesOf, withoutTaken, type Depths, type StylePart } from './compose.js';
import { keyNode, type Site, type StyleBook } from './sheet.js';
import { leftText, putText } from './texts.js';

/** Writes what was decided into the tree: `style`, the attributes that are styles on the web, and the style sheet. */
export class Applier {
  constructor(
    private readonly ctx: NativeContext,
    private readonly book: StyleBook,
    private readonly asking: Asking,
    private readonly depths: Depths,
    private readonly legendOf: (element: Decision['element']) => Decision['element'] | null,
  ) {}

  apply(decisions: readonly Decision[], file: LookFile): void {
    for (const decision of decisions) this.element(decision);
    for (const decision of decisions) if (decision.cover.length) this.cover(decision);
    this.margins(decisions);
    for (const [fn, { index, list }] of file.counted) addCounter(fn, index, list);
    // words a component returns bare look like the text around it
    for (const run of rootRuns.get(this.ctx) ?? []) if (run.kind === 'text') this.scoped(run.element);
  }

  /** Puts the margins of words that stand in a sentence there as empty boxes. Where they stand alone they have their own. */
  private margins(decisions: readonly Decision[]): void {
    const { ctx } = this;
    const wanted = new Map<t.Node | undefined, Decision>(decisions.flatMap((d) => (d.beside.before.length + d.beside.after.length ? [[d.element.source?.node, d]] : [])));
    if (!wanted.size) return;
    const texts = new Set<t.Node>([...ctx.elements.values()].flatMap((plan) => plan.runs).concat(rootRuns.get(ctx) ?? []).flatMap((run) => (run.kind === 'text' ? [run.element] : [])));
    const isText = (node: t.Node | undefined): boolean => !!node && (texts.has(node) || (t.isJSXElement(node) && !!ctx.elements.get(node.openingElement.start ?? -1)?.isText));
    viewOf(ctx).program.traverse({
      JSXElement: {
        exit: (path) => {
          const { node } = path;
          const decision = wanted.get(node);
          if (!decision || !isText(path.findParent((p) => p.isJSXElement())?.node)) return;
          const box = (style: readonly Written[]): t.JSXElement[] => style.map((w) => made(ctx.use('react-native', 'View'), this.attribute(decision.element, w)));
          const [before, after] = [box(decision.beside.before), box(decision.beside.after)];
          const parent = path.parentPath.node;
          if (t.isJSXElement(parent) || t.isJSXFragment(parent)) parent.children = parent.children.flatMap((c) => (c === node ? [...before, node, ...after] : [c]));
          // in a list the element has to stay the outermost, for its key
          else if (attributeOf(node, 'key')) node.children = [...before, ...node.children, ...after];
          else path.replaceWith(t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), [...before, node, ...after]));
          path.skip();
        },
      },
    });
  }

  private element(decision: Decision): void {
    const { element, own, scope, isOrdered, grid, fields, inner } = decision;
    const { source } = element;
    if (!source) return;
    const { openingElement } = source.node;
    const isOurs = source.tag !== null || this.ctx.elements.get(element.start)?.host;
    const gone = new Set(isOurs || element.tag === 'svg' ? ['className', 'class', 'style'] : own.some((w) => w.kind === 'style') ? ['style'] : []);
    const at = openingElement.attributes.findIndex((a) => t.isJSXAttribute(a) && gone.has(attributeName(a)));
    const made = own.flatMap((w) => this.attribute(element, w, this.taken(element, 'box')));
    for (const { node, attribute: prop, name, tree } of decision.texts) {
      if (!putText(openingElement.attributes, node, this.book.choice(tree, name, this.asking.site(element, 'inside')))) this.ctx.report('native-style', 'warning', leftText(this.ctx, prop, node), node);
    }
    const kept = openingElement.attributes.filter((a) => !t.isJSXAttribute(a) || !(gone.has(attributeName(a)) || made.some((m) => attributeName(m) === attributeName(a))));
    // what a spread holds is part of what is written here, so it comes after it
    const spread = kept.findLastIndex((a) => t.isJSXSpreadAttribute(a)) + 1;
    const place = Math.max(spread, at === -1 ? kept.length : Math.min(at, kept.length));
    openingElement.attributes = [...kept.slice(0, place), ...made, ...kept.slice(place)];
    if (decision.isOpen && element.tag === 'svg') this.scopedIcon(source.node);
    for (const run of this.ctx.elements.get(element.start)?.runs ?? []) this.run(decision, run);
    for (const part of [...decision.parts].reverse()) if (part.part.name === 'before') this.part(decision, part);
    for (const part of decision.parts) if (part.part.name === 'after') this.part(decision, part);
    // `<div className="grid" {...props} />`: what stands in the grid comes with the props
    if (decision.given.length) this.spellOut(source, [...decision.given, ...own.filter((w) => w.kind === 'flag' && w.prop === 'row')].flatMap((w) => this.attribute(element, w)));
    else if (grid || isOrdered || fields) this.spellOut(source, grid || isOrdered ? null : []);
    if (isOrdered) this.inside(decision, this.ctx.helper('look-grid', 'Ordered'), []);
    if (grid) this.inside(decision, this.ctx.helper('look-grid', 'Grid'), grid, true);
    if (fields) this.inside(decision, this.ctx.use('react-native', 'View'), fields, true);
    if (scope) {
      const made = this.inside(decision, this.ctx.helper('text-scope', 'TextScope'), scope);
      if (made) this.ctx.elements.get(element.start)?.runs.push({ kind: 'scope', element: made });
    }
    for (const one of inner) this.inside(decision, one.name === 'Content' ? this.ctx.helper('text-content', one.name) : this.ctx.use('react-native', one.name), one.attributes);
  }

  /** Puts a box that covers the screen, and what stands over it, into one Modal. */
  private cover({ element: { source }, cover }: Decision): void {
    const around = source?.path.parentPath?.node;
    if (!source || !(t.isJSXFragment(around) || t.isJSXElement(around))) return;
    const holds = (child: t.Node, wanted: t.Node): boolean => child === wanted || (t.isJSXElement(child) && child.children.some((c) => holds(c, wanted)));
    const at = around.children.findIndex((child) => holds(child, source.node));
    const last = around.children.findLastIndex((child) => cover.some((node) => holds(child, node)));
    if (at === -1 || last < at) return;
    around.children.splice(at, last - at + 1, made(this.ctx.helper('look-overlay', 'Overlay'), [t.jsxAttribute(t.jsxIdentifier('cover'), null)], around.children.slice(at, last + 1)));
  }

  /** Writes a `::before` or an `::after` among the children of its element, or among the words it stands beside. */
  private part({ element }: Decision, { part, box, words: style, gap, end, mask }: DecidedPart): void {
    const { source } = element;
    if (!source) return;
    const plan = this.ctx.elements.get(element.start);
    const site = this.asking.site(element, 'inside');
    const native = (name: string): string => this.ctx.use('react-native', name);
    const attributes = (list: readonly Written[]): t.JSXAttribute[] => list.flatMap((w) => this.attribute(element, w));
    const said = [...new Set(leavesOf(part.content).filter((c): c is string => c !== null))];
    const [only = ''] = said;
    const text = said.length > 1 ? t.jsxExpressionContainer(this.book.choice(part.content as StyleTree, `${part.name}Words`, site)) : words(only);
    // what a part of a library holds takes over the text style of the part when the app runs
    const isScoped = part.inline && !!plan?.host?.part && !plan.isText;
    const inside = said.some(Boolean) ? [made(isScoped ? this.ctx.helper('text-scope', 'ScopedText') : native('Text'), attributes(style), [text])] : [];
    let shown: t.JSXElement | undefined = part.inline ? inside[0] : made(native('View'), attributes(box), inside);
    if (!shown) return;
    if (plan && !part.inline) (plan.parts ??= new Map()).set(part.name, shown);
    if (mask) shown = made(hostName(this.ctx, mask), [...mask.props].map(([name, value]) => attribute(name, value)), [shown]);
    if (plan?.host?.name === 'Grid' && part.isOut) shown = made(this.ctx.helper('look-grid', 'Cell'), [t.jsxAttribute(t.jsxIdentifier('out'), null)], [shown]);
    const when = whenever(this.book, site, part.content, (c) => c !== null);
    // a star after a label stands in the line of its words
    const runs = plan?.children === 'items' ? [] : (plan?.runs.filter((run) => run.kind === 'text') ?? []);
    const beside = part.inline && !plan?.isText ? (part.name === 'before' ? runs[0] : runs[runs.length - 1])?.element : undefined;
    const into = beside ?? source.node;
    const space = (width: number): t.JSXElement[] => (width && part.inline ? [made(native('View'), [t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(t.objectExpression([t.objectProperty(t.identifier('width'), t.numericLiteral(width))])))])] : []);
    const all = part.place === 'first' ? [...space(end), shown, ...space(gap)] : [...space(gap), shown, ...space(end)];
    // the space comes and goes with it
    const whole = all.length > 1 ? t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), all) : shown;
    const children = when ? [t.jsxExpressionContainer(t.logicalExpression('&&', when, whole))] : all;
    into.children = part.place === 'first' ? [...children, ...into.children] : [...into.children, ...children];
    into.openingElement.selfClosing = false;
    into.closingElement ??= t.jsxClosingElement(t.cloneNode(into.openingElement.name));
  }

  /** Writes out the children that an element gets by a spread; words among them get their Text where the box around them gives them none. */
  private spellOut(source: SourceElement, words: t.JSXAttribute[] | null): void {
    if (source.node.children.length) return;
    writeChildren(source);
    if (words && source.node.children.length) source.node.children = [made(this.ctx.helper('text-content', 'Content'), words, source.node.children)];
  }

  /** Puts an element between a box and what is in it; the legend of a fieldset can stay above that. */
  private inside({ element }: Decision, name: string, attributes: readonly Written[], isUnderLegend = false): t.JSXElement | null {
    const { source } = element;
    if (!source?.node.children.length) return null;
    const legend = isUnderLegend ? this.legendOf(element)?.source?.node : undefined;
    const isLegend = (child: t.Node): boolean => {
      let holds = false;
      if (legend) t.traverseFast(child, (node) => void (holds ||= node === legend));
      return holds;
    };
    const { children } = source.node;
    const made = t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier(name), attributes.flatMap((w) => this.attribute(element, w))), t.jsxClosingElement(t.jsxIdentifier(name)), children.filter((child) => !isLegend(child)));
    source.node.children = [...children.filter(isLegend), made];
    return made;
  }

  private run({ element, words, content, line, isOpen }: Decision, run: TextRun): void {
    if (run.kind === 'text' && isOpen) this.scoped(run.element);
    const list = run.kind === 'line' ? line : run.kind === 'content' ? content : words;
    const made = list.flatMap((w) => this.attribute(element, w, this.taken(element, 'words')));
    const { openingElement } = run.element;
    openingElement.attributes = [...openingElement.attributes.filter((a) => !t.isJSXAttribute(a) || !made.some((m) => attributeName(m) === attributeName(a))), ...made];
  }

  /** A Text that takes over what the components around it say. */
  private scoped(element: t.JSXElement): void {
    renameElement(element, this.ctx.helper('text-scope', 'ScopedText'));
  }

  /** `<Star/>` as `<ScopedIcon as={Star}/>`. */
  private scopedIcon(element: t.JSXElement): void {
    const icon = jsxNameOf(element.openingElement.name).split('.').map((part) => t.identifier(part)).reduce<t.Expression | null>((object, part) => (object ? t.memberExpression(object, part) : part), null);
    if (icon) element.openingElement.attributes.unshift(t.jsxAttribute(t.jsxIdentifier('as'), t.jsxExpressionContainer(icon)));
    renameElement(element, this.ctx.helper('text-scope', 'ScopedIcon'));
  }

  /** The properties of an element's style, or of its words', that another pass moves. */
  private taken(element: Decision['element'], of: 'box' | 'words'): ReadonlySet<string> {
    return new Set((this.ctx.elements.get(element.start)?.look?.changes ?? []).filter((c) => c.takenBy !== null && !c.stays && c.of === of).flatMap((c) => [...sidesOf(c.property)]));
  }

  private attribute(element: Decision['element'], written: Written, taken: ReadonlySet<string> = new Set()): t.JSXAttribute[] {
    const make = (value: t.Expression | null): t.JSXAttribute[] => (value ? [t.jsxAttribute(t.jsxIdentifier(written.prop), t.isStringLiteral(value) && !/["\\\n&]/.test(value.value) ? value : t.jsxExpressionContainer(value))] : []);
    if (written.kind === 'flag') return [t.jsxAttribute(t.jsxIdentifier(written.prop), null)];
    const used = new Map<string, string>();
    const site = this.asking.site(element, written.spot, used);
    if (written.kind === 'value') return make(this.book.choice(written.tree, written.name, site));
    const then = written.then.flatMap((one): (t.Expression | readonly StylePart[])[] => {
      if (one.kind === 'known') return [withoutTaken(one.parts, taken)];
      if (one.kind === 'vars') return [t.callExpression(t.identifier(this.ctx.helper('look-vars', 'cssVars')), [t.objectExpression([...one.entries].map(([name, tree]) => t.objectProperty(keyNode(name), this.book.choice(tree, name, site))))])];
      const value = one.kind === 'class' ? this.classes(element, one, site) : one.text ? t.callExpression(t.identifier(this.textOf(element)), [t.cloneNode(one.code)]) : t.cloneNode(one.code);
      return value ? [guarded(one.when, value, site)] : [];
    });
    // a style that is handed to a component has to win over what that says itself
    const isHanded = element.tag === null && !this.ctx.elements.get(element.start)?.host;
    const value = this.book.expression(withoutTaken(written.parts, taken), written.name, site, then, isHanded ? this.depths : undefined);
    if (!value || !used.size) return make(value);
    const names = [...used].map(([state, name]) => t.objectProperty(t.identifier(state), t.identifier(name), false, state === name));
    return make(t.arrowFunctionExpression([t.objectPattern(names)], value));
  }

  /** What reads the words' part of a handed style. The style of a part of a library may depend on its state. */
  private textOf(element: Decision['element']): string {
    return this.ctx.elements.get(element.start)?.host?.from.startsWith('helper:lib-') ? this.ctx.helper('lib-part', 'textOfPart') : this.ctx.helper('text-scope', 'textOf');
  }

  /** `look(className)`, or `look.text(className)` for the words in a box. */
  private classes(element: Decision['element'], { code, text, place }: Open, site: Site): t.Expression | null {
    const look = this.asking.look(element);
    if (!look) return null;
    return t.callExpression(text ? t.memberExpression(t.identifier(look), t.identifier('text')) : t.identifier(look), [t.cloneNode(code), ...(place ? [this.book.value({ code: place, key: place.name }, site)] : [])]);
  }
}

/** Gives the function of a `.map` the counter, and the list, that a style asks for. */
function addCounter(fn: t.Function, index: string, list: string | null): void {
  const { params } = fn;
  if (!params.length) params.push(t.identifier('_item'));
  if (params.length === 1) params.push(t.identifier(index));
  if (list && params.length === 2) params.push(t.identifier(list));
}
