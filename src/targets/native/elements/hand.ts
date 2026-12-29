import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeContext, NativeConversion } from '../plan.js';
import { UNITLESS } from '../../../ir/style.js';
import { directWrite, tellsEach } from '../motion/writes.js';
import { MEANS_NOTHING } from '../motion/written.js';
import { ARIA } from './access.js';
import { behind } from './behind.js';
import { attributeOf, bare, valueOfAttribute, viewOf, type FileView, type SourceElement } from './file.js';
import { foundBy } from './found.js';
import { forgetNames, reached } from './reach.js';
import { functionCalled, heldBy, placeOf } from '../look/read/place.js';
import { isStyled, namesAsked } from './known.js';
import { answer, askersOf, isNumbered, type Asker } from './numbered.js';
import { dataName, elementOf, kindOfTag, memberName, objectOf } from './nodes.js';
import { HOLE, textsOf } from './selectors.js';
import { isOfMouse } from './settle.js';
import { isSvgPart, SVG_TAGS } from './svg.js';
import { isStatement } from './words.js';

/**
 * What code writes to an element that a view cannot be told by itself: a variable (`el.style.setProperty('--x', …)`) or an
 * attribute (`el.dataset.open = 'true'`) that styles hang on, `visibility`, `scale`, a value taken back with `''`. The
 * texts that are written are known here up to the numbers in them, so they are put into the element's own `style` and
 * attributes, each under the condition that it was written last (native-runtime/element-hand.ts). The look pass then works
 * out every style that hangs on them, as for any other style that changes while the app runs.
 */

/** A text with a hole for each number; null for an attribute that is taken away. */
type Shape = string | null;

/** What one write says: a shape with its numbers, no more than what the component says itself, a text nothing is known of (of a variable), or one of two. */
type Value = { shape: Shape; numbers: t.Expression[] } | 'back' | { free: t.Expression; isAttribute?: true } | { test: t.Expression; yes: Value; no: Value } | { given: t.Expression; texts: string[] };

interface Says {
  /** by the names in JSX: more than one where code goes through a list of them */
  names: readonly string[];
  /** the name as code, where it is not written out */
  code: t.Expression | null;
  isStyle: boolean;
  /** null when it cannot be read here */
  value: Value | null;
}

interface Write {
  view: FileView;
  path: NodePath;
  /** the element it writes to */
  of: t.Expression;
  /** the elements it can be, of any file; null when that is not known */
  elements: readonly SourceElement[] | null;
  /** what it writes */
  says: Says[];
  /** the view can be told this by itself, without a render (motion/writes.ts) */
  isDirect: boolean;
}

/** Styles whose whole text is read while the app runs (native-runtime/skin-shape.tsx, look-css.ts). */
const READ_THERE = /^(?:clipPath|filter|backgroundImage|backgroundPosition|backgroundSize|maskImage)$/;

/** Styles that work on each other: written by hand in part, they are all written by hand. */
const groupOf = (name: string): string => (/^(?:transform|translate|scale|rotate)$/.test(name) ? 'transform' : /^(?:opacity|visibility)$/.test(name) ? 'opacity' : name);

const camel = (property: string): string => (property.startsWith('--') ? property : property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()));

/** What asks for a style that code has written: `box.style.getPropertyValue('--left')`. */
interface Read {
  view: FileView;
  path: NodePath;
  of: t.Expression;
  elements: readonly SourceElement[] | null;
  name: string;
}

const WRITES = /\.style\b|\.dataset\b|\.(?:set|remove|toggle)Attribute\b/;

/** Takes over the writes of a conversion: a hook in one file writes to the elements of another. Runs before any pass has looked at the styles. */
export function takeHands(conversion: NativeConversion): void {
  const readers = [...conversion.files.values()].filter(({ code }) => WRITES.test(code)).map((ctx) => new Reader(viewOf(ctx)));
  const writes = readers.flatMap((reader) => reader.read());
  const reads = readers.flatMap((reader) => reader.reads);
  // of what nobody writes the component itself has the last word (known.ts)
  const isWritten = (name: string): boolean => writes.some(({ says }) => says.some(({ names }) => names.includes(name)));
  const isRefused = new Set<string>();
  const keysOf = (write: Write): string[] => (write.elements ?? []).flatMap((e) => write.says.flatMap(({ names }) => names.map((name) => `${e.view.ctx.rel} ${e.node.start} ${groupOf(name)}`)));
  const isAnswered = ({ elements, says }: Write): boolean => says.every(({ names }) => !names.some(isNumbered) || (elements?.length === 1 && names.every((name) => elements.every((element) => askersOf(element, name)))));
  const canTake = (write: Write): boolean => !!write.elements?.length && write.says.every(({ value }) => value !== null) && write.elements.every(canHold) && isAnswered(write);
  for (const write of writes) if (!canTake(write)) for (const key of keysOf(write)) isRefused.add(key);
  // one that writes to two elements goes only when both do
  for (let before = -1; before < isRefused.size; ) {
    before = isRefused.size;
    for (const write of writes) if (keysOf(write).some((key) => isRefused.has(key))) for (const key of keysOf(write)) isRefused.add(key);
  }
  const taken = writes.filter((write) => canTake(write) && !keysOf(write).some((key) => isRefused.has(key)));
  // what the view can be told by itself is told so, when that is all that is written
  const needsHand = new Set(taken.filter((write) => !write.isDirect).flatMap(keysOf));
  const byHand = taken.filter((write) => keysOf(write).some((key) => needsHand.has(key)));
  const held = new Set(byHand.flatMap(keysOf));
  const canRead = ({ elements, name }: Read): boolean => {
    if (!elements?.length || !elements.every(canHold)) return false;
    const keys = elements.map((e) => `${e.view.ctx.rel} ${e.node.start} ${groupOf(name)}`);
    if (keys.some((key) => isRefused.has(key)) || (isWritten(name) && !name.startsWith('--') && !keys.some((key) => held.has(key)))) return false;
    // what the component says itself and nobody writes is known without a hand (known.ts)
    return elements.every(({ node }) => canAsk(node)) && (isWritten(name) || !elements.every(({ node }) => saysIn(node, name) === 'here'));
  };
  const answered = reads.filter(canRead);
  if (byHand.length || answered.length) new Hands(conversion).take(byHand, answered);
  forgetNames(conversion);
}

