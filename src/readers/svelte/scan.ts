import type { AST } from 'svelte/compiler';
import * as t from '@babel/types';
import { declaredBy, namesOf } from '../../form/scope.js';
import { innerParts, isTag, type Code, type Fragment, type Given, type Part, type Tag } from './nodes.js';
import type { TemplateCode, ValuePart } from './parse.js';
import type { TemplatePiece } from './uses.js';

/** One `bind:this`: the code that names what it fills, and where the element stands. */
export interface Filled {
  code: t.Expression;
  at: Given;
  /** under a condition, so the element can come and go */
  inBlock: boolean;
  /** in a list, where each row has one */
  inList: boolean;
  component: boolean;
}

/** What the script has to know of the template before it is read: which names the template uses and how. */
export interface Scan {
  pieces: TemplatePiece[];
  refs: Filled[];
  /** the snippets declared in the template, by name */
  snippets: Map<string, AST.SnippetBlock>;
  /** names shown with `{@render}`, with how many values the most generous call gives */
  rendered: Map<string, number>;
  /** the slots of a component of Svelte 4, with whether it gives values to them */
  slots: Map<string, boolean>;
}

const BLOCKS = new Set(['IfBlock', 'EachBlock', 'AwaitBlock', 'KeyBlock', 'SnippetBlock']);

interface At {
  locals: ReadonlySet<string>;
  inBlock: boolean;
  inList: boolean;
}

export function scanTemplate(fragment: Fragment, code: TemplateCode): Scan {
  const scan: Scan = { pieces: [], refs: [], snippets: new Map(), rendered: new Map(), slots: new Map() };
  new Scanner(scan, code).fragment(fragment, { locals: new Set(), inBlock: false, inList: false });
  return scan;
}

class Scanner {
  constructor(
    private readonly scan: Scan,
    private readonly code: TemplateCode,
  ) {}

  fragment(fragment: Fragment, at: At): void {
    const own = new Set(at.locals);
    for (const n of fragment.nodes) {
      if (n.type === 'ConstTag') namesOfConst(n, this.code).forEach((name) => own.add(name));
      if (n.type === 'SnippetBlock') own.add(n.expression.name);
    }
    for (const n of fragment.nodes) this.part(n, { ...at, locals: own });
  }

  private add(place: unknown, at: At, more: Partial<TemplatePiece> = {}): t.Expression {
    const node = this.code.expression(place as Code);
    this.scan.pieces.push({ node, locals: at.locals, handler: false, bound: false, ...more });
    return node;
  }

  private with(at: At, ...patterns: (t.Node | null)[]): At {
    return { ...at, locals: new Set([...at.locals, ...patterns.flatMap((p) => (p ? namesOf(p) : []))]), inBlock: true };
  }

  private part(n: Part, at: At): void {
    const inner = { ...at, inBlock: at.inBlock || BLOCKS.has(n.type) };
    switch (n.type) {
      case 'ExpressionTag':
      case 'HtmlTag':
        this.add(n.expression, at);
        return;
      case 'RenderTag': {
        const node = this.add(n.expression, at);
        const callee = t.isCallExpression(node) || t.isOptionalCallExpression(node) ? node.callee : null;
        if (t.isIdentifier(callee)) this.scan.rendered.set(callee.name, Math.max(this.scan.rendered.get(callee.name) ?? 0, (node as t.CallExpression).arguments.length));
        return;
      }
      case 'ConstTag': {
        const declaration = this.code.declaration(n.declaration as unknown as Code);
        for (const d of declaration?.declarations ?? []) if (d.init) this.scan.pieces.push({ node: d.init, locals: at.locals, handler: false, bound: false });
        return;
      }
      case 'IfBlock':
        this.add(n.test, at);
        break;
      case 'KeyBlock':
        this.add(n.expression, at);
        break;
      case 'EachBlock': {
        this.add(n.expression, at);
        const row = { ...this.with(at, n.context ? this.code.pattern(n.context as unknown as Code) : null, n.index ? t.identifier(n.index) : null), inList: true };
        if (n.key) this.add(n.key, row);
        this.fragment(n.body, row);
        if (n.fallback) this.fragment(n.fallback, inner);
        return;
      }
      case 'AwaitBlock':
        this.add(n.expression, at);
        if (n.pending) this.fragment(n.pending, inner);
        if (n.then) this.fragment(n.then, this.with(at, n.value ? this.code.pattern(n.value as unknown as Code) : null));
        if (n.catch) this.fragment(n.catch, this.with(at, n.error ? this.code.pattern(n.error as unknown as Code) : null));
        return;
      case 'SnippetBlock':
        this.scan.snippets.set(n.expression.name, n);
        this.fragment(n.body, this.with(at, ...n.parameters.map((p) => this.code.pattern(p as unknown as Code))));
        return;
    }
    if (isTag(n)) return this.tag(n, inner);
    innerParts(n).forEach((f) => this.fragment(f, inner));
  }

