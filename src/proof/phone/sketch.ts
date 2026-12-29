import * as t from '@babel/types';
import type { At, FormAttr, FormNode } from '../../form/types.js';
import { attributeName } from '../../readers/react/attributes.js';

/**
 * A drawing may stand in a phone's file as its text, for a reader of SVG to draw: `` svg={`<svg viewBox="0 0 9 9">…</svg>`} ``.
 * Here it is read back into elements, so that it is compared like any other drawing. Values may be code (`x="${left}"`),
 * and so may parts that are only there at times (`${soft ? '<feOffset dx="1"/>' : ''}`). Null for a text that is no whole
 * drawing, or holds code whose place is not clear.
 */
export function drawingOf(text: t.Expression, at: At): Extract<FormNode, { kind: 'element' }> | null {
  const nodes = nodesOf(text, at);
  const [root] = nodes ?? [];
  return nodes?.length === 1 && root?.kind === 'element' && root.tag === 'svg' ? root : null;
}

/** One character for each piece of code, from the private use area: its number among the pieces is added to this. */
const CODE = 0xe000;
const PIECE = /[\ue000-\uf8ff]/;

function nodesOf(text: t.Expression, at: At): FormNode[] | null {
  if (t.isStringLiteral(text)) return PIECE.test(text.value) ? null : new Reader(text.value, [], at).all();
  if (!t.isTemplateLiteral(text)) return null;
  const words = text.quasis.map((q) => q.value.cooked ?? null);
  if (words.some((w) => w === null || PIECE.test(w)) || text.expressions.length > 0xf8ff - CODE) return null;
  return new Reader(words.map((w, i) => (i ? String.fromCharCode(CODE + i - 1) : '') + w).join(''), text.expressions as t.Expression[], at).all();
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'" };

class Reader {
  private index = 0;
  constructor(
    private readonly text: string,
    private readonly codes: readonly t.Expression[],
    private readonly at: At,
  ) {}

  /** All of the text as nodes; null when something of it is left. */
  all(): FormNode[] | null {
    const nodes = this.nodes();
    return nodes && this.index === this.text.length ? nodes : null;
  }

  private take(what: RegExp): RegExpExecArray | null {
    const found = new RegExp(what.source, 'y');
    found.lastIndex = this.index;
    const match = found.exec(this.text);
    if (match) this.index = found.lastIndex;
    return match;
  }

  private nodes(): FormNode[] | null {
    const made: FormNode[] = [];
    for (;;) {
      this.take(/\s+/);
      const code = this.take(PIECE);
      const node = code ? this.piece(this.codes[code[0].charCodeAt(0) - CODE]!) : this.text[this.index] === '<' && this.text[this.index + 1] !== '/' ? this.element() : undefined;
      if (node === undefined) return made;
      if (node === null) return null;
      made.push(node);
    }
  }

  /** Code between elements: one text or another. */
  private piece(code: t.Expression): FormNode | null {
    if (!t.isConditionalExpression(code)) return null;
    const [yes, no] = [nodesOf(code.consequent, this.at), nodesOf(code.alternate, this.at)];
    return yes && no && { kind: 'when', branches: [{ test: code.test, children: yes }, { test: null, children: no }], at: this.at };
  }

  private element(): FormNode | null {
    const tag = this.take(/<([A-Za-z][\w:-]*)/)?.[1];
    if (!tag) return null;
    const attrs: FormAttr[] = [];
    for (let one = this.take(/\s+([\w:-]+)="([^"<]*)"/); one; one = this.take(/\s+([\w:-]+)="([^"<]*)"/)) attrs.push({ name: attributeName(one[1]!, tag), value: this.value(one[2]!), at: this.at });
    const made: Extract<FormNode, { kind: 'element' }> = { kind: 'element', tag, attrs, events: [], ref: null, motion: null, children: [], at: this.at };
    if (this.take(/\s*\/>/)) return made;
    if (!this.take(/\s*>/)) return null;
    const children = this.nodes();
    if (!children || this.take(/<\/([\w:-]+)\s*>/)?.[1] !== tag) return null;
    return { ...made, children };
  }

  /** The value of an attribute: a text, the code that gives it, or a text with code in it. */
  private value(written: string): t.Expression {
    const parts = written.split(new RegExp(`(${PIECE.source})`)).map((p, i) => (i % 2 ? this.codes[p.charCodeAt(0) - CODE]! : p.replace(/&(\w+);/g, (all, name: string) => ENTITIES[name] ?? all)));
    const [first, code, last] = parts;
    if (parts.length === 1) return t.stringLiteral(first as string);
    if (parts.length === 3 && first === '' && last === '') return code as t.Expression;
    const words = parts.filter((_, i) => i % 2 === 0) as string[];
    return t.templateLiteral(words.map((w, i) => t.templateElement({ raw: w.replace(/[\\`]|\$\{/g, '\\$&'), cooked: w }, i === words.length - 1)), parts.filter((_, i) => i % 2 === 1) as t.Expression[]);
  }
}
