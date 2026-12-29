import { closing, parseSelectors, splitOutside, weightOf, type Selector, type Weight } from './selector.js';
import { parseValue, type Part } from './value.js';

/** A style sheet as a flat list of rules in the order the cascade counts them, nesting and layers worked out. */

export interface Declaration {
  /** in lower case; variables as written */
  name: string;
  value: Part[];
  important: boolean;
  line: number;
}

/** `@media`, `@container` and `@supports` around a rule: all must hold. */
export interface Around {
  kind: 'media' | 'container' | 'supports';
  query: string;
}

export interface Rule {
  selector: Selector;
  weight: Weight;
  around: Around[];
  /** the cascade layer, by its place among the layers; null for rules in none, which win over all that are */
  layer: string | null;
  declarations: Declaration[];
  /** its place in all sheets */
  order: number;
  origin: 'browser' | 'author';
  /** the file it stands in, when it is one of the project's */
  file: string | null;
  line: number;
}

export interface Keyframe {
  /** 0 to 1 */
  at: number;
  declarations: Declaration[];
}

/** What `@property` says of a variable: its value when nobody sets it, and whether children take it over. */
export interface Registered {
  initial: Part[] | null;
  inherits: boolean;
}

export interface FontFace {
  family: string;
  src: string;
  weight: string;
  style: string;
}

const keysFor = ({ selector, declarations }: Rule): string[] => declarations.map(({ name, value }) => JSON.stringify([selector, name, value]));

export class Sheets {
  readonly rules: Rule[] = [];
  readonly keyframes = new Map<string, Keyframe[]>();
  readonly properties = new Map<string, Registered>();
  readonly fonts: FontFace[] = [];
  /** what classes of a CSS module take over from others: `composes: card from './card.module.css'` */
  readonly composed: { name: string; from: string | null; names: string[] }[] = [];
  private readonly layers: string[] = [];
  private order = 0;

  /** The place of a layer: later ones win; what is in no layer wins over all of them. */
  rank(layer: string | null): number {
    if (layer === null) return this.layers.length;
    const at = this.layers.indexOf(layer);
    return at === -1 ? 0 : at;
  }

  add(css: string, options: { origin?: Rule['origin']; file?: string | null; rename?: (name: string) => string } = {}): void {
    const { origin = 'author', file = null, rename } = options;
    const reader = new Reader(css);
    const walk = (nodes: readonly Node[], within: { selectors: string[] | null; around: Around[]; layer: string | null }): void => {
      let own: Declaration[] = [];
      let line = 0;
      const flush = (): void => {
        if (!own.length) return;
        for (const text of within.selectors ?? []) {
          for (const selector of parseSelectors(text) ?? []) {
            if (rename) renameClasses(selector, rename);
            this.rules.push({ selector, weight: weightOf(selector), around: within.around, layer: within.layer, declarations: own, order: this.order++, origin, file, line });
          }
        }
        own = [];
      };
      for (const node of nodes) {
        if (node.kind === 'declaration') {
          if (node.name.toLowerCase() === 'composes') {
            this.compose(within.selectors ?? [], node.value);
            continue;
          }
          if (!own.length) line = node.line;
          const value = parseValue(node.value);
          // `font: 600 14px/1 inherit`: these words stand alone or the browser reads none of it
          if (value.length > 1 && !node.name.startsWith('--') && value.some((part) => part.type === 'word' && /^(?:inherit|initial|unset|revert|revert-layer)$/i.test(part.text))) continue;
          own.push({ name: node.name.startsWith('--') ? node.name : node.name.toLowerCase(), value, important: node.important, line: node.line });
          continue;
        }
        flush();
        if (node.kind === 'rule') {
          walk(node.children, { ...within, selectors: nested(node.prelude, within.selectors) });
          continue;
        }
        this.at(node, within, walk);
      }
      flush();
    };
    walk(reader.nodes(), { selectors: null, around: [], layer: null });
  }

  private readonly reset = new Set<string>();

  /** Tells which declarations for tags are those of a reset, such as Tailwind's preflight. */
  knowReset(css: string): void {
    const sheets = new Sheets();
    sheets.add(css);
    for (const rule of sheets.rules) for (const key of keysFor(rule)) this.reset.add(key);
  }

  /** Whether a rule says nothing that the reset does not say. */
  isReset(rule: Rule): boolean {
    return this.reset.size > 0 && keysFor(rule).every((key) => this.reset.has(key));
  }

