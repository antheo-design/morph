import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { lookOf } from '../look/engine.js';
import { layoutFacts, type LayoutFacts } from '../look/facts.js';
import { attributeName, attributeOf, bare, renderIn, type FileView, type SourceElement, textOfAttribute, valueOfAttribute } from './file.js';
import { tagRule, type TagKind } from './tags.js';
import { hangsOver, holdsOnly, isChildItself, partOf, tagOfPart } from '../libraries/drawn.js';

/**
 * What a piece of markup puts on screen. A phone shows text only inside a Text, so this is the question every other
 * decision about elements rests on. One expression may hold several kinds: `{open ? 'Hide' : <Icon/>}`.
 */
export interface Shows {
  /** words of its own: a string, a number */
  text: boolean;
  /** elements that are part of a sentence, as `<b>word</b>` is */
  inline: boolean;
  /** boxes that stand in a line: an icon, a picture, a badge */
  atom: boolean;
  /** the same, but something to press or fill in, which has to keep its size and place */
  control: boolean;
  /** boxes with a line of their own, or out of the line */
  block: boolean;
  /** an element, no telling which: what a component from elsewhere renders */
  markup: boolean;
  /** text or markup, no telling which: `{children}` */
  open: boolean;
  /** it may show nothing at all */
  empty: boolean;
  /** more than one of them */
  many: boolean;
  /** a space that is written out, as in `{i > 0 && ' '}`: nothing by itself, and a word's width between two boxes in a line */
  space: boolean;
}

export type Kind = Exclude<keyof Shows, 'empty' | 'many' | 'space'>;

const NOTHING: Shows = { text: false, inline: false, atom: false, control: false, block: false, markup: false, open: false, empty: true, many: false, space: false };
const SPACE: Shows = { ...NOTHING, space: true };
const one = (kind: Kind): Shows => ({ ...NOTHING, empty: false, [kind]: true });

function either(a: Shows, b: Shows): Shows {
  return { text: a.text || b.text, inline: a.inline || b.inline, atom: a.atom || b.atom, control: a.control || b.control, block: a.block || b.block, markup: a.markup || b.markup, open: a.open || b.open, empty: a.empty || b.empty, many: a.many || b.many, space: a.space || b.space };
}

/** Several pieces side by side: empty only when all are. */
function together(pieces: readonly Shows[]): Shows {
  const shown = pieces.filter((p) => !isNothing(p));
  const space = pieces.some((p) => p.space);
  if (!shown.length) return space ? SPACE : NOTHING;
  return { ...shown.reduce(either), empty: shown.every((p) => p.empty), many: shown.length > 1 || shown.some((p) => p.many), space };
}

/** Whether it is a sentence, or part of one: text and what may stand among it. */
export const isWords = (s: Shows): boolean => (s.text || s.inline) && !s.block && !s.markup && !s.control;
/** Whether nothing but text can come of it. */
export const isOnlyText = (s: Shows): boolean => (s.text || s.inline) && !s.block && !s.markup && !s.control && !s.atom && !s.open;
export const isNothing = (s: Shows): boolean => !s.text && !s.inline && !s.atom && !s.control && !s.block && !s.markup && !s.open;
const isBoxes = (s: Shows): boolean => s.atom || s.control || s.block || s.markup;
/** Whether it stands in a line with what is beside it. */
export const isInLine = (s: Shows): boolean => !isNothing(s) && !s.block && !s.markup;

/** The function a call names: `cloneElement` of `React.cloneElement(…)`. */
const calledIn = ({ callee }: t.CallExpression | t.OptionalCallExpression): string => (t.isIdentifier(callee) ? callee.name : (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && t.isIdentifier(callee.property) ? callee.property.name : '');

/** Components that show their children and nothing of their own. */
const THROUGH = new Set(['Fragment', 'Suspense', 'StrictMode', 'Profiler', 'Activity', 'ViewTransition', 'AnimatePresence', 'LayoutGroup', 'MotionConfig', 'LazyMotion', 'Reorder.Group', 'Slottable']);

/** White space as JSX sees it: a line break and what is around it is not there; everything else is. */
export function jsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  let last = 0;
  lines.forEach((line, i) => {
    if (/[^ \t]/.test(line)) last = i;
  });
  return lines
    .map((line, i) => {
      let text = line.replace(/\t/g, ' ');
      if (i !== 0) text = text.replace(/^ +/, '');
      if (i !== lines.length - 1) text = text.replace(/ +$/, '');
      return text && i !== last ? `${text} ` : text;
    })
    .join('');
}

