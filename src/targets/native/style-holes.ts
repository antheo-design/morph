import * as t from '@babel/types';

/**
 * The rules of a `<style>` with values that are only known when it runs: `.bar { width: ${share}%; }`. Each such value
 * becomes a variable of CSS (`width: var(--style-0)`), which the element around the `<style>` sets, so that the rules can
 * be read like those of any sheet and the value reaches the elements they are for the way every variable does.
 */
export interface Holes {
  css: string;
  /** what the variables hold, by their names */
  values: Map<string, t.Expression>;
  /** the classes the element around has at times, by when it has them */
  classes: Map<string, t.Expression>;
}

/** `${isWide ? '.bar { width: 80% }' : ''}`: a text that is there at times. */
export interface Choice {
  test: t.Expression;
  /** when the other is there; `!test` when it is not said */
  otherwise?: t.Expression;
  yes: readonly Piece[];
  no: readonly Piece[];
  /** the code itself */
  node: t.Expression;
}

export type Piece = string | t.Expression | Choice;

const isChoice = (piece: Piece): piece is Choice => typeof piece === 'object' && 'yes' in piece;

/** One character for each piece of code, from the private use area. */
const FIRST = 0xe000;
const LAST = 0xf8ff;
const HOLE = /[\ue000-\uf8ff]/;

/** The text with a variable for each value that is code; null when code gives more than a value: a rule, a name, a query. */
export function withVariables(pieces: readonly Piece[], taken: number): Holes | null {
  const codes: t.Expression[] = [];
  const choices = new Map<string, Choice>();
  let isRead = true;
  const put = (given: readonly Piece[]): string => given.map((piece) => {
    if (typeof piece === 'string') {
      isRead &&= !HOLE.test(piece);
      return piece;
    }
    const code = isChoice(piece) ? piece.node : piece;
    // the same name twice is one value
    const known = t.isIdentifier(code) || t.isMemberExpression(code) ? codes.findIndex((c) => t.isNodesEquivalent(c, code)) : -1;
    const place = known < 0 ? codes.push(code) - 1 : known;
    isRead &&= FIRST + place <= LAST;
    const hole = String.fromCharCode(FIRST + place);
    if (isChoice(piece)) choices.set(hole, piece);
    return hole;
  }).join('');
  const plain = (given: readonly Piece[]): string => put(given).replace(/\/\*[\s\S]*?\*\//g, '');
  let text = plain(pieces);
  const classes = new Map<string, t.Expression>();
  for (let at = nextOf(text, choices); at >= 0; at = nextOf(text, choices)) {
    const choice = choices.get(text[at]!)!;
    if (valueAround(text, at)) {
      // one value or another is a value like any
      choices.delete(text[at]!);
      continue;
    }
    // what is said at times is said to an element with a class, which the element around has at those times
    const said = ([[choice.yes, choice.test], [choice.no, choice.otherwise ?? not(choice.test)]] as const).flatMap(([given, when]) => {
      const inner = given.map((piece): Piece => (isChoice(piece) ? { ...piece, test: both(when, piece.test), otherwise: both(when, not(piece.test)) } : piece));
      const css = plain(inner);
      if (!css.trim()) return [];
      const name = `style-when-${taken + classes.size}`;
      classes.set(name, when);
      return [{ css, name }];
    });
    const made = placed(text, at, said);
    if (made === null || !isRead) return null;
    text = made;
  }
  if (!isRead) return null;
  const values = new Map<string, t.Expression>();
  const names = new Map<string, string>();
  let css = '';
  let from = 0;
  for (let at = text.search(HOLE); at >= 0; at = next(text, from)) {
    const place = valueAround(text, at);
    if (!place || place.start < from) return null;
    const words = text.slice(place.start, place.end);
    let name = names.get(words);
    if (!name) {
      name = `--style-${taken + values.size}`;
      names.set(words, name);
      values.set(name, valueOf(words, codes));
    }
    css += `${text.slice(from, place.start)}var(${name})`;
    from = place.end;
  }
  return { css: css + text.slice(from), values, classes };
}

const both = (a: t.Expression, b: t.Expression): t.Expression => t.logicalExpression('&&', t.cloneNode(a), t.cloneNode(b));
const not = (test: t.Expression): t.Expression => (t.isUnaryExpression(test, { operator: '!' }) ? t.cloneNode(test.argument) : t.unaryExpression('!', t.cloneNode(test)));

function nextOf(text: string, choices: ReadonlyMap<string, unknown>): number {
  for (let i = 0; i < text.length; i++) if (choices.has(text[i]!)) return i;
  return -1;
}

/** The text with rules, or parts of a rule, that hold at times in the place of a hole; null where neither can stand. */
function placed(text: string, at: number, said: readonly { css: string; name: string }[]): string | null {
  const before = text.slice(0, at);
  if (!/(?:^|[{};])\s*$/.test(before)) return null;
  const { open } = blocksOf(before);
  const [inner] = open.slice(-1);
  const isRule = inner !== undefined && !inner.prelude.startsWith('@');
  const rest = text.slice(at + 1);
  if (!isRule) return said.every(({ css }) => css.includes('{')) || !said.length ? before + said.map(({ css, name }) => atTimes(css, name)).join('\n') + rest : null;
  if (said.some(({ css }) => css.includes('{'))) return null;
  // `.a { one; <two at times;> three }` is three rules, so that what comes last still wins
  const parts = said.map(({ css, name }) => ` }\n${withClass(inner.prelude, name)} { ${css}`).join('');
  return said.length ? `${before}${parts} }\n${inner.prelude} { ${rest.replace(/^\s*;/, '')}` : before + rest.replace(/^\s*;/, '');
}

/** The blocks that are open at the end of a text, each with what stands before its brace. */
function blocksOf(text: string): { open: { prelude: string }[] } {
  const open: { prelude: string }[] = [];
  let [from, quote] = [0, ''];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '{') open.push({ prelude: text.slice(from, i).trim() });
    else if (c === '}') open.pop();
    if (!quote && /[{};]/.test(c)) from = i + 1;
  }
  return { open };
}