/** Whether an element can take what is written. One that a function inside the component makes, a row of a list among them, has a hand of its own each time it is made (hand-place.ts). */
function canHold(element: SourceElement): boolean {
  const { tag, path, name, view } = element;
  if (tag === null || name.includes('.') || (tag !== 'svg' && SVG_TAGS.has(tag)) || isSvgPart(view, element)) return false;
  // a ref it was given by others gets the element as well
  return path.getFunctionParent() !== null;
}

/** An element whose view shows what it is told at once: a control has parts of its own, and a transition takes its time. */
function isPlain({ node, tag, view }: SourceElement): boolean {
  if (/^(?:input|textarea|select|button)$/.test(tag ?? '')) return false;
  const words = new Set<string>();
  let isEased = false;
  let isPlaced = false;
  for (const name of ['className', 'style']) {
    const given = attributeOf(node, name);
    if (given) t.traverseFast(given, (n) => {
      const text = t.isStringLiteral(n) ? n.value : t.isTemplateElement(n) ? n.value.raw : t.isIdentifier(n) ? n.name : '';
      isEased ||= /\btransition/.test(text);
      // a phone has one place for these and for a transform that is written over them
      isPlaced ||= /(?:^|[\s:])-?(?:translate|rotate|scale)-/.test(text) || (t.isIdentifier(n) && /^(?:translate|rotate|scale)$/.test(text));
      for (const word of text.split(/\s+/)) if (/^[\w-]+$/.test(word)) words.add(word);
    });
  }
  return !isEased && !isPlaced && !view.ctx.conversion.css.some(({ code }) => [...code.matchAll(/([^{}]+)\{([^{}]*\btransition[^{}]*)\}/g)].some(([, selector = '']) => [...selector.matchAll(/\.([\w-]+)/g)].some(([, name = '']) => words.has(name))));
}

/** The `const box = useRef(null)` of the same component that an element is given as its ref. */
function refOf(ref: t.JSXAttribute, path: NodePath): Binding | null {
  const name = bare(valueOfAttribute(ref));
  const binding = t.isIdentifier(name) ? path.scope.getBinding(name.name) : undefined;
  if (!binding?.constant || !binding.path.isVariableDeclarator() || binding.path.getFunctionParent() !== path.getFunctionParent()) return null;
  const { init } = binding.path.node;
  return t.isCallExpression(init) && (t.isIdentifier(init.callee) ? init.callee.name : memberName(init.callee)) === 'useRef' ? binding : null;
}

/** Finds the writes of a file and reads what each says. */
class Reader {
  private readonly writes: Write[] = [];
  readonly reads: Read[] = [];
  private readonly asked: ReadonlySet<string>;

  constructor(private readonly view: FileView, private readonly reading = new Set<t.Node>()) {
    this.asked = namesAsked(view.ctx.conversion);
  }

  read(): Write[] {
    this.view.program.traverse({
      AssignmentExpression: (path) => {
        const { left, right, operator } = path.node;
        const name = memberName(left);
        const holder = name !== null && operator === '=' ? objectOf(left) : null;
        const kind = holder && memberName(holder);
        const of = kind === 'style' || kind === 'dataset' ? objectOf(holder) : null;
        if (!of || name === null || name === 'cssText' || (kind === 'style' && MEANS_NOTHING.test(name))) return;
        if (kind === 'style') this.add(path, of, [this.style([name], null, right, path)]);
        else this.attribute(path, of, [dataName(name)], null, this.word(right, path));
      },
      'CallExpression|OptionalCallExpression': (path: NodePath) => {
        const { node } = path;
        if (!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) return;
        const method = memberName(node.callee);
        const holder = objectOf(node.callee);
        const [first, second] = node.arguments;
        if (!holder || method === null) return;
        const name = t.isExpression(first) ? bare(first) : null;
        if (method === 'assign' && t.isIdentifier(holder, { name: 'Object' }) && name && memberName(name) === 'style' && t.isObjectExpression(second) && node.arguments.length === 2) return this.assign(path, name, second);
        const known = name && this.names(name, path);
        if (!t.isExpression(first)) return;
        if (!known) return void (name && memberName(holder) === 'style' && /^(?:set|remove)Property$/.test(method) && this.numbered(path, holder, name, method === 'setProperty' ? second : null));
        const code = t.isStringLiteral(name) ? null : first;
        if (memberName(holder) === 'style' && method === 'getPropertyValue') {
          const of = objectOf(holder);
          const [only, more] = known;
          if (of && only !== undefined && more === undefined) this.reads.push({ view: this.view, path, of, elements: this.elements(of, path), name: camel(only) });
        } else if (memberName(holder) === 'style' && /^(?:set|remove)Property$/.test(method)) {
          const of = objectOf(holder);
          const styles = known.map(camel).filter((one) => !MEANS_NOTHING.test(one));
          if (of && styles.length) this.add(path, of, [method === 'removeProperty' ? { names: styles, code, isStyle: true, value: 'back' } : this.style(styles, code, second, path)]);
        } else if (!/^(?:set|remove|toggle)Attribute$/.test(method)) return;
        else {
          const names = known.map((one) => one.toLowerCase());
          if (method === 'setAttribute') this.attribute(path, holder, names, code, names.every((one) => ARIA.has(one)) ? this.aria(names, second, path) : this.word(second, path));
          else if (method === 'removeAttribute') this.attribute(path, holder, names, code, NONE);
          else this.attribute(path, holder, names, code, t.isExpression(second) ? { test: second, yes: { shape: '', numbers: [] }, no: NONE } : null);
        }
      },
      UnaryExpression: (path) => {
        const name = path.node.operator === 'delete' ? memberName(path.node.argument) : null;
        const holder = name === null ? null : objectOf(path.node.argument);
        const of = holder && memberName(holder) === 'dataset' ? objectOf(holder) : null;
        if (of && name !== null) this.attribute(path, of, [dataName(name)], null, NONE);
      },
    });
    return this.writes;
  }

  /** `el.style.setProperty(`--row-${row}`, x)` */
  private numbered(path: NodePath, holder: t.Expression, name: t.Expression, value: t.Node | null | undefined): void {
    const of = objectOf(holder);
    const [only, more] = textsOf(this.view, name, path) ?? [];
    if (!of || only === undefined || more !== undefined || !isNumbered(only) || value === undefined) return;
    this.add(path, of, [{ names: [only], code: name, isStyle: true, value: value === null ? 'back' : t.isExpression(value) ? { free: value } : null }]);
  }