/** Whether a string is only the white space a browser would fold away. */
export const isSpace = (text: string): boolean => /^[ \t\n\r]*$/.test(text);

/** Whether words stand in the same line as a piece, with no box of its own line between. */
function isBesideText(pieces: readonly Shows[], at: number): boolean {
  for (const step of [-1, 1]) {
    for (let i = at + step; pieces[i] && !pieces[i]?.block && !pieces[i]?.markup; i += step) if (pieces[i]?.text) return true;
  }
  return false;
}

/** Elements with nothing in them that code writes words to (words.ts): they show those. */
export const FILLED = new WeakSet<t.Node>();

/** Elements that code moves or sizes (refs.ts). In the middle of a sentence a phone gives only a box a place of its own. */
export const MOVED = new WeakSet<t.Node>();

/** Reads what markup shows, through the project's components. One per conversion file; answers are kept by node. */
export class Shown {
  private readonly known = new Map<t.Node, Shows>();
  private readonly facts = new Map<t.JSXElement, LayoutFacts>();
  private readonly open = new Set<t.Node>();
  /** buttons that are words of the sentence they stand in */
  readonly words = new Set<t.Node>();

  constructor(private readonly view: FileView) {}

  factsOf(element: SourceElement): LayoutFacts {
    let facts = this.facts.get(element.node);
    if (!facts) this.facts.set(element.node, (facts = layoutFacts(this.view, element.node)));
    return facts;
  }

  /** What the children of an element show together. */
  children(node: t.JSXElement | t.JSXFragment, scope: Scope): Shows {
    if (FILLED.has(node)) return one('text');
    if (t.isJSXElement(node) && !node.children.length) {
      const written = attributeOf(node, 'children');
      if (written) return this.of(valueOfAttribute(written), scope);
      if (this.mayGetChildren(node)) return { ...one('open'), empty: true };
    }
    const render = t.isJSXElement(node) ? renderIn(node) : null;
    if (render) return this.returned(render, scope);
    const pieces = node.children.map((child) => this.of(child, scope));
    // `Have an account? <button>Sign in</button>`: a plain button beside words is a word to press
    node.children.forEach((child, i) => {
      if (!isBesideText(pieces, i) || !this.isPlainButton(child)) return;
      this.words.add(child);
      pieces[i] = one('inline');
    });
    return together(pieces);
  }

  /** Whether `{...props}` can hold the children: a component that hands on all it is given. */
  private mayGetChildren(node: t.JSXElement): boolean {
    return node.openingElement.attributes.some((a) => t.isJSXSpreadAttribute(a) && this.view.ctx.oracle.mayHoldProperty(this.view.ctx.file, a.argument.loc, 'children') !== false);
  }

  private isPlainButton(node: t.Node): boolean {
    const element = this.view.element(node);
    if (element?.tag !== 'button') return false;
    const facts = this.factsOf(element);
    return !facts.drawn && !facts.spaced && !facts.out && facts.outer !== 'block' && facts.inner !== 'items' && isOnlyText(this.children(element.node, element.scope));
  }

  /** Whether a Text or a box holds what a node shows, by the kinds of its parts. */
  of(node: t.Node, scope: Scope): Shows {
    const known = this.known.get(node);
    if (known) return known;
    // a component that renders itself: what it shows besides that decides
    if (this.open.has(node)) return NOTHING;
    this.open.add(node);
    const shows = this.read(node, scope);
    this.open.delete(node);
    this.known.set(node, shows);
    return shows;
  }