  private tag(el: Tag, at: At): void {
    const component = el.type === 'Component' || el.type === 'SvelteComponent' || el.type === 'SvelteSelf';
    if ('expression' in el && el.expression) this.add(el.expression, at);
    if ('tag' in el && el.tag && typeof el.tag !== 'string') this.add(el.tag, at);
    if (el.type === 'SlotElement') {
      const name = el.attributes.find((a): a is AST.Attribute => a.type === 'Attribute' && a.name === 'name');
      const slot = name ? (textOf(name) ?? 'default') : 'default';
      this.scan.slots.set(slot, this.scan.slots.get(slot) === true || el.attributes.some((a) => a !== name && !(a.type === 'Attribute' && a.name === 'slot')));
    }
    const names = el.name.split('.')[0]!;
    if (component && el.type === 'Component') this.scan.pieces.push({ node: t.identifier(names), locals: at.locals, handler: false, bound: false });
    const given: string[] = [];
    for (const a of el.attributes) given.push(...this.given(a, el, component, at));
    if ('fragment' in el) this.fragment(el.fragment, { ...at, locals: new Set([...at.locals, ...given]) });
  }

  /** Looks at one thing written on a tag; gives the names it declares for what is inside. */
  private given(a: Given, el: Tag, component: boolean, at: At): string[] {
    switch (a.type) {
      case 'Attribute':
        for (const v of valuesOf(a)) this.add(v, at, component ? { given: { tag: el.name, prop: a.name } } : { handler: /^on/.test(a.name) });
        break;
      case 'SpreadAttribute':
        this.add(a.expression, at);
        break;
      case 'AttachTag':
        this.add(a.expression, at, { handler: true });
        break;
      case 'OnDirective':
        if (a.expression) this.add(a.expression, at, component ? { handler: true, given: { tag: el.name, prop: `on${a.name}` } } : { handler: true });
        break;
      case 'BindDirective':
        if (a.name === 'this') this.scan.refs.push({ code: this.code.expression(a.expression as unknown as Code), at: a, inBlock: at.inBlock, inList: at.inList, component });
        else this.add(a.expression, at, { bound: true });
        break;
      case 'StyleDirective':
        for (const v of valuesOf(a)) this.add(v, at);
        if (a.value === true) this.scan.pieces.push({ node: t.identifier(a.name), locals: at.locals, handler: false, bound: false });
        break;
      case 'LetDirective':
        return a.expression ? namesOf(this.code.pattern(a.expression as unknown as Code)) : [a.name];
      case 'UseDirective':
      case 'TransitionDirective':
      case 'AnimateDirective':
        this.scan.pieces.push({ node: t.identifier(a.name.split('.')[0]!), locals: at.locals, handler: true, bound: false });
        if (a.expression) this.add(a.expression, at);
        break;
      case 'ClassDirective':
        this.add(a.expression, at);
        break;
    }
    void el;
    return [];
  }
}

/** The code in an attribute's value, piece by piece. */
function valuesOf(a: { value: unknown }): Code[] {
  const { value } = a as { value: true | ValuePart | ValuePart[] };
  if (value === true) return [];
  return (Array.isArray(value) ? value : [value]).flatMap((v) => (v.type === 'ExpressionTag' ? [v.expression] : []));
}

/** An attribute written as plain text, or null for one with code in it. */
export function textOf(a: AST.Attribute): string | null {
  const parts = a.value === true ? [] : Array.isArray(a.value) ? a.value : [a.value];
  return parts.every((p) => p.type === 'Text') ? parts.map((p) => (p as AST.Text).data).join('') : null;
}

export function namesOfConst(n: AST.ConstTag, code: TemplateCode): string[] {
  const declaration = code.declaration(n.declaration as unknown as Code);
  return declaration ? declaredBy(declaration) : [];
}
