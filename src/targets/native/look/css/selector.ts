/** CSS selectors as structure, with the weight they have in the cascade (Selectors 4). */

export interface AttributeTest {
  name: string;
  /** null: the attribute only has to be there */
  operator: '=' | '~=' | '|=' | '^=' | '$=' | '*=' | null;
  value: string;
  ignoreCase: boolean;
}

export interface Pseudo {
  name: string;
  /** the selectors inside `:is()`, `:not()`, `:has()` */
  of: Selector[] | null;
  /** what stands in any other brackets: `2n + 1`, `rtl` */
  argument: string | null;
}

/** What one element has to be: `button.primary:hover[data-on]`. */
export interface Compound {
  tag: string | null;
  ids: string[];
  classes: string[];
  attributes: AttributeTest[];
  pseudos: Pseudo[];
}

export type Combinator = ' ' | '>' | '+' | '~';

/** `.card > .title::before`, the element it styles last. */
export interface Selector {
  compounds: Compound[];
  /** how each compound stands to the one before it; one for a selector inside `:has()` that starts with one */
  combinators: Combinator[];
  /** `:has(> img)`: what the first compound has to be to the element itself */
  leading: Combinator | null;
  /** `before`, `after`, `placeholder`, …: a part of the element */
  part: string | null;
}

/** Counted as CSS does: ids, then classes, attributes and states, then tags and parts. */
export type Weight = readonly [number, number, number];

const OLD_PARTS = new Set(['before', 'after', 'first-line', 'first-letter']);
const LISTS = new Set(['is', 'where', 'not', 'has', 'matches', '-webkit-any', '-moz-any', 'host', 'host-context', 'slotted', 'global', 'local']);

/** Splits at a character outside brackets and strings. */
export function splitOutside(text: string, at: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === '\\') i++;
    else if (c === '"' || c === "'") {
      const end = closing(text, i);
      i = end;
    } else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === at && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** The place of the quote that ends the string which starts at `from`. */
export function closing(text: string, from: number): number {
  const quote = text.charAt(from);
  let i = from + 1;
  while (i < text.length && text.charAt(i) !== quote) i += text.charAt(i) === '\\' ? 2 : 1;
  return i;
}

export function unescape(name: string): string {
  return name.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|(.))/g, (_, code: string | undefined, c: string | undefined) => (code ? String.fromCodePoint(Number.parseInt(code, 16)) : (c ?? '')));
}

/** Reads a list of selectors. Null when any of them is not one: CSS then drops the whole rule. */
export function parseSelectors(text: string, relative = false): Selector[] | null {
  const out: Selector[] = [];
  for (const one of splitOutside(text, ',')) {
    const selector = parseSelector(one, relative);
    if (!selector) return null;
    out.push(selector);
  }
  return out;
}

const NAME = /^-?-?(?:[A-Za-z_\u0080-\uffff]|\\[0-9a-fA-F]{1,6}\s?|\\.)(?:[\w\u0080-\uffff-]|\\[0-9a-fA-F]{1,6}\s?|\\.)*|^--(?:[\w\u0080-\uffff-]|\\.)*/;
const empty = (): Compound => ({ tag: null, ids: [], classes: [], attributes: [], pseudos: [] });
export const isEmpty = (c: Compound): boolean => !c.tag && !c.ids.length && !c.classes.length && !c.attributes.length && !c.pseudos.length;