  private read(node: t.Node, scope: Scope): Shows {
    const name = t.isIdentifier(node) ? node.name : null;
    if (t.isJSXText(node)) return isSpace(jsxText(node.value)) ? NOTHING : one('text');
    if (t.isJSXExpressionContainer(node)) return this.of(node.expression, scope);
    if (t.isJSXSpreadChild(node)) return one('open');
    if (t.isJSXEmptyExpression(node)) return NOTHING;
    if (t.isJSXFragment(node)) return this.children(node, scope);
    if (t.isJSXElement(node)) return this.element(node, scope);
    if (t.isExpression(node) && bare(node) !== node) return this.of(bare(node), scope);
    if (t.isStringLiteral(node)) return node.value === '' || isSpace(node.value) ? (node.value ? SPACE : NOTHING) : one('text');
    if (t.isTemplateLiteral(node) || t.isNumericLiteral(node) || t.isBigIntLiteral(node)) return one('text');
    if (t.isNullLiteral(node) || t.isBooleanLiteral(node) || t.isUnaryExpression(node, { operator: '!' }) || t.isUnaryExpression(node, { operator: 'void' })) return NOTHING;
    if (name === 'undefined') return NOTHING;
    if (t.isConditionalExpression(node)) return either(this.of(node.consequent, scope), this.of(node.alternate, scope));
    if (t.isLogicalExpression(node)) {
      const right = this.of(node.right, scope);
      if (node.operator !== '&&') return either({ ...this.of(node.left, scope), empty: false }, right);
      // what is false, null or undefined shows nothing; a 0 shows
      return either(right, { ...NOTHING, text: this.maybeNumber(node.left) });
    }
    if (t.isArrayExpression(node)) return together(node.elements.map((e) => (e ? this.of(e, scope) : NOTHING)));
    if (t.isCallExpression(node) || t.isOptionalCallExpression(node)) {
      if (/^(?:createElement|cloneElement)$/.test(calledIn(node))) return one('markup');
      const listed = this.list(node, scope);
      if (listed) return listed;
      const made = t.isIdentifier(node.callee) ? this.view.valueOf(node.callee.name, scope) : null;
      if (t.isFunction(made)) {
        const returned = this.returned(made, scope);
        if (!returned.open) return returned;
      }
    }
    if (name !== null) {
      const held = this.view.valueOf(name, scope);
      if (held && (t.isJSXElement(held) || t.isJSXFragment(held) || t.isConditionalExpression(held) || t.isLogicalExpression(held) || t.isStringLiteral(held) || (t.isCallExpression(held) && this.list(held, scope)))) return this.of(held, scope);
    }
    return this.typed(node);
  }

  /** `items.map((item) => <Row/>)` and `Array.from(list, (item) => <Row/>)`: what the function gives, several times. */
  private list(call: t.CallExpression | t.OptionalCallExpression, scope: Scope): Shows | null {
    const { callee } = call;
    if (!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) return null;
    const method = t.isIdentifier(callee.property) ? callee.property.name : '';
    const mapper = method === 'map' || method === 'flatMap' ? call.arguments[t.isIdentifier(callee.object, { name: 'Children' }) || t.isMemberExpression(callee.object) && t.isIdentifier(callee.object.property, { name: 'Children' }) ? 1 : 0] : method === 'from' ? call.arguments[1] : undefined;
    if (!t.isArrowFunctionExpression(mapper) && !t.isFunctionExpression(mapper)) return null;
    return { ...this.returned(mapper, scope), empty: true, many: true };
  }

  /** What a function of this file gives back, as markup. */
  private returned(fn: t.Function, scope: Scope): Shows {
    const values = returnsOf(fn);
    return values.length ? values.map((v) => this.of(v, scope)).reduce(either) : NOTHING;
  }

  /** Whether a condition can be a number, which shows when it is 0. */
  maybeNumber(node: t.Expression): boolean {
    const value = bare(node);
    if (t.isUnaryExpression(value, { operator: '!' }) || t.isBooleanLiteral(value) || t.isStringLiteral(value)) return false;
    if (t.isBinaryExpression(value) && /^(?:[<>=!]=*|in|instanceof)$/.test(value.operator)) return false;
    if (t.isLogicalExpression(value)) return this.maybeNumber(value.left) || this.maybeNumber(value.right);
    return this.view.ctx.oracle.numberKind(this.view.ctx.file, value.loc) !== 'never';
  }