  private assign(path: NodePath, holder: t.Expression, style: t.ObjectExpression): void {
    const of = objectOf(holder);
    const says = style.properties.map((p) => {
      const key = t.isObjectProperty(p) && !p.computed ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null) : null;
      return key !== null && t.isObjectProperty(p) ? this.style([camel(key)], null, p.value, path) : { names: ['style'], code: null, isStyle: true, value: null };
    }).filter(({ names }) => !names.every((name) => MEANS_NOTHING.test(name)));
    if (of && says.length) this.add(path, of, says);
  }

  /** The names a call can be for: `'--x'`, or each of a list that code goes through. Null when that is not known. */
  private names(name: t.Expression, path: NodePath): string[] | null {
    if (t.isStringLiteral(name)) return [name.value];
    const texts = textsOf(this.view, name, path) ?? eachOf(this.view, name, path);
    return texts?.length && texts.every((text) => !text.includes(HOLE)) ? [...new Set(texts)] : null;
  }

  private style(names: readonly string[], code: t.Expression | null, value: t.Node | null | undefined, path: NodePath): Says {
    // a transition is what the look pass gives an element for good
    const isFixed = names.some((name) => name.startsWith('transition'));
    const read = isFixed ? null : this.text(value, path, true, names.every((name) => /^(?:opacity|zIndex|scale|flexGrow|fontWeight)$/.test(name)));
    // a variable holds any text: the styles that ask for it read it when the app runs, as some styles do with their own
    const isFree = !read && t.isExpression(value) && names.every((name) => name.startsWith('--') || READ_THERE.test(name)) && !isOfMouse(this.view, path);
    const isBare = names.every((name) => name.startsWith('--') || UNITLESS.has(name));
    return { names, code, isStyle: true, value: isFree ? { free: value } : isBare && read ? counted(read) : read };
  }

  /** What a screen reader is told: any words, or a number. */
  private aria(names: readonly string[], value: t.Node | null | undefined, path: NodePath): Value | null {
    if (!t.isExpression(value)) return null;
    const read = this.text(value, path, false) ?? this.text(value, path, true, names.every((name) => ARIA.get(name)?.value === 'number'));
    return read ?? { free: value };
  }

  /** The text of an attribute: one of a few it can be by its type or by what the function around it is given, or any. */
  private word(value: t.Node | null | undefined, path: NodePath): Value | null {
    const read = this.text(value, path, false);
    if (read || !t.isExpression(value)) return read;
    const node = bare(value);
    const known = [...(this.view.ctx.oracle.literalValues(this.view.ctx.file, node.loc) ?? textsOf(this.view, node, path) ?? [])];
    const [last, ...more] = known.length <= MOST_TEXTS && known.every((one) => typeof one === 'string' && !one.includes(HOLE)) ? (known as string[]) : [];
    if (last === undefined || !t.isIdentifier(node)) return { free: value, isAttribute: true };
    return more.reduce<Value>((no, text) => ({ test: t.binaryExpression('===', t.cloneNode(node), t.stringLiteral(text)), yes: { shape: text, numbers: [] }, no }), { shape: last, numbers: [] });
  }

  /** An attribute that styles look at, or a screen reader. One that code reads as well is told to what answers it too, so that both know it at once. */
  private attribute(path: NodePath, of: t.Expression, names: readonly string[], code: t.Expression | null, value: Value | null): void {
    if (!names.every((name) => ARIA.has(name) || (/^data-/.test(name) && isStyled(this.view.ctx.conversion, name)))) return;
    const isAsked = names.some((name) => this.asked.has(name));
    const isPlainText = names.every((name) => ARIA.has(name)) && !isAsked;
    const isAny = value !== null && value !== 'back' && 'free' in value && !!value.isAttribute && !isAsked;
    this.add(path, of, [{ names, code, isStyle: false, value: value === null || (hasNumbers(value) && !isPlainText && !isAny) || (isAsked && !isStill(value)) ? null : value }]);
  }

  private add(path: NodePath, of: t.Expression, given: Says[]): void {
    const isWhole = isStatement(path) || isLast(path) || givesNothing(path);
    const elements = this.elements(of, path);
    // taking `visibility` back takes the `hidden` of the element's own style too, which React put in the same place
    const isOver = !!elements?.length && elements.every(({ node }) => saysIn(node, 'visibility') === 'here');
    const says = given.map((one): Says => (isOver && one.isStyle && one.value === 'back' && one.names.every((name) => name === 'visibility') ? { ...one, value: { shape: 'visible', numbers: [] } } : one));
    // a loop that moves every card of a list on each frame is no reason to render them all
    const isTold = elementOf(this.view, of, path) !== null ? directWrite(path.node) : tellsEach(this.view, path);
    this.writes.push({ view: this.view, path, of, elements, says: isWhole ? says : says.map((one) => ({ ...one, value: null })), isDirect: isWhole && isTold && !!elements?.every(isPlain) });
  }

  private elements(of: t.Expression, path: NodePath): readonly SourceElement[] | null {
    const holds = behind(this.view, of, path);
    if (holds.complete) {
      const found = holds.questions.map((one) => foundBy(this.view, one));
      if (found.every((one) => one !== null)) return [...new Set([...holds.elements, ...found.flat()])];
    }
    const own = elementOf(this.view, of, path);
    if (own) return this.view.elements.filter((e) => e.node.openingElement.start === own.start);
    const anywhere = reached(this.view, of, path.scope);
    return anywhere.complete ? [...anywhere.elements] : null;
  }

  /** A function of the project, by its name here; one of another file with who reads that file. */
  private functionOf(name: string, from: NodePath): { at: NodePath<t.Function>; reader: Reader } | null {
    const binding = from.scope.getBinding(name);
    if (!binding?.constant) return null;
    let at: NodePath | undefined = binding.path;
    if (at.isVariableDeclarator()) at = at.get('init') as NodePath;
    while (at?.isCallExpression() && t.isIdentifier(at.node.callee, { name: 'useCallback' })) at = at.get('arguments')[0];
    if (at?.isFunction()) return { at, reader: this };
    const called = functionCalled(t.identifier(name), placeOf(this.view, from.scope));
    const there = called?.place.scope.path;
    return called && there?.isFunction() && there.node === called.fn ? { at: there, reader: new Reader(called.place.view, this.reading) } : null;
  }

  /** The texts a function of the project gives: `const width = (ratio: number) => `${ratio * 100}%``. */
  private returned(name: string, from: NodePath, isNumber: boolean): string[] | null {
    const called = this.functionOf(name, from);
    if (!called || this.reading.has(called.at.node)) return null;
    const { at, reader } = called;
    this.reading.add(at.node);
    const gives: NodePath[] = [];
    const body = at.get('body') as NodePath;
    if (body.isExpression()) gives.push(body);
    else body.traverse({ Function: (inner) => inner.skip(), ReturnStatement: (one) => void gives.push(one.get('argument') as NodePath) });
    const values = gives.map((one) => reader.text(one.node, one, true, isNumber));
    this.reading.delete(at.node);
    return values.length && values.every((v) => v !== null) ? [...new Set(values.flatMap(textsIn))] : null;
  }

  /** All the texts a value can be that is put together of parts: `` `blur(${b}px)` + (warm ? ' sepia(1)' : '') ``. */
  private texts(value: t.Expression, path: NodePath, isNumber: boolean): string[] | null {
    const node = bare(value);
    const joined = (parts: readonly (string[] | null)[]): string[] | null => {
      let all = [''];
      for (const part of parts) {
        if (!part || all.length * part.length > MOST_TEXTS) return null;
        all = all.flatMap((start) => part.map((end) => start + end));
      }
      // two numbers side by side cannot be told apart
      return all.some((text) => text.includes(HOLE + HOLE)) ? null : all;
    };
    const one = (inner: t.Expression): string[] | null => (isNumeric(this.view, inner, path) ? [HOLE] : this.texts(inner, path, false));
    if (t.isBinaryExpression(node, { operator: '+' }) && t.isExpression(node.left)) return joined([one(node.left), one(node.right)]);
    if (t.isConditionalExpression(node)) {
      const [yes, no] = [one(node.consequent), one(node.alternate)];
      return yes && no && [...new Set([...yes, ...no])];
    }
    if (t.isTemplateLiteral(node)) {
      const texts = node.quasis.map((q) => q.value.cooked ?? '');
      const hasUnit = (i: number): boolean => UNIT.test(texts[i + 1] ?? '');
      return joined(texts.flatMap((text, i) => {
        const inner = node.expressions[i];
        return !inner ? [[text]] : [[text], t.isExpression(inner) ? (hasUnit(i) ? [HOLE] : one(inner)) : null];
      }));
    }
    const known = this.known(node, path, true, isNumber);
    return known === 'back' ? [''] : known && textsIn(known);
  }

  /** What a value is written as: its text up to the numbers in it. */
  private text(value: t.Node | null | undefined, path: NodePath, isStyle: boolean, isNumber = false): Value | null {
    if (!t.isExpression(value)) return null;
    // a field that is kept as tall as its words grows by itself (attributes.ts)
    let isAutosize = false;
    t.traverseFast(value, (n) => void (isAutosize ||= memberName(n) === 'scrollHeight'));
    if (isAutosize) return null;
    const known = this.known(value, path, isStyle, isNumber);
    if (known || !isStyle) return known;
    const texts = this.texts(value, path, isNumber);
    return texts && { given: value, texts };
  }

  /** One text, with its numbers, or one of two. */
  private known(value: t.Expression, path: NodePath, isStyle: boolean, isNumber: boolean): Value | null {
    const node = bare(value);
    const of = (shape: Shape, ...numbers: t.Expression[]): Value => (isStyle && (shape === null || !shape.trim()) ? 'back' : { shape, numbers });
    if (t.isStringLiteral(node)) return of(node.value);
    if (t.isNumericLiteral(node)) return of(String(node.value));
    if (t.isNullLiteral(node)) return isStyle ? 'back' : of('null');
    if (t.isBooleanLiteral(node)) return isStyle ? null : of(String(node.value));
    if (t.isConditionalExpression(node)) {
      const [yes, no] = [this.text(node.consequent, path, isStyle, isNumber), this.text(node.alternate, path, isStyle, isNumber)];
      return yes && no && { test: node.test, yes, no };
    }
    if (t.isTemplateLiteral(node)) {
      const texts = node.quasis.map((q) => q.value.cooked ?? '');
      const numbers = node.expressions.filter((e): e is t.Expression => t.isExpression(e));
      // a number has its unit behind it, or is one by what it is worked out with
      const isRead = numbers.every((e, i) => UNIT.test(texts[i + 1] ?? '') || isNumeric(this.view, e, path));
      return isRead ? of(texts.join(HOLE), ...numbers.map(inside)) : null;
    }
    if (isStyle && t.isCallExpression(node) && t.isIdentifier(node.callee)) {
      const texts = this.returned(node.callee.name, path, isNumber);
      if (texts) return { given: value, texts };
    }
    if (t.isIdentifier(node)) {
      const held = this.view.valueOf(node.name, path.scope);
      if (t.isStringLiteral(held) || t.isNumericLiteral(held)) return this.text(held, path, isStyle, isNumber);
      // `const size = `${width}px 100%`;` before it is written, to one element or to more
      if (isStyle && (t.isTemplateLiteral(held) || t.isConditionalExpression(held))) {
        const from = path.scope.getBinding(node.name)?.path;
        const made = from && this.text(held, from, true, isNumber);
        return made ? { given: value, texts: [...new Set(textsIn(made))] } : null;
      }
    }
    if (!isStyle) {
      const given = t.isCallExpression(node) && t.isIdentifier(node.callee, { name: 'String' }) && t.isExpression(node.arguments[0]) ? bare(node.arguments[0]) : node;
      const isTruth = t.isUnaryExpression(given, { operator: '!' }) || (t.isBinaryExpression(given) && /^(?:[=!]==?|[<>]=?|in|instanceof)$/.test(given.operator));
      return isTruth ? { test: given, yes: of('true'), no: of('false') } : null;
    }
    return isNumber || isNumeric(this.view, node, path) ? of(HOLE, inside(node)) : null;
  }
}

