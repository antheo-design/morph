import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeContext, TextRun } from '../plan.js';
import { call, child, element, not, words } from './build.js';
import { bare, type FileView } from './file.js';
import { lookOf } from '../look/engine.js';
import { isInLine, isNothing, isOnlyText, isSpace, jsxText, type Kind, type Shown, type Shows } from './shows.js';
import { isSilentPart } from './svg.js';
import { stylesAtRun } from './style-at-run.js';
import { tagRule } from './tags.js';

/**
 * Text on a phone stands only in a Text, and a box in a flex row is an item of its own. This puts a Text around the
 * words of a box, one for each sentence: `Hello <b>you</b>, <Icon/> welcome` stays one paragraph, as on the web.
 */

export type Child = t.JSXElement['children'][number];

export interface Place {
  /** the children are items of a flex or grid box: what stands beside each other is not one sentence */
  items: boolean;
  /** white space is kept as written (`<pre>`) */
  pre: boolean;
  /** what they stand in is not known here, as for the fragment that `map` gives: a space between them is taken for one that shows */
  isLoose?: boolean;
}

/** One child, with what it shows. `text` holds the words of a literal. */
interface Piece {
  child: Child;
  shows: Shows;
  text: string | null;
}

/** Everything in a box stands in one line of boxes: the box itself is laid out as that line, with spaces between them or not. */
export type Line = false | 'close' | 'spaced';

/** The children of a box in one line, of which at least one is a box itself. */
const isLineOfBoxes = (shown: readonly Piece[]): boolean => {
  const has = (kind: Kind): boolean => shown.some((p) => (p.text === null || !isSpace(p.text)) && p.shows[kind]);
  const [only] = shown;
  // a list is several boxes, though one expression makes it
  const several = shown.length > 1 || (only?.shows.many === true && (has('atom') || has('control')));
  return several && !has('open') && (has('control') || !(has('text') || has('inline')));
};

const isSpaced = (pieces: readonly Piece[]): boolean => pieces.some((p) => p.text !== null && (isSpace(p.text) || /^ | $/.test(p.text)));

export class Arranger {
  constructor(
    private readonly view: FileView,
    private readonly shown: Shown,
    private readonly runs: (run: TextRun) => void,
  ) {}

  private get ctx(): NativeContext {
    return this.view.ctx;
  }

  /** Whether a box is one line of boxes. Reads the children only, so that the look pass can ask before anything is written. */
  lineIn(children: readonly Child[], scope: Scope, pre: boolean): Line {
    const all = this.pieces(children, scope, pre).filter((p) => p.text !== null || !isNothing(p.shows));
    const pieces = inner(pre ? all : trimmed(all));
    const [only] = pieces;
    if (pieces.length === 1 && only && this.isLoneBox(only.child)) return 'close';
    if (!pieces.every((p) => p.text !== null || isInLine(p.shows)) || !isLineOfBoxes(pieces)) return false;
    return isSpaced(pieces) ? 'spaced' : 'close';
  }

  /** The children of a box, every word in a Text. `isLine`: the box around them is laid out as their line already. */
  inBox(children: readonly Child[], scope: Scope, place: Place, isLine = false): Child[] {
    const pieces = this.pieces(children, scope, place.pre);
    const out: Child[] = [];
    let run: Piece[] = [];
    // what draws nothing in its place (a layer, a component that only listens) does not break a line, and stands behind it
    let unseen: Piece[] = [];
    // a space between boxes shows where they stand in a line; between items, or boxes with a line of their own, it does not
    const hasSpaces = (!place.items || place.isLoose === true) && pieces.every((p) => p.text !== null || isNothing(p.shows) || isInLine(p.shows));
    const end = (): void => {
      if (place.isLoose && hasSpaces && run.every((p) => p.text !== null && isSpace(p.text))) out.push(this.text([words(' ')]));
      else out.push(...this.sentence(place.pre ? run : trimmed(run), scope, place, isLine));
      out.push(...unseen.map((piece) => piece.child));
      run = [];
      unseen = [];
    };
    for (const piece of pieces) {
      const joins = place.items ? this.isPlainText(piece) : isInLine(piece.shows) || piece.text !== null;
      if (joins) {
        run.push(piece);
        continue;
      }
      if (isNothing(piece.shows) && run.length) {
        unseen.push(piece);
        continue;
      }
      if (run.length) end();
      out.push(this.alone(piece, scope, hasSpaces, place.items && !place.isLoose));
    }
    if (run.length) end();
    return out;
  }