  private typed(node: t.Node): Shows {
    const { element, text, unknown } = this.view.ctx.oracle.elementKind(this.view.ctx.file, node.loc);
    const empty = this.maybeEmpty(node);
    if (unknown || (element && text)) return { ...one('open'), empty };
    if (element) return { ...one('markup'), empty };
    return text ? { ...one('text'), empty } : NOTHING;
  }

  /** Whether a value may be null, undefined or a boolean, by its type. */
  private maybeEmpty(node: t.Node): boolean {
    const type = this.view.ctx.oracle.typeOfExpression(this.view.ctx.file, node.loc);
    if (!type) return true;
    const some = (x: t.TSType): boolean => (t.isTSUnionType(x) ? x.types.some(some) : t.isTSParenthesizedType(x) ? some(x.typeAnnotation) : t.isTSUndefinedKeyword(x) || t.isTSNullKeyword(x) || t.isTSBooleanKeyword(x) || (t.isTSLiteralType(x) && t.isBooleanLiteral(x.literal)));
    return some(type);
  }

  private element(node: t.JSXElement, scope: Scope): Shows {
    const element = this.view.element(node);
    if (!element) return one('markup');
    if (element.tag === null) return this.component(element, scope);
    const kind = tagRule(element.tag)?.kind;
    if (!kind || kind === 'none') return one('block');
    if (kind === 'nothing' || kind === 'cols' || kind === 'col') return NOTHING;
    if (kind === 'break' || kind === 'soft-break') return one('inline');
    if (kind === 'children') return this.children(node, element.scope);
    const facts = this.factsOf(element);
    if (facts.out) return one('block');
    return one(this.level(element, kind, facts));
  }

  /** How an element stands among others: part of the sentence, a box in the line, or a box with a line of its own. */
  private level(element: SourceElement, kind: TagKind, facts: LayoutFacts): Kind {
    const block = facts.outer === 'block' || (facts.full && kind !== 'inline' && kind !== 'link');
    if (kind === 'input') return textOfAttribute(element.node, 'type') === 'hidden' ? 'block' : block ? 'block' : 'control';
    if (kind === 'button' || kind === 'textarea' || kind === 'select') return block ? 'block' : 'control';
    if (kind === 'image' || kind === 'svg' || kind === 'meter') return block ? 'block' : 'atom';
    if (kind === 'video' || kind === 'audio' || kind === 'frame' || kind === 'canvas') return block ? 'block' : 'atom';
    if (kind === 'inline' || kind === 'link' || kind === 'label') {
      if (block) return 'block';
      if (this.canBeText(element)) return 'inline';
      const inside = this.children(element.node, element.scope);
      // a label around its field, a link that is a card
      if (inside.block) return 'block';
      return kind === 'link' || inside.control ? 'control' : 'atom';
    }
    if (facts.outer !== 'inline') return 'block';
    return facts.inner !== 'items' && this.canBeText(element) ? 'inline' : 'atom';
  }

  /** Whether an element can be a Text: its content is words, and nothing about it needs a box. */
  canBeText(element: SourceElement, inSentence = true): boolean {
    const facts = this.factsOf(element);
    if (facts.out || facts.inner === 'items' || facts.drawn || facts.scroll || (inSentence && (facts.spaced || facts.turned || (facts.boxed && MOVED.has(element.node)) || moves(element))) || this.needsTouches(element)) return false;
    const inside = this.children(element.node, element.scope);
    if (isNothing(inside)) return !facts.styled;
    if (inside.open ? isBoxes({ ...inside, atom: false }) : !isWords(inside)) return false;
    return !this.holdsLayer(element.node);
  }

  /** Whether a layer over the app hangs in an element: a phone draws none inside of a Text. */
  private holdsLayer(node: t.JSXElement): boolean {
    let does = false;
    t.traverseFast(node, (inside) => {
      if (does || inside === node || !t.isJSXElement(inside)) return;
      const element = this.view.element(inside);
      const part = element && partOf(this.view, element);
      does = !!part && hangsOver(part, inside);
    });
    return does;
  }