/** `'0.97'` as the number it is, so that one and any other share a place. */
function counted(value: Value): Value {
  if (value === 'back' || 'free' in value || 'texts' in value) return value;
  if ('test' in value) return { ...value, yes: counted(value.yes), no: counted(value.no) };
  const isNumber = value.shape !== null && /^\s*-?(?:\d+\.?\d*|\.\d+)\s*$/.test(value.shape);
  return isNumber ? { shape: HOLE, numbers: [t.valueToNode(Number(value.shape))] } : value;
}

/** Whether asking twice what is written gives the same: no call stands in its conditions. */
function isStill(value: Value): boolean {
  if (value === 'back' || !('test' in value)) return true;
  let calls = false;
  t.traverseFast(value.test, (n) => void (calls ||= t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n)));
  return !calls && isStill(value.yes) && isStill(value.no);
}

/** The value of an attribute as code reads it back. */
function plain(value: Value): t.Expression {
  if (value === 'back' || 'texts' in value || 'free' in value) return t.nullLiteral();
  if ('test' in value) return t.conditionalExpression(t.cloneNode(value.test), plain(value.yes), plain(value.no));
  return value.shape === null ? t.nullLiteral() : t.stringLiteral(value.shape);
}

/** The texts that can come of a value, taken back among them as an empty one. */
function textsIn(value: Value): string[] {
  if (value === 'back' || 'free' in value) return [];
  if ('test' in value) return [...textsIn(value.yes), ...textsIn(value.no)];
  return 'texts' in value ? value.texts : value.shape === null ? [] : [value.shape];
}

