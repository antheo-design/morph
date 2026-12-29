import type { AttributeNode, DirectiveNode, ElementNode, InterpolationNode, SimpleExpressionNode, TemplateChildNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import type { SFCTemplateBlock } from '@vue/compiler-sfc';
import { parseTemplateExpression, parseTemplatePattern, parseTemplateStatements, type Start } from '../../form/live/script.js';
import { blockAt } from './parse.js';
import type { Report } from './report.js';
import { rewriteNames } from '../../form/rename.js';
import { inScope } from '../../form/scope.js';
import { camelize } from './names.js';
import { id, standsAt, isMember } from '../../form/live/tree.js';

/** Vue's node types are a TypeScript enum of numbers; these are the ones a parsed template holds. */
export const NODE = { element: 1, text: 2, comment: 3, interpolation: 5, attribute: 6, directive: 7 } as const;
export const TAG = { element: 0, component: 1, slot: 2, template: 3 } as const;

/** What the code in a directive or `{{ }}` is. */
export type Written =
  | { is: 'expression'; node: t.Expression }
  /** an inline handler of several statements */
  | { is: 'statements'; body: t.Statement[] }
  /** what a slot is given: `#item="{ row }"` */
  | { is: 'params'; params: t.Function['params'] }
  /** `v-for`: the source, and up to three names */
  | { is: 'for'; source: t.Expression; aliases: (t.Function['params'][number] | null)[] };

/** One piece of code in a template, with the names that lists and slots declare around it. */
export interface Piece {
  written: Written;
  /** Vue draws the page again when something it reads changes */
  tracked: boolean;
  /** it runs when an event does (`v-on`) */
  listener: boolean;
  /** the prop of a component it is given to (`:on-close="close"`) */
  given: { tag: string; prop: string } | null;
  locals: ReadonlySet<string>;
}

/** A template with the code in it parsed: the reader looks at it twice, first for how refs are used, then to read it. */
export class Markup {
  readonly nodes: TemplateChildNode[];
  private readonly code = new Map<DirectiveNode | InterpolationNode, Written>();
  private readonly args = new Map<DirectiveNode, t.Expression>();
  /** the elements with `ref="name"`, and whether each is inside a `v-for` */
  readonly refs = new Map<string, { inList: boolean; node: ElementNode }[]>();
  /** elements Vue makes anew while the page stays (`:key`, `<component :is>`), with everything inside them */
  readonly remade = new WeakSet<ElementNode>();

  constructor(
    template: SFCTemplateBlock | null,
    private readonly typescript: boolean,
    private readonly report: Report,
  ) {
    this.nodes = [];
    if (!template) return;
    if (template.src || (template.lang && template.lang !== 'html')) {
      const why = template.src ? `is in another file (${template.src})` : `is written in ${template.lang}`;
      report.lose('vue-template-language', `The template ${why}, which this reader does not open.`, blockAt(template, report.file));
      return;
    }
    this.nodes = template.ast?.children ?? [];
    this.nodes.forEach((n) => this.take(n, false));
  }

  written(node: DirectiveNode | InterpolationNode): Written | null {
    return this.code.get(node) ?? null;
  }

  /** The expression that names a directive's argument while the page runs (`:[key]`). */
  argument(node: DirectiveNode): t.Expression | null {
    return this.args.get(node) ?? null;
  }

  /** Gives names of the component the names its script has for them, wherever no list or slot declares the name anew. */
  rename(names: ReadonlyMap<string, string>): void {
    for (const { written, locals } of [...this.pieces()]) {
      for (const root of codeOf(written)) {
        rewriteNames(root, (name, scope, role) => (role === 'declare' || locals.has(name) || inScope(scope, name) ? null : (names.get(name) ?? null)));
      }
    }
  }

  /** Every piece of code in the template, with the names lists and slots declare around it. */
  *pieces(): Generator<Piece> {
    yield* this.piecesOf(this.nodes, new Set());
  }

  private *piecesOf(nodes: TemplateChildNode[], locals: ReadonlySet<string>): Generator<Piece> {
    for (const n of nodes) {
      if (n.type === (NODE.interpolation as number)) {
        const written = this.code.get(n as InterpolationNode);
        if (written) yield { written, tracked: true, listener: false, given: null, locals };
      } else if (n.type === (NODE.element as number)) {
        const element = n as ElementNode;
        let inner = locals;
        for (const p of element.props) {
          const written = p.type === (NODE.directive as number) ? this.code.get(p as DirectiveNode) : null;
          if (written?.is === 'for') inner = new Set([...inner, ...written.aliases.flatMap((a) => (a ? Object.keys(t.getBindingIdentifiers(a)) : []))]);
          if (written?.is === 'params') inner = new Set([...inner, ...written.params.flatMap((a) => Object.keys(t.getBindingIdentifiers(a)))]);
        }
        for (const p of element.props) {
          if (p.type !== (NODE.directive as number)) continue;
          const directive = p as DirectiveNode;
          const written = this.code.get(directive);
          // a list's source is worked out outside the list
          if (written) {
            const name = directive.name === 'bind' && directive.arg && 'content' in directive.arg && !this.args.has(directive) ? String(directive.arg.content) : null;
            const given = name !== null && element.tagType === (TAG.component as number) ? { tag: element.tag, prop: camelize(name) } : null;
            const listener = directive.name === 'on' || (name !== null && !given && /^on[A-Z]/.test(name));
            // `:ref="menu.trigger"` gives the ref itself, and reads nothing in it
            const isRef = name === 'ref' && written.is === 'expression' && isMember(written.node);
            yield { written, tracked: directive.name !== 'on' && !isRef, listener, given, locals: written.is === 'for' ? locals : inner };
          }
          const argument = this.args.get(directive);
          if (argument) yield { written: { is: 'expression', node: argument }, tracked: true, listener: false, given: null, locals: inner };
        }
        yield* this.piecesOf(element.children, inner);
      }
    }
  }

  private take(node: TemplateChildNode, inList: boolean, remade = false): void {
    if (node.type === (NODE.comment as number)) return;
    this.report.listMarkup(node);
    if (node.type === (NODE.interpolation as number)) {
      const n = node as InterpolationNode;
      const content = n.content as SimpleExpressionNode;
      this.keep(n, () => ({ is: 'expression', node: this.expression(content) }), content.content);
      return;
    }
    if (node.type !== (NODE.element as number)) return;
    const element = node as ElementNode;
    const listed = inList || element.props.some((p) => p.type === (NODE.directive as number) && p.name === 'for');
    const anew = remade || element.tag === 'component' || element.props.some((p) => p.type === (NODE.directive as number) && p.name === 'bind' && 'arg' in p && p.arg && 'content' in p.arg && p.arg.content === 'key');
    if (anew) this.remade.add(element);
    for (const p of element.props) {
      this.report.listMarkup(p);
      if (p.type === (NODE.directive as number)) this.directive(p as DirectiveNode);
      else if (p.name === 'ref' && isAttribute(p) && p.value) {
        this.refs.set(p.value.content, [...(this.refs.get(p.value.content) ?? []), { inList: listed, node: element }]);
      }
    }
    element.children.forEach((c) => this.take(c, listed, anew));
  }

  private directive(d: DirectiveNode): void {
    const arg = d.arg as SimpleExpressionNode | undefined;
    if (arg && !arg.isStatic) {
      try {
        const node = this.expression(arg);
        this.args.set(d, node);
        this.report.list(node);
      } catch {
        this.report.loseAll('vue-syntax', `The name in brackets on ${d.rawName ?? d.name} does not parse.`, d);
      }
    }
    const exp = d.exp as SimpleExpressionNode | undefined;
    if (d.name === 'for') {
      const parts = d.forParseResult;
      if (!parts) {
        this.report.loseAll('vue-syntax', 'This v-for does not parse; it is written as "item in items".', d);
        return;
      }
      const simple = (e: unknown): SimpleExpressionNode | undefined => e as SimpleExpressionNode | undefined;
      const alias = (e: SimpleExpressionNode | undefined): t.Function['params'][number] | null => (e ? (parseTemplatePattern(e.content, this.typescript, start(e))[0] ?? null) : null);
      this.keep(d, () => ({ is: 'for', source: this.expression(simple(parts.source)!), aliases: [parts.value, parts.key, parts.index].map((a) => alias(simple(a))) }), exp?.content ?? '');
      return;
    }
    if (!exp) {
      // `:id` alone is `:id="id"`
      if (d.name === 'bind' && arg?.isStatic) {
        const node = standsAt(id(camelize(arg.content)), null);
        this.code.set(d, { is: 'expression', node });
      }
      return;
    }
    if (!exp.content.trim()) return;
    if (d.name === 'slot') this.keep(d, () => ({ is: 'params', params: parseTemplatePattern(exp.content, this.typescript, start(exp)) }), exp.content);
    else if (d.name === 'on') this.keep(d, () => this.handler(exp), exp.content);
    else this.keep(d, () => ({ is: 'expression', node: this.expression(exp) }), exp.content);
  }

  private handler(exp: SimpleExpressionNode): Written {
    try {
      return { is: 'expression', node: this.expression(exp) };
    } catch {
      return { is: 'statements', body: parseTemplateStatements(exp.content, this.typescript, start(exp)) };
    }
  }

  private expression(e: SimpleExpressionNode): t.Expression {
    return parseTemplateExpression(e.content, this.typescript, start(e));
  }

  private keep(node: DirectiveNode | InterpolationNode, parse: () => Written, code: string): void {
    try {
      const written = parse();
      this.code.set(node, written);
      if (written.is === 'expression') this.report.list(written.node);
      else if (written.is === 'statements') written.body.forEach((s) => this.report.list(s));
      else if (written.is === 'params') written.params.forEach((p) => this.report.list(p));
      else {
        this.report.list(written.source);
        written.aliases.forEach((a) => a && this.report.list(a));
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      this.report.loseAll('vue-syntax', `The code "${code.trim().slice(0, 60)}" does not parse: ${why.replace(/\s*\(\d+:\d+\)\.?$/, '')}.`, node);
    }
  }
}

/** The code of a piece, for a walk over the names in it. */
export function codeOf(w: Written): t.Node[] {
  switch (w.is) {
    case 'expression':
      return [w.node];
    case 'statements':
      return w.body;
    case 'for':
      return [w.source];
    case 'params':
      return [];
  }
}

function isAttribute(p: ElementNode['props'][number]): p is AttributeNode {
  return p.type === (NODE.attribute as number);
}

function start(e: SimpleExpressionNode): Start {
  return e.loc.start;
}