  /**
   * Whether the white space at the ends of its words shows: `<motion.span>{word} </motion.span>` is part of its line on the
   * web, though a phone moves it as a box. An inline block has no space at its ends, and an item of a flex box neither.
   */
  keepsEnds(element: SourceElement): boolean {
    const facts = this.factsOf(element);
    if (facts.boxed || facts.outer === 'block' || !/^(?:phrase|inline|link)$/.test(tagRule(element.tag ?? '')?.kind ?? '') || !(facts.turned || moves(element))) return false;
    const parent = this.view.parentOf(element);
    return !!parent && this.factsOf(parent).inner !== 'items';
  }

  /**
   * Which ends of an element's words are ends of a line, where white space does not show. `<strong>Name: </strong>{name}`
   * in a box keeps the space it ends in: something stands behind it in its line.
   */
  endsOfLine(element: SourceElement): { start: boolean; end: boolean } {
    const ends = { start: true, end: true };
    const parent = this.view.parentOf(element);
    // an inline block is a box of its own, whose lines start and end in it
    if (this.factsOf(element).boxed || (parent && this.factsOf(parent).inner === 'items') || !isInLine(this.of(element.node, element.scope))) return ends;
    const seen = { start: false, end: false };
    const look = (side: 'start' | 'end', among: readonly t.Node[]): void => {
      for (const node of among) {
        if (seen[side]) return;
        const words = t.isJSXText(node) ? jsxText(node.value) : t.isJSXExpressionContainer(node) && t.isStringLiteral(node.expression) ? node.expression.value : null;
        const shows = words === null ? this.of(t.isJSXExpressionContainer(node) ? node.expression : node, element.scope) : null;
        if (words === null ? !shows || isNothing(shows) : !words) continue;
        seen[side] = true;
        ends[side] = words === null ? !shows || !isInLine(shows) : (side === 'start' ? /\s$/ : /^\s/).test(words);
      }
    };
    for (let path: NodePath | null = element.path; path?.parentPath && !(seen.start && seen.end); path = path.parentPath) {
      const around: t.Node = path.parentPath.node;
      // what a list makes stands beside others of its kind
      if (path.isFunction()) for (const side of ['start', 'end'] as const) if (!seen[side]) [seen[side], ends[side]] = [true, false];
      if (!t.isJSXElement(around) && !t.isJSXFragment(around)) continue;
      const at = around.children.indexOf(path.node as t.JSXText);
      look('start', around.children.slice(0, at).reverse());
      look('end', around.children.slice(at + 1));
      if (t.isJSXElement(around)) break;
    }
    return ends;
  }