/** A call that gives nothing back in a browser either, so that it can stand anywhere: `return el.style.setProperty(…)`. */
const givesNothing = ({ node }: NodePath): boolean => (t.isCallExpression(node) || t.isOptionalCallExpression(node)) && /^(?:setProperty|setAttribute|removeAttribute)$/.test(memberName(node.callee) ?? '');

/** Every text of a list that code goes through: `['--x', '--y'].forEach((name) => …)`, `for (const name of NAMES)`. */
function eachOf(view: FileView, name: t.Expression, path: NodePath): string[] | null {
  const binding = t.isIdentifier(name) ? path.scope.getBinding(name.name) : undefined;
  if (!binding?.constant) return null;
  const { path: at } = binding;
  const fn = binding.kind === 'param' ? (at.isFunction() ? at : at.getFunctionParent()) : null;
  const call = fn?.listKey === 'arguments' && fn.isFunction() && fn.node.params[0] === binding.identifier ? fn.parentPath : null;
  const loop = at.isVariableDeclarator() ? at.parentPath.parentPath : null;
  const list = (call?.isCallExpression() || call?.isOptionalCallExpression()) && memberName(call.node.callee) === 'forEach' ? objectOf(call.node.callee) : loop?.isForOfStatement() ? loop.node.right : null;
  const held = heldBareList(view, list, path);
  return held && held.elements.every((one) => t.isStringLiteral(one)) ? held.elements.map((one) => (one as t.StringLiteral).value) : null;
}

function heldBareList(view: FileView, list: t.Expression | null, path: NodePath): t.ArrayExpression | null {
  const node = list && bare(list);
  const value = t.isIdentifier(node) ? heldBy(node.name, placeOf(view, path.scope))?.node : node;
  const made = t.isExpression(value) ? bare(value) : null;
  return t.isArrayExpression(made) ? made : null;
}

const NONE: Value = { shape: null, numbers: [] };

/** What stands behind a number in a text and says that it is one. */
const UNIT = /^(?:px|%|deg|rad|turn|r?em|vh|vw|m?s)(?![a-z])/;
/** More ways than this to put a text together are more than are worth telling apart. */
const MOST_TEXTS = 16;

/** `return el.style.removeProperty('--x');` that leaves a function whose answer nobody asks for: a step of a loop, a handler. */
function isLast(path: NodePath): boolean {
  const fn = path.parentPath?.isReturnStatement() ? path.getFunctionParent() : null;
  const isUnasked = (use: NodePath | null | undefined): boolean => !!use && ((use.parentPath?.isCallExpression() === true && ((use.key === 'callee' && isStatement(use.parentPath)) || (use.listKey === 'arguments' && t.isIdentifier(use.parentPath.node.callee) && /^(?:requestAnimationFrame|setTimeout|setInterval)$/.test(use.parentPath.node.callee.name)))));
  if (!fn || fn.node.async || fn.node.generator) return false;
  const name = fn.isFunctionDeclaration() ? fn.node.id : fn.parentPath?.isVariableDeclarator() && t.isIdentifier(fn.parentPath.node.id) ? fn.parentPath.node.id : null;
  if (!name) return isUnasked(fn);
  const binding = (fn.isFunctionDeclaration() ? fn.parentPath.scope : fn.scope.parent).getBinding(name.name);
  return !!binding?.constant && binding.referencePaths.length > 0 && binding.referencePaths.every(isUnasked);
}

const hasNumbers = (value: Value): boolean => value !== 'back' && ('texts' in value || 'free' in value ? true : 'test' in value ? hasNumbers(value.yes) || hasNumbers(value.no) : value.numbers.length > 0);

/** `x` of `String(x)`. */
function inside(value: t.Expression): t.Expression {
  const node = bare(value);
  return t.isCallExpression(node) && t.isIdentifier(node.callee, { name: 'String' }) && t.isExpression(node.arguments[0]) ? node.arguments[0] : value;
}

/** Whether a value is a number, or the text of one, by the way it is made. */
function isNumeric(view: FileView, value: t.Expression, path: NodePath, depth = 0): boolean {
  const node = inside(bare(value));
  if (depth > 6) return false;
  const is = (one: t.Node): boolean => t.isExpression(one) && isNumeric(view, one, path, depth + 1);
  if (t.isNumericLiteral(node)) return true;
  if (t.isStringLiteral(node)) return /^\s*-?[\d.]+\s*$/.test(node.value);
  if (t.isUnaryExpression(node)) return /^[-+]$/.test(node.operator);
  if (t.isBinaryExpression(node)) return /^(?:[-*/%|&^]|\*\*|<<|>>>?)$/.test(node.operator) || (node.operator === '+' && is(node.left) && is(node.right));
  if (t.isConditionalExpression(node)) return is(node.consequent) && is(node.alternate);
  if (t.isCallExpression(node)) {
    const { callee } = node;
    if (t.isIdentifier(callee)) return /^(?:Number|parseFloat|parseInt|clamp)$/.test(callee.name);
    return memberName(callee) === 'toFixed' || t.isIdentifier(objectOf(callee), { name: 'Math' });
  }
  if (view.ctx.oracle.numberKind(view.ctx.file, node.loc) === 'number') return true;
  if (!t.isIdentifier(node)) return false;
  const binding = path.scope.getBinding(node.name);
  if (binding?.kind === 'param') return t.isIdentifier(binding.path.node) && t.isTSTypeAnnotation(binding.path.node.typeAnnotation) && t.isTSNumberKeyword(binding.path.node.typeAnnotation.typeAnnotation);
  const held = view.valueOf(node.name, path.scope);
  return !!held && is(held);
}