  /** `composes` is no style: it adds more classes to what the module gives for a class. */
  private compose(selectors: readonly string[], value: string): void {
    const [, names = '', from = null] = /^([\s\S]*?)(?:\s+from\s+([\s\S]+))?$/.exec(value.trim()) ?? [];
    for (const text of selectors) {
      const name = /^\.([\w-]+)$/.exec(text.trim())?.[1];
      if (name) this.composed.push({ name, from: from?.replace(/^["']|["']$/g, '') ?? null, names: names.split(/[\s,]+/).filter(Boolean) });
    }
  }

  private at(node: AtNode, within: { selectors: string[] | null; around: Around[]; layer: string | null }, walk: (nodes: readonly Node[], within: { selectors: string[] | null; around: Around[]; layer: string | null }) => void): void {
    const { name, prelude, children } = node;
    if (name === 'layer') {
      const named = splitOutside(prelude, ',').map((l) => (within.layer ? `${within.layer}.${l}` : l));
      if (!children) {
        for (const layer of named) this.layer(layer);
        return;
      }
      const layer = named[0] ?? `${within.layer ? `${within.layer}.` : ''}(${this.layers.length})`;
      this.layer(layer);
      walk(children, { ...within, layer });
      return;
    }
    if (!children) return;
    if (name === 'media' || name === 'container' || name === 'supports') return walk(children, { ...within, around: [...within.around, { kind: name, query: prelude }] });
    if (name === 'keyframes' || name === '-webkit-keyframes') {
      const id = prelude.replace(/^["']|["']$/g, '');
      if (name === 'keyframes' || !this.keyframes.has(id)) this.keyframes.set(id, frames(children));
      return;
    }
    const held = (wanted: string): string => children.flatMap((c) => (c.kind === 'declaration' && c.name.toLowerCase() === wanted ? [c.value] : [])).pop() ?? '';
    if (name === 'property') {
      const initial = held('initial-value');
      const has = children.some((c) => c.kind === 'declaration' && c.name === 'initial-value');
      this.properties.set(prelude, { initial: has && initial !== 'initial' ? parseValue(initial) : null, inherits: held('inherits') !== 'false' });
      return;
    }
    if (name === 'font-face') {
      this.fonts.push({ family: held('font-family').replace(/^["']|["']$/g, ''), src: held('src'), weight: held('font-weight') || '400', style: held('font-style') || 'normal' });
      return;
    }
    // `@scope`, `@starting-style`, `@page` and what a tool left behind say nothing about how an element looks at rest
    if (name === 'scope') walk(children, within);
  }

  private layer(name: string): void {
    // a layer stands where it is first named, and what is in it before what follows it directly
    const parts = name.split('.');
    for (let i = 1; i <= parts.length; i++) {
      const own = parts.slice(0, i).join('.');
      if (this.layers.includes(own)) continue;
      const parent = parts.slice(0, i - 1).join('.');
      const at = parent ? this.layers.indexOf(parent) : this.layers.length;
      this.layers.splice(at === -1 ? this.layers.length : at, 0, own);
    }
  }
}

/** The selectors of a rule inside another: `&` is the outer one, and without it the inner stands below the outer. */
function nested(prelude: string, outer: readonly string[] | null): string[] {
  const own = splitOutside(prelude, ',');
  if (!outer) return own;
  const parent = outer.length === 1 && !/[\s>+~]/.test(outer[0] ?? ' ') ? (outer[0] ?? '') : `:is(${outer.join(', ')})`;
  return own.map((s) => {
    if (!hasAmpersand(s)) return `${parent} ${s}`;
    // `.a &` keeps the tag of the outer selector readable only inside `:is()`
    return replaceAmpersand(s, parent);
  });
}

const hasAmpersand = (s: string): boolean => replaceAmpersand(s, '') !== s;

function replaceAmpersand(text: string, by: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === '\\') {
      out += c + text.charAt(++i);
    } else if (c === '"' || c === "'") {
      const end = closing(text, i);
      out += text.slice(i, end + 1);
      i = end;
    } else if (c === '&') {
      // `a&` or `&a`: a tag beside a tag cannot be written, so the outer goes into `:is()`
      const touches = /[\w-]/.test(out.slice(-1)) || (/^[A-Za-z]/.test(by) && !!out && !/[\s>+~(,]$/.test(out));
      out += touches ? `:is(${by})` : by;
    } else out += c;
  }
  return out;
}

function renameClasses(selector: Selector, rename: (name: string) => string, inGlobal = false): void {
  for (const compound of selector.compounds) {
    if (!inGlobal) compound.classes = compound.classes.map(rename);
    for (const pseudo of compound.pseudos) for (const s of pseudo.of ?? []) renameClasses(s, rename, inGlobal || pseudo.name === 'global');
    // `:global(.x)` of a CSS module is `.x` for the whole page
    for (const pseudo of compound.pseudos) if (pseudo.name === 'global' || pseudo.name === 'local') pseudo.name = 'is';
  }
}

function frames(nodes: readonly Node[]): Keyframe[] {
  const out: Keyframe[] = [];
  for (const node of nodes) {
    if (node.kind !== 'rule') continue;
    const declarations = node.children.flatMap((c): Declaration[] => (c.kind === 'declaration' ? [{ name: c.name.toLowerCase(), value: parseValue(c.value), important: false, line: c.line }] : []));
    for (const stop of node.prelude.split(',')) {
      const text = stop.trim().toLowerCase();
      const at = text === 'from' ? 0 : text === 'to' ? 1 : Number.parseFloat(text) / 100;
      if (Number.isNaN(at)) continue;
      const same = out.find((f) => f.at === at);
      if (same) same.declarations = [...same.declarations, ...declarations];
      else out.push({ at, declarations });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

type Node =
  | { kind: 'declaration'; name: string; value: string; important: boolean; line: number }
  | { kind: 'rule'; prelude: string; children: Node[]; line: number }
  | AtNode;
interface AtNode {
  kind: 'at';
  name: string;
  prelude: string;
  children: Node[] | null;
  line: number;
}

/** Reads CSS syntax: rules, at-rules and declarations, nested as they are written. */
class Reader {
  private at = 0;
  private readonly text: string;

  constructor(css: string) {
    // comments go, line breaks inside them stay so that lines are counted right
    this.text = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (c) => c.replace(/[^\n]/g, ' '));
  }

  nodes(inside = false): Node[] {
    const out: Node[] = [];
    while (this.at < this.text.length) {
      const c = this.text.charAt(this.at);
      if (/[\s;]/.test(c)) {
        this.at++;
        continue;
      }
      if (c === '}') {
        this.at++;
        if (inside) return out;
        continue;
      }
      if (this.text.startsWith('<!--', this.at) || this.text.startsWith('-->', this.at)) {
        this.at += c === '<' ? 4 : 3;
        continue;
      }
      const line = this.line();
      const { text, end } = this.until();
      if (c === '@') {
        const [, name = '', prelude = ''] = /^@([\w-]+)\s*([\s\S]*)$/.exec(text) ?? [];
        this.at = end + 1;
        const children = this.text.charAt(end) === '{' ? this.nodes(true) : null;
        if (this.text.charAt(end) === '}') this.at = end;
        out.push({ kind: 'at', name: name.toLowerCase(), prelude: prelude.trim(), children, line });
        continue;
      }
      if (this.text.charAt(end) === '{') {
        this.at = end + 1;
        out.push({ kind: 'rule', prelude: text.trim(), children: this.nodes(true), line });
        continue;
      }
      this.at = this.text.charAt(end) === '}' ? end : end + 1;
      const colon = text.indexOf(':');
      if (colon <= 0) continue;
      const important = /!\s*important\s*$/i.test(text);
      out.push({ kind: 'declaration', name: text.slice(0, colon).trim(), value: text.slice(colon + 1).replace(/!\s*important\s*$/i, '').trim(), important, line });
    }
    return out;
  }

  /** The text up to the `{`, `;` or `}` that ends it. A `{` in the value of a variable belongs to the value. */
  private until(): { text: string; end: number } {
    const from = this.at;
    let depth = 0;
    let i = from;
    const isVariable = this.text.startsWith('--', from) && /^--[\w-]+\s*:/.test(this.text.slice(from, from + 200));
    for (; i < this.text.length; i++) {
      const c = this.text.charAt(i);
      if (c === '\\') i++;
      else if (c === '"' || c === "'") i = closing(this.text, i);
      else if (c === '(' || c === '[' || (c === '{' && isVariable)) depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === '}' && isVariable && depth > 0) depth--;
      else if (depth <= 0 && (c === '{' || c === ';' || c === '}')) break;
    }
    return { text: this.text.slice(from, i), end: i };
  }

  private counted = { at: 0, line: 1 };
  private line(): number {
    for (; this.counted.at < this.at; this.counted.at++) if (this.text.charAt(this.counted.at) === '\n') this.counted.line++;
    return this.counted.line;
  }
}