  /** Touch handlers and gestures work on a box, not on part of a text. */
  needsTouches(element: SourceElement): boolean {
    return element.node.openingElement.attributes.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && /^on(?:Pointer|Touch|Mouse|Drag|Pan|Hover)/.test(a.name.name));
  }

  private component(element: SourceElement, scope: Scope): Shows {
    const { node, name } = element;
    if (attributeOf(node, 'className') && this.factsOf(element).out) return one('block');
    const [first = ''] = name.split('.');
    const last = name.split('.').pop() ?? '';
    if (THROUGH.has(last) || THROUGH.has(name) || last === 'Provider') return this.children(node, element.scope);
    const source = this.view.packageOf(first, scope);
    // Tailwind makes every drawing a block, so an icon has a line of its own unless it says `inline`
    if (lookOf(this.view.ctx.conversion).isIcon(this.view, element)) return one(this.factsOf(element).outer === 'block' ? 'block' : 'atom');
    if (source) return this.part(element) ?? one('markup');
    const fn = this.functionOf(name, scope);
    if (!fn) return one('markup');
    const shown = fn.shown.rendered(fn.node);
    // `<Stack>{children}</Stack>` whose root is its children: they are this element's
    if (shown.open && isNothing({ ...shown, open: false })) return node.children.length ? this.children(node, element.scope) : one('open');
    if (shown.open || (shown.text && isBoxes(shown))) return one('markup');
    // words a component gives back are in a Text of its own (see roots in text.ts)
    if (shown.text || shown.inline) return { ...one('inline'), empty: shown.empty };
    return isNothing(shown) ? NOTHING : { ...shown, many: false };
  }

  /** What a part of a library shows, which is a box of its own on a phone: a button in the line, a title above it. Null for one that says no more than that it is an element. */
  private part(element: SourceElement): Shows | null {
    const part = partOf(this.view, element);
    if (!part) return null;
    if (hangsOver(part, element.node)) return NOTHING;
    if (holdsOnly(part) || isChildItself(this.view, element)) return this.children(element.node, element.scope);
    const kind = tagRule(tagOfPart(this.view, element) ?? '')?.kind;
    if (!kind) return null;
    const { outer, out, full } = this.factsOf(element);
    const isInline = kind === 'button' || kind === 'inline' || kind === 'link' || kind === 'label' ? outer !== 'block' : outer === 'inline';
    if (out || full || !isInline) return one('block');
    // a link among words is some of them
    if (kind === 'link' && this.canBeText(element)) return one('inline');
    return one(kind === 'button' || kind === 'link' ? 'control' : 'atom');
  }

  /** The function behind a component's name, of this file or another one of the conversion. */
  functionOf(name: string, scope: Scope): { node: t.Function; view: FileView; shown: Shown } | null {
    if (name.includes('.')) return null;
    const own = this.view.valueOf(name, scope);
    if (own) {
      const node = componentFunction(own);
      return node ? { node, view: this.view, shown: this } : null;
    }
    const other = this.view.imported(name, scope);
    const node = other ? componentFunction(other.view.topLevel(other.exported)) : null;
    return other && node ? { node, view: other.view, shown: shownIn(other.view) } : null;
  }

  /** What a component of this file renders. */
  rendered(fn: t.Function): Shows {
    const path = this.view.program;
    return this.returned(fn, scopeIn(path.scope, fn, this.view));
  }
}

/** A motion element moves as a box. Inside a sentence a phone would give its words no transform and no opacity of their own. */
const moves = ({ node, name, tag }: SourceElement): boolean =>
  name !== tag && node.openingElement.attributes.some((a) => t.isJSXSpreadAttribute(a) || /^(?:initial|animate|exit|variants|style|while(?:Tap|Focus|InView))$/.test(attributeName(a)));

const readers = new WeakMap<FileView, Shown>();

export function shownIn(view: FileView): Shown {
  let shown = readers.get(view);
  if (!shown) readers.set(view, (shown = new Shown(view)));
  return shown;
}

/** The function of a component: itself, or what `forwardRef`, `memo` or both are given. */
export function componentFunction(node: t.Node | null): t.Function | null {
  if (t.isClass(node)) return node.superClass ? (node.body.body.find((one): one is t.ClassMethod => t.isClassMethod(one, { kind: 'method', static: false }) && t.isIdentifier(one.key, { name: 'render' })) ?? null) : null;
  if (t.isFunction(node)) return node;
  if (!t.isExpression(node)) return null;
  const value = bare(node);
  if (t.isFunction(value)) return value;
  if (!t.isCallExpression(value)) return null;
  const callee = t.isMemberExpression(value.callee) && t.isIdentifier(value.callee.property) ? value.callee.property.name : t.isIdentifier(value.callee) ? value.callee.name : '';
  const [given] = value.arguments;
  return /^(?:forwardRef|memo|observer)$/.test(callee) && t.isExpression(given) ? componentFunction(given) : null;
}

/** The values a function returns, those of functions inside it aside. */
export function returnsOf(fn: t.Function): t.Expression[] {
  if (t.isExpression(fn.body)) return [fn.body];
  const found: t.Expression[] = [];
  const visit = (node: t.Node): void => {
    if (t.isFunction(node) || t.isClass(node)) return;
    if (t.isReturnStatement(node)) {
      if (node.argument) found.push(node.argument);
      return;
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
    }
  };
  visit(fn.body);
  return found;
}

/** The scope inside a function, found by its node. */
function scopeIn(otherwise: Scope, fn: t.Function, view: FileView): Scope {
  let scope = otherwise;
  view.program.traverse({
    Function(path) {
      if (path.node !== fn) return;
      scope = path.scope;
      path.stop();
    },
  });
  return scope;
}