/** A hand that was given to a component, until its place is known (hand-place.ts). */
export interface GivenHand {
  id: string;
  /** the element it is for, whose line is named in what is said about it */
  element: t.JSXElement;
  /** what the component itself says for the names that are written */
  own: Map<string, t.Expression>;
}

const handsGiven = new WeakMap<NativeContext, GivenHand[]>();
export const handsOf = (ctx: NativeContext): readonly GivenHand[] => handsGiven.get(ctx) ?? [];

/** What a number that a hand gives is by its words: `boxHand.number('--x', x)` is x itself while code has written none, and nothing without one. Null for what no hand gives. */
export function handNumber(ctx: NativeContext, node: t.Node): { otherwise: t.Expression | null } | null {
  if (!t.isCallExpression(node) || memberName(node.callee) !== 'number') return null;
  const of = objectOf(node.callee);
  const [, otherwise] = node.arguments;
  return t.isIdentifier(of) && handsOf(ctx).some(({ id }) => id === of.name) ? { otherwise: t.isExpression(otherwise) ? otherwise : null } : null;
}

/** Whether it is a text that code has written: `boxHand.text('--tone')`. */
export function isHandText(ctx: NativeContext, node: t.Node): boolean {
  const call = t.isLogicalExpression(node, { operator: '||' }) ? node.left : node;
  const of = t.isCallExpression(call) && memberName(call.callee) === 'text' ? objectOf(call.callee) : null;
  return t.isIdentifier(of) && handsOf(ctx).some(({ id }) => id === of.name);
}

const keyOf = (p: t.ObjectExpression['properties'][number]): string | null => (t.isObjectProperty(p) && !p.computed ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null) : null);

/** The objects a style is one of, each with all it says in its own words: both of `ride ? {…} : {…}`. Null when some of it comes from elsewhere. */
function objectsOf(style: t.Expression): t.ObjectExpression[] | null {
  const node = bare(style);
  if (t.isObjectExpression(node)) return node.properties.every((p) => keyOf(p) !== null) ? [node] : null;
  if (!t.isConditionalExpression(node)) return null;
  const [yes, no] = [objectsOf(node.consequent), objectsOf(node.alternate)];
  return yes && no && [...yes, ...no];
}

const isFixed = (value: t.Node): boolean => t.isLiteral(value) && !t.isTemplateLiteral(value);

/** `ride ? undefined : x` of `ride ? { width } : { width, '--x': x }`; null when none of them says it, nothing when that is not known. */
function pickedFrom(style: t.Expression, name: string): t.Expression | null | undefined {
  const node = bare(style);
  if (t.isObjectExpression(node)) {
    if (!node.properties.every((p) => keyOf(p) !== null)) return undefined;
    const last = node.properties.findLast((p) => keyOf(p) === name);
    return last && t.isObjectProperty(last) && t.isExpression(last.value) ? t.cloneNode(last.value) : null;
  }
  if (!t.isConditionalExpression(node)) return undefined;
  const [yes, no] = [pickedFrom(node.consequent, name), pickedFrom(node.alternate, name)];
  if (yes === undefined || no === undefined) return undefined;
  return yes || no ? t.conditionalExpression(t.cloneNode(node.test), yes ?? t.identifier('undefined'), no ?? t.identifier('undefined')) : null;
}

/** What the `style` of an element says for one name; null when it says nothing, or, where nobody `asks` for it, the same for good. */
function ownStyle(node: t.JSXElement, name: string, asks: boolean): t.Expression | null {
  const attribute = attributeOf(node, 'style');
  const style = attribute ? bare(valueOfAttribute(attribute)) : null;
  if (!style) return null;
  const picked = pickedFrom(style, name);
  if (picked !== undefined) return picked && isFixed(picked) && !asks ? null : picked;
  const read = (): t.Expression => t.optionalMemberExpression(t.tsAsExpression(t.cloneNode(style), t.tsAnyKeyword()), t.stringLiteral(name), true, true);
  if (!t.isObjectExpression(style)) return read();
  // the last one counts
  for (const p of [...style.properties].reverse()) {
    if (t.isSpreadElement(p)) return read();
    if (!t.isObjectProperty(p) || p.computed || !t.isExpression(p.value)) continue;
    const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
    if (key === name) return isFixed(p.value) && !asks ? null : t.cloneNode(p.value);
  }
  return null;
}

/** Whether the `style` of an element says a name: in its own words, in what is put in it from elsewhere, or not at all. */
function saysIn(node: t.JSXElement, name: string): 'here' | 'maybe' | null {
  const attribute = attributeOf(node, 'style');
  const style = attribute ? bare(valueOfAttribute(attribute)) : null;
  if (!style) return null;
  if (!t.isObjectExpression(style)) return 'maybe';
  const names = style.properties.map((p) => (t.isObjectProperty(p) && !p.computed ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null) : null));
  return names.includes(name) ? 'here' : names.includes(null) ? 'maybe' : null;
}

/** Whether the `style` of an element is all it says: `{...rest}` after it, or without one, can bring another. */
function canAsk(node: t.JSXElement): boolean {
  const { attributes } = node.openingElement;
  const at = attributes.findLastIndex((a) => t.isJSXAttribute(a) && a.name.name === 'style');
  return !attributes.slice(at + 1).some((a) => t.isJSXSpreadAttribute(a));
}

/** Writes the hands into the components. */
class Hands {
  /** the texts that are written for a name, in the conversion */
  private readonly shapes = new Map<string, (Shape | undefined)[]>();
  /** the variables that are written with a text nothing is known of */
  private readonly free = new Set<string>();
  private readonly byRef = new Map<Binding, string>();
  /** who asks for a variable whose name is put together when it runs, by the element and the name */
  private readonly askers = new Map<string, readonly Asker[]>();

  private readonly made = new Map<FileView, Map<string, GivenHand>>();

  constructor(private readonly conversion: NativeConversion) {}

