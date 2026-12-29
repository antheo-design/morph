import * as t from '@babel/types';
import { functionCalled, heldBy, placeOf, type Place } from '../look/read/place.js';
import type { NativeConversion, NativeContext } from '../plan.js';
import { attributeOf, bare, viewOf, type FileView, type SourceElement } from './file.js';

/**
 * A `<style>` whose text is put together when the app runs: `` <style>{keyframes(name, path)}</style> ``. Its `@keyframes`
 * can be read by the app itself (native-runtime/look-frames.ts), as long as all that is moved in them is something it can
 * move; its other rules cannot, for a phone has no page that they could be given to.
 */
export interface StyleAtRun {
  /** the text, as code */
  css: t.Expression;
  /** the variables of CSS its keyframes ask for */
  asks: ReadonlySet<string>;
  /** there is nothing in it but `@keyframes`, and rules that stop them for people who asked for less motion */
  isAll: boolean;
}

const HOLE = '\u0000';
const known = new WeakMap<NativeContext, Map<t.JSXElement, StyleAtRun>>();

/** Those of a file that have `@keyframes`, by the element. */
export function stylesAtRun(ctx: NativeContext): ReadonlyMap<t.JSXElement, StyleAtRun> {
  let found = known.get(ctx);
  if (found) return found;
  known.set(ctx, (found = new Map()));
  const view = viewOf(ctx);
  for (const element of view.elements) {
    if (element.tag !== 'style') continue;
    const read = readStyle(view, element);
    if (read) found.set(element.node, read);
  }
  return found;
}

/** The variables that keyframes ask for which are only there when the app runs; null when nothing in the project makes any. */
export function framesAtRun(conversion: NativeConversion): ReadonlySet<string> | null {
  const all = [...conversion.files.values()].flatMap((ctx) => [...stylesAtRun(ctx).values()]);
  return all.length ? new Set(all.flatMap(({ asks }) => [...asks])) : null;
}

function readStyle(view: FileView, { node, scope }: SourceElement): StyleAtRun | null {
  const css = textIn(node);
  if (!css) return null;
  const texts: string[] = [];
  const text = plainText(css, placeOf(view, scope), texts, 0);
  const all = texts.join('\n');
  if (!/@keyframes\s/.test(all) || !movesOnlyKnown(all)) return null;
  return { css, asks: new Set([...all.matchAll(/var\(\s*(--[\w-]+)/g)].map(([, name = '']) => name)), isAll: isOnlyFrames(text) };
}

/** What stands in a `<style>`, as one expression; null when it is no text. */
function textIn(node: t.JSXElement): t.Expression | null {
  const { attributes } = node.openingElement;
  if (attributes.some((a) => !t.isJSXAttribute(a) || !/^(?:dangerouslySetInnerHTML|key|nonce|type|id)$/.test(String(a.name.name)))) return null;
  const html = attributeOf(node, 'dangerouslySetInnerHTML')?.value;
  const written = t.isJSXExpressionContainer(html) && t.isObjectExpression(html.expression) ? html.expression.properties[0] : null;
  if (t.isObjectProperty(written) && t.isExpression(written.value)) return written.value;
  const said = node.children.filter((child) => !t.isJSXText(child) || child.value.trim() !== '');
  const [only] = said;
  return said.length === 1 && t.isJSXExpressionContainer(only) && t.isExpression(only.expression) ? only.expression : null;
}

/** The text an expression gives, with a mark where what stands there is not known. `texts` gets all that is written on the way. */
function plainText(given: t.Expression, place: Place, texts: string[], depth: number): string {
  const node = bare(given);
  if (depth > 8) return HOLE;
  const inner = (one: t.Node): string => (t.isExpression(one) ? plainText(one, place, texts, depth + 1) : HOLE);
  if (t.isStringLiteral(node)) return texts.push(node.value), node.value;
  if (t.isTemplateLiteral(node)) {
    texts.push(node.quasis.map((q) => q.value.cooked ?? '').join(HOLE));
    return node.quasis.map((q, i) => (q.value.cooked ?? '') + (node.expressions[i] ? inner(node.expressions[i]) : '')).join('');
  }
  if (t.isBinaryExpression(node, { operator: '+' })) return inner(node.left) + inner(node.right);
  if (t.isIdentifier(node)) {
    const held = heldBy(node.name, place);
    return held && t.isExpression(held.node) && held.node !== node ? plainText(held.node, held.place, texts, depth + 1) : HOLE;
  }
  if (!t.isCallExpression(node) || !t.isExpression(node.callee)) return HOLE;
  const [first] = node.arguments;
  const isKept = (t.isIdentifier(node.callee) ? node.callee.name : t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.property) ? node.callee.property.name : '') === 'useMemo';
  const called = isKept && t.isFunction(first) ? { fn: first, place } : functionCalled(node.callee, place);
  if (!called) return HOLE;
  const { fn } = called;
  // what it puts together on the way is in there somewhere, whatever loop it stands in
  t.traverseFast(fn.body, (one) => {
    if (t.isStringLiteral(one)) texts.push(one.value);
    else if (t.isTemplateLiteral(one)) texts.push(one.quasis.map((q) => q.value.cooked ?? '').join(HOLE));
  });
  const given_ = t.isExpression(fn.body) ? fn.body : onlyReturn(fn.body);
  return given_ ? plainText(given_, called.place, texts, depth + 1) : HOLE;
}