  /**
   * The children of a Text: they are words already; line breaks become characters. `ends` says which of its ends are ends
   * of a line, where white space does not show. `keepsEnds`: it stands in a line as a
   * box, and the space at its ends shows. A phone leaves plain space at the end of a text out of its width.
   */
  inText(children: readonly Child[], scope: Scope, pre: boolean, ends: { start: boolean; end: boolean }, keepsEnds = false): Child[] {
    const pieces = this.pieces(children, scope, pre);
    if (keepsEnds && !pre) return pieces.map((p, i) => (p.text === null ? p.child : words(p.text.replace(i === 0 ? /^ +/ : /^\b$/, '\u00a0').replace(i === pieces.length - 1 ? / +$/ : /^\b$/, '\u00a0'))));
    return (pre ? pieces : trimmed(pieces, ends)).map((p) => (p.text === null ? p.child : words(p.text)));
  }

  /**
   * The children of a component, which puts text into a Text itself: only words beside a paragraph need one here, or the
   * component would take both for one sentence.
   */
  inComponent(children: readonly Child[], scope: Scope, items = false, around: t.JSXElement | null = null): Child[] {
    // white space between the items of a flex box is not there
    const pieces = this.pieces(children, scope, false).filter((p, i, all) => !items || p.text === null || !isSpace(p.text) || this.isPlainText(all[i - 1]) || this.isPlainText(all[i + 1]));
    const mixed = pieces.some((p) => (p.text === null ? p.shows.open || isOnlyText(p.shows) : !isSpace(p.text))) && pieces.some((p) => p.shows.block);
    if (mixed) return this.inBox(children, scope, { items: false, pre: false });
    const out: Child[] = [];
    let boxes: Piece[] = [];
    const side = items || !around ? null : lookOf(this.ctx.conversion).lineSideIn(this.ctx, around);
    const isBox = (piece: Piece | undefined): boolean => !!piece && piece.text === null && (piece.shows.atom || piece.shows.control) && !piece.shows.text && !piece.shows.inline && !piece.shows.open && !piece.shows.markup && !piece.shows.block;
    const isWord = (piece: Piece | undefined): boolean => !!piece && !isBox(piece) && !piece.shows.block && !piece.shows.markup && !isNothing(piece.shows) && !(piece.text !== null && isSpace(piece.text));
    const end = (): void => {
      const [only] = boxes;
      const line = (list: Child[], spaced: boolean): t.JSXElement => this.lineAround(list, spaced, side ?? 'start');
      if (boxes.length > 1) out.push(line(boxes.filter((p) => p.text === null).map((p) => p.child), isSpaced(boxes)));
      else if (only) out.push(t.isJSXElement(only.child) ? line([only.child], false) : this.inBranches(only, isBox, (one) => line([one], false)).child);
      boxes = [];
    };
    for (const [i, piece] of pieces.entries()) {
      const isSpaceBetween = boxes.length > 0 && piece.text !== null && isSpace(piece.text) && isBox(pieces[i + 1]);
      // beside words it is part of what they say
      if (side && ((isBox(piece) && !isWord(pieces[i - 1]) && !isWord(pieces[i + 1])) || isSpaceBetween)) {
        boxes.push(piece);
        continue;
      }
      end();
      out.push(piece.text === null ? piece.child : words(piece.text));
    }
    end();
    return out;
  }