  take(writes: readonly Write[], reads: readonly Read[]): void {
    const asked = namesAsked(this.conversion);
    const names = new Map<SourceElement, Map<string, boolean>>();
    const touched = new Set<FileView>();
    // looked for while the writes still say their names
    for (const { elements, says } of writes) for (const element of elements ?? []) for (const name of says.flatMap((one) => one.names)) if (isNumbered(name)) this.askers.set(`${element.view.ctx.rel} ${element.node.start} ${name}`, askersOf(element, name) ?? []);
    const asksFor = new Map<SourceElement, Set<string>>();
    const note = (element: SourceElement, name: string, isStyle: boolean): void => void names.set(element, (names.get(element) ?? new Map<string, boolean>()).set(name, isStyle));
    for (const { view, path, of, elements, says } of writes) {
      const { ctx } = view;
      touched.add(view);
      const calls = says.flatMap(({ names: own, code, isStyle, value }) => {
        if (value === null) return [];
        for (const element of elements ?? []) for (const name of own) note(element, name, isStyle);
        const name = (): t.Expression => (code ? t.cloneNode(code) : t.stringLiteral(own[0] ?? ''));
        const written = t.callExpression(t.identifier(ctx.helper('element-hand', 'write')), [t.cloneNode(of), name(), this.said(ctx, own, value)]);
        if (isStyle || !own.some((one) => asked.has(one))) return [written];
        return [written, t.callExpression(t.identifier(ctx.helper('element-known', 'writeAttribute')), [t.cloneNode(of), name(), plain(value)])];
      });
      const [first] = calls;
      if (first) path.replaceWith(calls.length > 1 ? t.sequenceExpression(calls) : first);
    }
    for (const { elements, name } of reads) for (const element of elements ?? []) {
      if (!names.get(element)?.has(name) && !saysIn(element.node, name)) continue;
      note(element, name, true);
      asksFor.set(element, (asksFor.get(element) ?? new Set()).add(name));
    }
    for (const [element, own] of names) {
      touched.add(element.view);
      this.give(element, own, asksFor.get(element) ?? new Set());
    }
    for (const { view, path, of, name } of reads) {
      touched.add(view);
      const texts = (this.shapes.get(name) ?? []).flatMap((text, i) => (typeof text === 'string' ? [t.objectProperty(t.numericLiteral(i + 1), t.stringLiteral(text.replaceAll(HOLE, '{}')))] : []));
      path.replaceWith(t.callExpression(t.identifier(view.ctx.helper('element-hand', 'readBack')), [t.cloneNode(of), t.stringLiteral(name), t.objectExpression(texts)]));
    }
    for (const view of touched) {
      handsGiven.set(view.ctx, [...(this.made.get(view)?.values() ?? [])]);
      view.program.scope.crawl();
    }
  }

  /** `[1, x]`, or `open ? [1] : [0]` */
  private said(ctx: NativeContext, names: readonly string[], value: Value): t.Expression {
    if (value === 'back') return t.arrayExpression([t.numericLiteral(0)]);
    if ('free' in value) {
      for (const name of names) this.free.add(name);
      return t.callExpression(t.identifier(ctx.helper('element-hand', 'anyText')), [t.cloneNode(value.free), ...(value.isAttribute ? [t.booleanLiteral(true)] : [])]);
    }
    if ('test' in value) return t.conditionalExpression(t.cloneNode(value.test), this.said(ctx, names, value.yes), this.said(ctx, names, value.no));
    if ('texts' in value) {
      const texts = value.texts.map((text) => t.objectProperty(t.numericLiteral(this.which(names, text)), t.stringLiteral(text.replaceAll(HOLE, '{}'))));
      return t.callExpression(t.identifier(ctx.helper('element-hand', 'saidIn')), [t.cloneNode(value.given), t.objectExpression(texts)]);
    }
    return t.arrayExpression([t.numericLiteral(this.which(names, value.shape)), ...value.numbers.map((n) => t.cloneNode(n))]);
  }

  /** The place of a text among those the components know for a name, from 1; the same one for each of the names. */
  private which(names: readonly string[], shape: Shape): number {
    const lists = names.map((name) => {
      const known = this.shapes.get(name) ?? [];
      this.shapes.set(name, known);
      return known;
    });
    const before = lists[0]?.indexOf(shape) ?? -1;
    if (before >= 0 && lists.every((known) => known[before] === shape)) return before + 1;
    const at = Math.max(...lists.map((known) => known.length));
    for (const known of lists) {
      while (known.length < at) known.push(undefined);
      known.push(shape);
    }
    return at + 1;
  }