function onlyReturn(body: t.BlockStatement): t.Expression | null {
  const last = body.body[body.body.length - 1];
  let count = 0;
  t.traverseFast(body, (node) => void (count += t.isReturnStatement(node) ? 1 : 0));
  return count === 1 && t.isReturnStatement(last) ? (last.argument ?? null) : null;
}

/** What the player reads in a step (`READ` of native-runtime/look-frames.ts). */
const MOVED = /^(?:transform|translate|rotate|scale|opacity|color|background-color|border-color|filter|width|height|top|right|bottom|left|border-radius|animation-timing-function)$/;

/** Whether everything the steps say is something the player moves. */
function movesOnlyKnown(texts: string): boolean {
  // `50%{opacity:0}` and a step of its own; what stands before a brace is no declaration
  const said = [...texts.replace(/@media[^{]*\{/g, '').matchAll(/(?:^|[{;\s])([a-z-]+)\s*:(?![^{};]*\{)/g)].map(([, name = '']) => name);
  return said.every((name) => MOVED.test(name) || /^(?:animation|transition)(?:-|$)/.test(name));
}

/** Whether a text is `@keyframes` and rules that stop them under `prefers-reduced-motion`, and nothing else that could be seen. */
function isOnlyFrames(text: string): boolean {
  let at = 0;
  const blank = /[\s;]*/y;
  while (at < text.length) {
    blank.lastIndex = at;
    at += blank.exec(text)?.[0].length ?? 0;
    if (at >= text.length) return true;
    const open = text.indexOf('{', at);
    if (open < 0) return false;
    const prelude = text.slice(at, open).trim();
    let depth = 1;
    let end = open + 1;
    for (; end < text.length && depth; end++) depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0;
    if (depth) return false;
    const body = text.slice(open + 1, end - 1);
    const isFrames = /^@(?:-webkit-)?keyframes\s+\S+$/.test(prelude);
    const stops = /^@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)$/.test(prelude) && [...body.matchAll(/\{([^{}]*)\}/g)].every(([, own = '']) => own.split(';').every((one) => !one.trim() || /^\s*(?:animation(?:-play-state)?\s*:\s*(?:none|paused)|transition\s*:\s*none)\s*(?:!\s*important)?\s*$/.test(one)));
    if (!isFrames && !stops) return false;
    at = end;
  }
  return true;
}