function parseSelector(text: string, relative: boolean): Selector | null {
  const out: Selector = { compounds: [], combinators: [], leading: null, part: null };
  let current = empty();
  let started = false;
  let at = 0;
  const end = (combinator: Combinator): boolean => {
    if (!started) {
      if (out.compounds.length || !relative) return false;
      out.leading = combinator;
      return true;
    }
    out.compounds.push(current);
    out.combinators.push(combinator);
    current = empty();
    started = false;
    return true;
  };
  while (at < text.length) {
    const rest = text.slice(at);
    const gap = /^\s*([>+~])\s*|^\s+/.exec(rest);
    if (gap) {
      at += gap[0].length;
      if (at >= text.length) break;
      if (!gap[1] && !started) continue;
      if (!end((gap[1] ?? ' ') as Combinator)) return null;
      continue;
    }
    const c = rest.charAt(0);
    if (out.part && c !== ':') return null;
    started = true;
    if (c === '*') {
      at++;
      if (text.charAt(at) === '|') at++;
      continue;
    }
    if (c === '&') {
      current.pseudos.push({ name: 'scope', of: null, argument: null });
      at++;
      continue;
    }
    if (c === '.' || c === '#') {
      const name = NAME.exec(rest.slice(1))?.[0];
      if (!name) return null;
      (c === '.' ? current.classes : current.ids).push(unescape(name));
      at += name.length + 1;
      continue;
    }
    if (c === '[') {
      const close = bracketEnd(rest, 0);
      const test = attributeTest(rest.slice(1, close));
      if (!test) return null;
      current.attributes.push(test);
      at += close + 1;
      continue;
    }
    if (c === ':') {
      const isPart = rest.charAt(1) === ':';
      const from = isPart ? 2 : 1;
      const name = NAME.exec(rest.slice(from))?.[0]?.toLowerCase();
      if (!name) return null;
      let length = from + name.length;
      let inside: string | null = null;
      if (rest.charAt(length) === '(') {
        const close = bracketEnd(rest, length);
        inside = rest.slice(length + 1, close).trim();
        length = close + 1;
      }
      at += length;
      if (isPart || OLD_PARTS.has(name)) {
        out.part = name;
        continue;
      }
      if (inside !== null && LISTS.has(name)) {
        const of = parseSelectors(inside, name === 'has');
        if (!of) {
          // `:is()` and `:where()` leave out what they cannot read
          if (name !== 'is' && name !== 'where') return null;
          current.pseudos.push({ name, of: splitOutside(inside, ',').flatMap((s) => parseSelectors(s) ?? []), argument: null });
          continue;
        }
        current.pseudos.push({ name: /any$|matches/.test(name) ? 'is' : name, of, argument: null });
      } else current.pseudos.push({ name, of: null, argument: inside });
      continue;
    }
    const tag = NAME.exec(rest)?.[0];
    if (!tag) return null;
    current.tag = tag.toLowerCase();
    at += tag.length;
  }
  if (!started) return null;
  out.compounds.push(current);
  return out;
}

function bracketEnd(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === '\\') i++;
    else if (c === '"' || c === "'") i = closing(text, i);
    else if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && --depth === 0) return i;
  }
  return text.length;
}

function attributeTest(text: string): AttributeTest | null {
  const m = /^\s*([\w:|\\-]+)\s*(?:([~|^$*]?=)\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|((?:[^\s\]"'\\]|\\.)+))\s*([iIsS])?\s*)?$/.exec(text);
  if (!m) return null;
  return { name: unescape(m[1] ?? '').toLowerCase(), operator: (m[2] as AttributeTest['operator']) ?? null, value: unescape(m[3] ?? m[4] ?? m[5] ?? ''), ignoreCase: m[6]?.toLowerCase() === 'i' };
}

const add = (a: Weight, b: Weight): Weight => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const compareWeight = (a: Weight, b: Weight): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

export function weightOf(selector: Selector): Weight {
  let weight: Weight = [0, 0, selector.part ? 1 : 0];
  for (const c of selector.compounds) {
    weight = add(weight, [c.ids.length, c.classes.length + c.attributes.length, c.tag ? 1 : 0]);
    for (const p of c.pseudos) {
      if (p.name === 'where' || p.name === 'scope') continue;
      if (p.of && p.name !== 'host' && p.name !== 'global' && p.name !== 'local') weight = add(weight, p.of.map(weightOf).sort((a, b) => compareWeight(b, a))[0] ?? [0, 0, 0]);
      else if (p.of) weight = add(weight, p.of.map(weightOf).sort((a, b) => compareWeight(b, a))[0] ?? [0, 0, 0]);
      else weight = add(weight, [0, 1, 0]);
    }
  }
  return weight;
}

/** Whether a selector or anything in it passes a test on its compounds. */
export function someCompound(selector: Selector, test: (compound: Compound) => boolean): boolean {
  return selector.compounds.some((c) => test(c) || c.pseudos.some((p) => p.of?.some((s) => someCompound(s, test))));
}

/** The class a rule is written for: the first one its last part names, also inside `:is(.peer:invalid ~ .peer-invalid\\:block)`. */
export function classOf({ compounds }: Selector): string | null {
  const last = compounds[compounds.length - 1];
  if (last?.classes[0] !== undefined) return last.classes[0];
  for (const { name, of } of last?.pseudos ?? []) {
    if (name !== 'is' && name !== 'where') continue;
    for (const one of of ?? []) {
      const found = classOf(one);
      if (found !== null) return found;
    }
  }
  return null;
}

/** Whether a rule says itself what it is for. `.list > *` does not: it is for whatever stands in the list. */
export function namesItself({ compounds }: Selector): boolean {
  const last = compounds[compounds.length - 1];
  if (!last) return false;
  return last.classes.length + last.ids.length + last.attributes.length > 0 || last.tag !== null || last.pseudos.some(({ name, of }) => (name === 'is' || name === 'where') && !!of?.some(namesItself));
}