  private give(element: SourceElement, names: ReadonlyMap<string, boolean>, asksFor: ReadonlySet<string>): void {
    const { attributes } = element.node.openingElement;
    const hand = this.handOf(element);
    const says = this.made.get(element.view)?.get(hand)?.own;
    const styles: t.SpreadElement[] = [];
    for (const [name, isStyle] of names) {
      if (isNumbered(name)) {
        answer(this.askers.get(`${element.view.ctx.rel} ${element.node.start} ${name}`) ?? [], name, hand);
        continue;
      }
      const shapes = this.shapes.get(name) ?? [];
      const is = (i: number): t.Expression => t.binaryExpression('===', t.callExpression(t.memberExpression(t.identifier(hand), t.identifier('at')), [t.stringLiteral(name)]), t.numericLiteral(i + 1));
      if (isStyle) {
        const key = t.isValidIdentifier(name) ? t.identifier(name) : t.stringLiteral(name);
        const said = ownStyle(element.node, name, asksFor.has(name));
        if (said) says?.set(name, said);
        if (this.isNumber(element, name)) {
          this.putNumber(element.node, name, hand);
          continue;
        }
        const entry = (shape: Shape): t.Expression => t.objectExpression([t.objectProperty(t.cloneNode(key), this.written(hand, name, shape ?? ''))]);
        const held = (what: string): t.Expression => t.callExpression(t.memberExpression(t.identifier(hand), t.identifier(what)), [t.stringLiteral(name)]);
        const none = this.free.has(name)
          ? t.conditionalExpression(t.binaryExpression('===', held('at'), t.unaryExpression('-', t.numericLiteral(1))), t.objectExpression([t.objectProperty(t.cloneNode(key), held('text'))]), t.objectExpression([]))
          : t.objectExpression([]);
        if (shapes.some((shape) => shape !== undefined) || this.free.has(name)) styles.push(t.spreadElement(shapes.reduceRight<t.Expression>((rest, shape, i) => (shape === undefined ? rest : t.conditionalExpression(is(i), entry(shape), rest)), none)));
        continue;
      }
      const given = attributeOf(element.node, name);
      if (given && !isFixed(valueOfAttribute(given))) says?.set(name, t.cloneNode(valueOfAttribute(given)));
      const own = given ? t.cloneNode(valueOfAttribute(given)) : t.identifier('undefined');
      const held = (what: string): t.Expression => t.callExpression(t.memberExpression(t.identifier(hand), t.identifier(what)), [t.stringLiteral(name)]);
      const any = ARIA.get(name)?.value === 'number' ? t.callExpression(t.identifier('Number'), [held('text')]) : held('text');
      const last = this.free.has(name) ? t.conditionalExpression(t.binaryExpression('===', held('at'), t.unaryExpression('-', t.numericLiteral(1))), any, own) : own;
      const value = shapes.reduceRight<t.Expression>((rest, shape, i) => shape === undefined ? rest : t.conditionalExpression(is(i), shape === null ? t.identifier('undefined') : this.written(hand, name, shape), rest), last);
      const made = t.jsxAttribute(t.jsxIdentifier(name), t.jsxExpressionContainer(value));
      if (given) attributes.splice(attributes.indexOf(given), 1, made);
      else attributes.push(made);
    }
    if (!styles.length) return;
    const given = attributeOf(element.node, 'style');
    const own = given ? bare(valueOfAttribute(given)) : null;
    const before = own === null ? [] : t.isObjectExpression(own) ? own.properties : [t.spreadElement(own)];
    const style = t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(t.objectExpression([...before, ...styles])));
    if (given) attributes.splice(attributes.indexOf(given), 1, style);
    else attributes.push(style);
  }

  /** Whether a style is a number whatever says it: every text that is written is one, and so is each value of the component's own. */
  private isNumber({ node, view: { ctx } }: SourceElement, name: string): boolean {
    const shapes = (this.shapes.get(name) ?? []).filter((shape) => shape !== undefined);
    if (!shapes.length || !shapes.every((shape) => shape === HOLE) || this.free.has(name)) return false;
    const given = attributeOf(node, 'style');
    const objects = given ? objectsOf(valueOfAttribute(given)) : [];
    const isOne = (value: t.Node): boolean => t.isNumericLiteral(value) || (t.isExpression(value) && ctx.oracle.numberKind(ctx.file, value.loc) === 'number');
    return !!objects?.every((one) => one.properties.every((p) => keyOf(p) !== name || (t.isObjectProperty(p) && isOne(p.value))));
  }

  /** `'--x': hand.number('--x', x)` in the place of `'--x': x` */
  private putNumber(node: t.JSXElement, name: string, hand: string): void {
    const given = attributeOf(node, 'style');
    const made = (own?: t.Expression): t.Expression => t.callExpression(t.memberExpression(t.identifier(hand), t.identifier('number')), [t.stringLiteral(name), ...(own ? [own] : [])]);
    const key = (): t.Expression => (t.isValidIdentifier(name) ? t.identifier(name) : t.stringLiteral(name));
    if (!given) return void node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(t.objectExpression([t.objectProperty(key(), made())]))));
    for (const one of objectsOf(valueOfAttribute(given)) ?? []) {
      const own = one.properties.findLast((p) => keyOf(p) === name);
      if (t.isObjectProperty(own) && t.isExpression(own.value)) {
        own.value = made(own.value);
        own.shorthand = false;
      } else one.properties.push(t.objectProperty(key(), made()));
    }
  }

  /** The text as the component writes it: `${hand.value('--x', 0)}px`. */
  private written(hand: string, name: string, shape: string): t.Expression {
    const texts = shape.split(HOLE);
    if (texts.length === 1) return t.stringLiteral(shape);
    const value = (i: number): t.Expression => t.callExpression(t.memberExpression(t.identifier(hand), t.identifier('value')), [t.stringLiteral(name), t.numericLiteral(i)]);
    if (shape === HOLE) return value(0);
    return t.templateLiteral(texts.map((text, i) => t.templateElement({ raw: text.replace(/[\\`$]/g, '\\$&'), cooked: text }, i === texts.length - 1)), texts.slice(1).map((_, i) => value(i)));
  }

  /** The name of the hand of an element in its component: one for a ref, one for each element without. */
  private handOf({ node, tag, path, view }: SourceElement): string {
    const { ctx } = view;
    const ref = attributeOf(node, 'ref');
    const binding = ref ? refOf(ref, path) : null;
    const before = binding ? this.byRef.get(binding) : undefined;
    if (before) return before;
    const component = path.getFunctionParent();
    const { name } = path.scope.generateUidIdentifier(`${binding?.identifier.name ?? tag ?? ''}Hand`);
    const hand = name.replace(/^_/, '');
    const id = path.scope.hasBinding(hand) ? name : hand;
    this.made.set(view, (this.made.get(view) ?? new Map<string, GivenHand>()).set(id, { id, element: node, own: new Map() }));
    const made = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(id), t.callExpression(t.identifier(ctx.helper('element-hand', 'useHand')), binding ? [t.identifier(binding.identifier.name)] : []))]);
    if (binding) {
      this.byRef.set(binding, id);
      binding.path.parentPath?.insertAfter(made);
    } else {
      const held = (what: string): t.MemberExpression => t.memberExpression(t.identifier(id), t.identifier(what));
      // a ref that is handed in, or a function, gets the element after the hand has it
      if (ref) {
        const given = valueOfAttribute(ref);
        const shared = t.callExpression(held('refWith'), [t.cloneNode(given)]);
        // a function written there is told its element by the attribute it no longer stands in
        if (t.isFunction(given) && /\.tsx?$/.test(ctx.file)) shared.typeParameters = t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(kindOfTag(tag ?? '')))]);
        ref.value = t.jsxExpressionContainer(shared);
      }
      else node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('ref'), t.jsxExpressionContainer(held('ref'))));
      if (component?.isArrowFunctionExpression()) {
        const row: NodePath<t.ArrowFunctionExpression> = component;
        row.ensureBlock();
      }
      if (component && t.isBlockStatement(component.node.body)) component.node.body.body.unshift(made);
    }
    return id;
  }
}