  /** What a component returns, or a prop is given: it may stand anywhere, so words get a Text of their own. */
  root(value: t.Expression, scope: Scope): t.Expression {
    const node = bare(value);
    if (t.isJSXElement(node)) return value;
    if (t.isJSXFragment(node)) {
      const shows = this.shown.children(node, scope);
      const isLoose = !lookOf(this.ctx.conversion).holdsItems(node);
      const children = this.inBox(node.children, scope, { items: !isLoose || !isOnlyText(shows), pre: false, isLoose });
      const [only] = children;
      // a fragment around one Text is that Text
      if (children.length === 1 && t.isJSXElement(only)) return only;
      node.children = children;
      return value;
    }
    const shows = this.shown.of(node, scope);
    if (!shows.text && !shows.open) return value;
    return this.leaves(value, scope);
  }

  /**
   * The children of a part of an SVG. Words draw nothing there in a browser; on a phone they stop the app, so what may be
   * words is left out: the 0 of `count && <path/>`, a string among `children`.
   */
  inDrawing(children: readonly Child[], scope: Scope): Child[] {
    return children.flatMap((node): Child[] => {
      if (t.isJSXText(node)) return isSpace(node.value) ? [node] : [];
      if (t.isJSXFragment(node)) node.children = this.inDrawing(node.children, scope);
      if (!t.isJSXExpressionContainer(node) || t.isJSXEmptyExpression(node.expression)) return [node];
      const shape = this.shape(node.expression, scope);
      return shape ? [child(shape)] : [];
    });
  }

  /** An expression without the words it may stand for; null when it is only those. */
  private shape(value: t.Expression, scope: Scope): t.Expression | null {
    const node = bare(value);
    if (t.isJSXElement(node)) return value;
    if (t.isJSXFragment(node)) {
      node.children = this.inDrawing(node.children, scope);
      return value;
    }
    if (t.isConditionalExpression(node)) {
      node.consequent = this.shape(node.consequent, scope) ?? t.nullLiteral();
      node.alternate = this.shape(node.alternate, scope) ?? t.nullLiteral();
      return node;
    }
    if (t.isLogicalExpression(node, { operator: '&&' })) {
      const right = this.shape(node.right, scope);
      if (!right) return null;
      node.right = right;
      const { text, open } = this.shown.of(node.left, scope);
      if (text || open || this.shown.maybeNumber(node.left)) node.left = not(not(node.left));
      return node;
    }
    const shows = this.shown.of(node, scope);
    if (isNothing(shows)) return value;
    if (isOnlyText(shows)) return null;
    return shows.text || shows.open ? call(this.ctx.helper('element-svg', 'drawn'), value) : value;
  }