/** Rules that only hold while the element around has a class. */
function atTimes(css: string, name: string): string {
  let out = '';
  let [from, depth, start] = [0, 0, 0];
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{' && depth++ === 0) start = i;
    if (css[i] !== '}' || --depth !== 0) continue;
    const prelude = css.slice(from, start).trim();
    const body = css.slice(start + 1, i);
    out += /^@(?:media|supports|container|layer)/.test(prelude) ? `${prelude} { ${atTimes(body, name)} }\n` : prelude.startsWith('@') ? `${prelude} { ${body} }\n` : `${withClass(prelude, name)} { ${body} }\n`;
    from = i + 1;
  }
  return out;
}

/** `.a b::before` of an element with a class, or in one. */
function withClass(selectors: string, name: string): string {
  return selectors.split(/,(?![^(]*\))/).map((one) => {
    const [, selector = '', part = ''] = /^\s*(.*?)\s*(::?(?:before|after|placeholder|selection|marker|-[\w-]+)(?:\([^)]*\))?.*)?$/s.exec(one) ?? [];
    return `${selector}:where(.${name}, .${name} *)${part}`;
  }).join(', ');
}

function next(text: string, from: number): number {
  const at = text.slice(from).search(HOLE);
  return at < 0 ? -1 : from + at;
}

/** The one value a piece of code stands in, as in `-${x}px` or `url(${src})`; null where it is no part of a value. */
function valueAround(text: string, at: number): { start: number; end: number } | null {
  let [quote, open, begins, colon]: [string, number[], number, number] = ['', [], 0, -1];
  let quoted = 0;
  for (let i = 0; i < at; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") [quote, quoted] = [c, i];
    else if (c === '(') open.push(i);
    else if (c === ')') open.pop();
    else if (!open.length && /[{};]/.test(c)) [begins, colon] = [i + 1, -1];
    else if (!open.length && c === ':' && colon < 0) colon = i;
  }
  // `a:${state} { }` and `@media (width > ${x}px)` have a brace after them, a declaration has none
  const after = endOf(text, at, /[{};]/);
  if (colon < 0 || text[begins] === '@' || text.slice(begins).trimStart().startsWith('@') || text[after] === '{') return null;
  const property = text.slice(begins, colon).trim();
  if (!/^[\w-]+$/.test(property) || property === 'animation-name') return null;
  const call = open.findLast((i) => /url$/i.test(text.slice(Math.max(0, i - 3), i)));
  if (call !== undefined) return { start: call - 3, end: text.indexOf(')', at) + 1 };
  if (quote) return { start: quoted, end: endOf(text, at, new RegExp(quote)) + 1 };
  let start = at;
  while (start > colon + 1 && !/[\s,()/]/.test(text[start - 1]!)) start--;
  const end = endOf(text, at, /[\s,()/;}]/);
  // which @keyframes run is no value: only its times are
  return property === 'animation' && !/\dm?s$|[\ue000-\uf8ff]m?s$/.test(text.slice(start, end)) ? null : { start, end };
}

function endOf(text: string, from: number, stop: RegExp): number {
  let end = from;
  while (end < text.length && !stop.test(text[end]!)) end++;
  return end;
}

/** `-${x}px` as code: the code itself where there is nothing else. */
function valueOf(words: string, codes: readonly t.Expression[]): t.Expression {
  const code = (c: string): t.Expression => codes[c.charCodeAt(0) - FIRST]!;
  if (words.length === 1) return t.cloneNode(code(words));
  const parts = words.split(new RegExp(`(${HOLE.source})`));
  const texts = parts.filter((_, i) => i % 2 === 0);
  return t.templateLiteral(texts.map((cooked, i) => t.templateElement({ raw: cooked.replace(/[\\`]|\$\{/g, '\\$&'), cooked }, i === texts.length - 1)), parts.filter((_, i) => i % 2 === 1).map((c) => t.cloneNode(code(c))));
}