  /**
   * The stops of a gradient. react-native-svg reads them itself, without rendering: it needs them as a list of elements
   * and stops the app at a `false` or a fragment among them.
   */
  stops(children: readonly Child[], scope: Scope): Child[] {
    const drawn = this.inDrawing(children, scope).filter((c) => !t.isJSXText(c));
    const list = drawn.length > 1 && drawn.every((c) => t.isJSXElement(c));
    if (!drawn.length || list) return drawn;
    const [only] = drawn;
    const value = drawn.length > 1 || !only ? null : t.isJSXExpressionContainer(only) ? only.expression : only;
    if (value && isListOfElements(value)) return drawn;
    const made = value && t.isExpression(value) ? value : t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), drawn);
    return [t.jsxExpressionContainer(call(this.ctx.helper('element-svg', 'stops'), made))];
  }

  /** The children as pieces: white space folded as JSX does, `<br>` as a line break, what shows nothing left out. */
  private pieces(children: readonly Child[], scope: Scope, pre: boolean): Piece[] {
    const out: Piece[] = [];
    // what stands in the place of a line break while that is hidden: the space around it, if there was one
    let unbroken: t.StringLiteral | null = null;
    const text = (value: string, node: Child): void => {
      const last = out[out.length - 1];
      let folded = pre ? value : value.replace(/[ \t\n\r]+/g, ' ');
      if (unbroken && !pre && folded.startsWith(' ')) {
        unbroken.value = ' ';
        folded = folded.slice(1);
      }
      unbroken = null;
      if (!folded) return;
      // two spaces that nothing stands between any more are one
      if (!pre && last?.text?.endsWith(' ') && folded.startsWith(' ')) folded = folded.slice(1);
      // `{'a'} b` reads as one string
      if (last && last.text !== null && last.text !== '\n') last.text += folded;
      else out.push({ child: node, shows: { ...this.shown.of(t.stringLiteral('x'), scope) }, text: folded });
    };
    for (const node of children) {
      if (t.isJSXText(node)) {
        text(jsxText(node.value), node);
        continue;
      }
      if (t.isJSXExpressionContainer(node) && t.isStringLiteral(node.expression)) {
        text(node.expression.value, node);
        continue;
      }
      const source = t.isJSXElement(node) ? this.view.element(node) : null;
      const kind = source?.tag ? tagRule(source.tag)?.kind : undefined;
      if (kind === 'break' || kind === 'soft-break') {
        const last = out[out.length - 1];
        const hidden = source && this.ctx.plan(source.node).hidden;
        if (hidden === true) continue;
        const isSpaced = !!last?.text?.endsWith(' ');
        if (last?.text) last.text = last.text.replace(/ $/, '');
        if (hidden && kind === 'break') {
          unbroken = t.stringLiteral(isSpaced ? ' ' : '');
          out.push({ child: t.jsxExpressionContainer(t.conditionalExpression(hidden, unbroken, t.stringLiteral('\n'))), shows: this.shown.of(t.stringLiteral('x'), scope), text: null });
          continue;
        }
        out.push({ child: node, shows: this.shown.of(t.stringLiteral('x'), scope), text: kind === 'break' ? '\n' : '\u200b' });
        continue;
      }
      if (source && stylesAtRun(this.ctx).has(source.node)) {
        out.push({ child: node, shows: this.shown.of(node, scope), text: null });
        continue;
      }
      if (kind === 'nothing' || (source?.tag && isSilentPart(source.tag) && !tagRule(source.tag))) continue;
      if (t.isJSXFragment(node) || (kind === 'children' && t.isJSXElement(node))) {
        out.push(...this.pieces(node.children, scope, pre));
        continue;
      }
      out.push({ child: node, shows: this.shown.of(node, scope), text: null });
    }
    // a space after a line break is not there
    for (const [i, piece] of out.entries()) if (i && out[i - 1]?.text === '\n' && piece.text && piece.text !== '\n' && !pre) piece.text = piece.text.replace(/^ /, '');
    return out.filter((p) => p.text !== '');
  }

  private isPlainText(piece: Piece | undefined): boolean {
    if (!piece) return false;
    return piece.text !== null || (isOnlyText(piece.shows) && !piece.shows.inline);
  }

  /** Children that stand in one line, as what shows them so. */
  private sentence(run: Piece[], scope: Scope, place: Place, isLine: boolean): Child[] {
    const pieces = inner(run);
    const [only] = pieces;
    if (!only) return [];
    if (isLineOfBoxes(pieces)) return this.boxes(pieces, scope, isLine);
    if (pieces.length === 1 && only.text === null) {
      if (!isLine && !place.items && !isWordsIn(only) && this.isLoneBox(only.child)) return this.boxes(pieces, scope, false);
      const isLone = (piece: Piece): boolean => this.isLoneBox(piece.child);
      return [this.alone(isLine || place.items ? only : this.inBranches(only, isLone, (one) => this.lineAround([one], false)), scope, true, place.items && !place.isLoose)];
    }
    return [pieces.some((p) => p.shows.open) ? this.content(pieces.map(asChild), place.items) : this.text(pieces.map(asChild))];
  }

  /** Whether a child is a component that is a box in a line and cannot say itself where it stands in this one. */
  private isLoneBox(node: t.Node): boolean {
    const element = t.isJSXElement(node) ? this.view.element(node) : null;
    return !!element && element.tag === null && lookOf(this.ctx.conversion).standsByLine(this.ctx, element.node);
  }

  /** `{open && <Badge/>}`: the line is there only while the box is. */
  private inBranches(piece: Piece, isMeant: (piece: Piece) => boolean, made: (element: t.JSXElement) => t.JSXElement): Piece {
    if (!t.isJSXExpressionContainer(piece.child) || !t.isExpression(piece.child.expression)) return piece;
    const visit = (value: t.Expression): t.Expression => {
      const node = bare(value);
      if (t.isLogicalExpression(node, { operator: '&&' })) node.right = visit(node.right);
      else if (t.isConditionalExpression(node)) [node.consequent, node.alternate] = [visit(node.consequent), visit(node.alternate)];
      else if (t.isJSXElement(node) && isMeant({ ...piece, child: node })) return made(node);
      return value;
    };
    piece.child.expression = visit(piece.child.expression);
    return piece;
  }

  /** Boxes in a line, with the words between them each in a Text. When the box around them is their line, they stand in it as they are. */
  private boxes(pieces: Piece[], scope: Scope, isLine: boolean): Child[] {
    const out: Child[] = [];
    let words: Piece[] = [];
    const end = (): void => {
      const kept = trimmed(words);
      words = [];
      if (kept.length) out.push(...this.sentence(kept, scope, { items: false, pre: false }, false));
    };
    for (const piece of pieces) {
      if (isWordsIn(piece)) {
        words.push(piece);
        continue;
      }
      end();
      out.push(this.alone(piece, scope));
    }
    end();
    return isLine ? out : [this.lineAround(out, isSpaced(pieces))];
  }

  /** `side`: for a line in a component, whose own box says where it stands; the look pass styles the others. */
  private lineAround(out: Child[], spaced: boolean, side: 'start' | 'center' | 'end' | null = null): t.JSXElement {
    const { use } = this.ctx;
    const style = ['flexDirection: row', 'flexWrap: wrap', 'alignItems: center'].map((x) => x.split(': ')).map(([k = '', v = '']) => t.objectProperty(t.identifier(k), t.stringLiteral(v)));
    // the space between two inline boxes is a space of the font, about a quarter of its size
    if (side === 'center' || side === 'end') style.push(t.objectProperty(t.identifier('justifyContent'), t.stringLiteral(side === 'end' ? 'flex-end' : 'center')));
    if (spaced) style.push(t.objectProperty(t.identifier('columnGap'), t.numericLiteral(4)));
    const made = element(use('react-native', 'View'), [t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(t.objectExpression(style)))], out);
    if (side === null) this.runs({ kind: 'line', element: made });
    return made;
  }

  /** A child with nothing beside it in its line. `hasSpaces`: a space between boxes shows, as it does where they stand in a line. */
  private alone(piece: Piece, scope: Scope, hasSpaces = true, items = false): Child {
    const { child: node, shows, text } = piece;
    if (text !== null) return isSpace(text) ? t.jsxExpressionContainer(t.jsxEmptyExpression()) : this.text([words(text)]);
    if (t.isJSXFragment(node)) {
      const made = this.root(node, scope);
      return child(made);
    }
    if (!t.isJSXExpressionContainer(node) || t.isJSXEmptyExpression(node.expression)) return node;
    node.expression = this.spaces(node.expression, hasSpaces);
    // `{tags.map((tag) => <span>{tag} </span>)}` is one line of words: by themselves in a box they would stand under each other
    if (!items && shows.many && isOnlyText(shows)) return this.text([node]);
    if (!shows.text && !shows.open) return node;
    if (shows.open) return this.content([node], items);
    // words that are always there, and nothing else: `{open ? 'Hide' : 'Show'}`
    if (!shows.empty && isOnlyText(shows)) return this.text([node]);
    if (shows.many && isOnlyText(shows)) return this.text([node]);
    return child(this.leaves(node.expression, scope));
  }

  /** `{i > 0 && ' '}`: a space by itself is a text for a phone, which stops at one outside of a Text. */
  private spaces(value: t.Expression, isShown: boolean): t.Expression {
    const node = bare(value);
    if (t.isStringLiteral(node) && node.value && isSpace(node.value)) return isShown ? this.text([words(' ')]) : t.nullLiteral();
    if (t.isConditionalExpression(node)) {
      node.consequent = this.spaces(node.consequent, isShown);
      node.alternate = this.spaces(node.alternate, isShown);
    } else if (t.isLogicalExpression(node)) node.right = this.spaces(node.right, isShown);
    else if (t.isJSXFragment(node)) {
      // `{on && <>{' '}<Button /></>}`
      node.children = node.children.flatMap((one): Child[] => {
        if (t.isJSXText(one)) return jsxText(one.value) && isSpace(jsxText(one.value)) ? (isShown ? [this.text([words(' ')])] : []) : [one];
        if (t.isJSXExpressionContainer(one) && !t.isJSXEmptyExpression(one.expression)) one.expression = this.spaces(one.expression, isShown);
        return [t.isJSXExpressionContainer(one) && t.isJSXElement(one.expression) ? one.expression : one];
      });
    }
    return value;
  }

  /**
   * An expression whose words are only in some of its branches: each gets its own Text there, so that nothing empty is
   * left where it shows nothing. A 0 before `&&` shows as it does on the web.
   */
  private leaves(value: t.Expression, scope: Scope): t.Expression {
    const node = bare(value);
    if (t.isConditionalExpression(node)) {
      node.consequent = this.leaves(node.consequent, scope);
      node.alternate = this.leaves(node.alternate, scope);
      return node;
    }
    if (t.isLogicalExpression(node, { operator: '&&' })) {
      const right = this.leaves(node.right, scope);
      node.right = right;
      return this.shown.maybeNumber(node.left) ? this.zero(node, scope) : node;
    }
    if (t.isJSXFragment(node) || t.isJSXElement(node)) return this.root(node, scope);
    const shows = this.shown.of(node, scope);
    if (shows.open) return this.content([child(node)], false);
    if (!shows.text) return value;
    // `items.map((item) => item.name)`, or markup among it
    if (!isOnlyText(shows)) return t.isLogicalExpression(node) ? this.sides(node, scope) : this.content([child(node)], false);
    const literal = t.isStringLiteral(node) ? words(node.value) : null;
    if (literal || !shows.empty) return this.text([literal ?? child(node)]);
    if (t.isLogicalExpression(node) || !isCheap(node)) return this.guarded(node);
    return t.conditionalExpression(t.cloneNode(node), this.text([child(node)]), t.nullLiteral());
  }

  /** `count && <Badge/>` shows a 0 on the web; on a phone a number outside of a Text stops the app. */
  private zero(node: t.LogicalExpression, scope: Scope): t.Expression {
    const { left, right } = node;
    if (this.isAlwaysNumber(bare(left))) return t.conditionalExpression(left, right, this.text([child(t.cloneNode(left))]));
    if (!this.shown.of(left, scope).open) return t.conditionalExpression(left, right, t.logicalExpression('&&', t.binaryExpression('===', t.cloneNode(left), t.numericLiteral(0)), this.text([words('0')])));
    // `{children && …}`: whether there are any is what it asks
    node.left = t.unaryExpression('!', t.unaryExpression('!', left));
    return node;
  }

  /** A Text with nothing in it is still a line high, so a number that may be missing is not one. */
  private isAlwaysNumber({ loc }: t.Expression): boolean {
    const { oracle, file } = this.ctx;
    const type = oracle.numberKind(file, loc) === 'number' ? oracle.typeOfExpression(file, loc) : null;
    return !!type && !(t.isTSUnionType(type) ? type.types : [type]).some((one) => t.isTSUndefinedKeyword(one) || t.isTSNullKeyword(one));
  }

  /** `label ?? <Default/>`: each side by itself. */
  private sides(node: t.LogicalExpression, scope: Scope): t.Expression {
    return t.conditionalExpression(node.operator === '??' ? t.binaryExpression('!=', t.cloneNode(node.left), t.nullLiteral()) : t.cloneNode(node.left), this.leaves(node.left, scope), this.leaves(node.right, scope));
  }

  /** A value that costs something to ask for twice: the helper looks at it once. */
  private guarded(node: t.Expression): t.Expression {
    return this.content([child(node)], false);
  }

  private text(children: Child[]): t.JSXElement {
    const made = element(this.ctx.use('react-native', 'Text'), [], children);
    this.runs({ kind: 'text', element: made });
    return made;
  }

  private content(children: Child[], items: boolean): t.JSXElement {
    const made = element(this.ctx.helper('text-content', 'Content'), items && (children.length > 1 || children.some(isGiven)) ? [t.jsxAttribute(t.jsxIdentifier('row'))] : [], children);
    this.runs({ kind: 'content', element: made });
    return made;
  }
}

/** `{children}`: it may be words and elements side by side. */
function isGiven(child: Child): boolean {
  const value = t.isJSXExpressionContainer(child) ? child.expression : null;
  const name = t.isMemberExpression(value) && !value.computed ? value.property : value;
  return t.isIdentifier(name, { name: 'children' });
}

/** `stops.map((stop) => <stop … />)`: an element for each. */
function isListOfElements(node: t.Node): boolean {
  if (!t.isCallExpression(node) || !t.isMemberExpression(node.callee) || !t.isIdentifier(node.callee.property, { name: 'map' })) return false;
  const [each] = node.arguments;
  return t.isArrowFunctionExpression(each) && t.isExpression(each.body) && t.isJSXElement(bare(each.body));
}

const asChild = (p: Piece): Child => (p.text === null ? p.child : p.text === '\n' ? t.jsxExpressionContainer(t.stringLiteral('\n')) : words(p.text));

/** Without the white space before the first and after the last. */
/** Whether a piece is words, whatever happens. */
const isWordsIn = (piece: Piece): boolean => piece.text !== null || (isOnlyText(piece.shows) && !piece.shows.empty);

const inner = (run: readonly Piece[]): Piece[] => run.filter((p, i) => p.text === null || !isSpace(p.text) || p.text === '\n' || (i > 0 && i < run.length - 1));

/** White space at the ends of a line does not show; neither does a line break after its last word. */
function trimmed(run: readonly Piece[], ends = { start: true, end: true }): Piece[] {
  const out = run.map((p) => ({ ...p }));
  for (const at of [0, -1] as const) {
    if (!(at === 0 ? ends.start : ends.end)) continue;
    for (;;) {
      const piece = out.at(at);
      if (!piece || piece.text === null) break;
      piece.text = at === 0 ? piece.text.replace(/^ +/, '') : piece.text.replace(/ +$/, '');
      if (piece.text && !(at === -1 && piece.text === '\n')) break;
      if (at === 0) out.shift();
      else out.pop();
    }
  }
  return out;
}

/** An expression that can be asked for twice: a name or a path of names. */
function isCheap(node: t.Expression): boolean {
  if (t.isIdentifier(node)) return true;
  return (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && !node.computed && t.isExpression(node.object) && isCheap(node.object);
}
