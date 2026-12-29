import type { AST } from 'svelte/compiler';
import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { anew } from '../../form/live/branches.js';
import { componentName } from '../../form/live/attributes.js';
import type { Meaning } from '../../form/live/meaning.js';
import { bind, itemOf, only, parts, present, type Shape } from '../../form/live/shapes.js';
import { id, isFunc, isStill, isUndefined, standsAt, wrappersOf } from '../../form/live/tree.js';
import { copy, freeNames, freshName } from '../../form/rename.js';
import { namesOf, unwrap } from '../../form/scope.js';
import type { FormAttr, FormNode, FormStep } from '../../form/types.js';
import type { SvelteCode } from './code.js';
import { componentNode, slotNode } from './component-node.js';
import { elementNode } from './element.js';
import type { Code, Fragment, Part, SvelteNode } from './nodes.js';
import { isTag } from './nodes.js';
import type { TemplateCode } from './parse.js';
import type { Report } from './report.js';
import type { Site } from './site.js';
import { calledBy, readBy } from './uses.js';
import { heldBack, type Leaving } from './own-motion.js';
import type { OwnFunctions } from './own-uses.js';
import { shownIn, type Surroundings } from './whitespace.js';

/** What is declared around a point of the template, and what kind of place it is. */
export interface Around extends Surroundings {
  locals: ReadonlyMap<string, Meaning>;
  /** kinds of the locals, by their names in the form */
  shapes: ReadonlyMap<string, Shape>;
  /** under a condition, in a list or a snippet: not there from the start of the component to its end */
  inBlock: boolean;
  inList: boolean;
  leaving: Leaving | null;
  /** the snippets that are being shown around this point */
  showing: readonly string[];
}

export const TOP: Around = { locals: new Map(), shapes: new Map(), inBlock: false, inList: false, leaving: null, showing: [], element: null, svg: false, svgText: false, keeps: false };

interface Snippet {
  node: AST.SnippetBlock;
  around: Around;
}

/** What the view needs of the component it belongs to. */
export interface Owner {
  site: Site;
  template: TemplateCode;
  /** the whole template */
  fragment: Fragment;
  /** the prop a slot is, said once for each place that shows it */
  slot(name: string, args: string[], at: t.Node | SvelteNode): string;
  /** whether the component gives values to a slot in some place, so that it is called wherever it is shown */
  givesValues(slot: string): boolean;
  /** whether a name written as a tag is a component, and which */
  tag(name: string, around: Around): Tag;
  /** the functions Morph wrote into the script */
  own: OwnFunctions;
  /** what the window, the document or the body is listened to for, read as an effect */
  outside(node: Part): void;
}

export type Tag =
  /** `file`: the `.svelte` file it is, when that was handed in */
  | { is: 'component'; name: string; file: string | null }
  /** a value of the component that holds a component */
  | { is: 'value'; name: string; picks: t.Expression };

/** Reads the markup of a component into the nodes of the form. */
export class View {
  readonly report: Report;
  readonly code: SvelteCode;
  private readonly snippets = new Map<string, Snippet>();

  constructor(readonly o: Owner) {
    this.report = o.site.report;
    this.code = o.site.code;
    // a snippet that code hands on as a value: a prop of an object, one of two in a condition
    this.code.snippet = (name) => this.asValue(name);
  }

  /** The nodes of a fragment, with the constants declared in it around them. */
  nodes(fragment: Fragment, around: Around): FormNode[] {
    const { locals, children } = this.open(fragment, around);
    if (!locals.length) return children;
    return [{ kind: 'group', locals, children, at: this.at(fragment.nodes[0]!) }];
  }

  /** The names a fragment declares for what is in it: its snippets. */
  declared(fragment: Fragment, around: Around): Around {
    let inner = around;
    for (const n of fragment.nodes) if (n.type === 'SnippetBlock') inner = this.keep(n, inner);
    for (const s of this.snippets.values()) if (fragment.nodes.includes(s.node)) s.around = inner;
    return inner;
  }

  /** The same with the constants on their own, for a block that has a place for them. */
  open(fragment: Fragment, around: Around): { locals: t.VariableDeclaration[]; children: FormNode[] } {
    const { shown, aside, dropped } = shownIn(fragment, around);
    this.report.took(...dropped);
    let inner = around;
    const consts: AST.ConstTag[] = [];
    for (const n of aside) {
      if (n.type === 'SnippetBlock') inner = this.keep(n, inner);
      else if (n.type === 'ConstTag') consts.push(n);
      else if (n.type === 'DebugTag') this.report.took(n);
      else this.o.outside(n);
    }
    // a snippet sees the names declared beside it, also the ones further down
    const locals: t.VariableDeclaration[] = [];
    for (const n of consts) inner = this.constant(n, inner, locals);
    for (const s of this.snippets.values()) if (aside.includes(s.node)) s.around = inner;
    const children: FormNode[] = [];
    for (const { node, text } of shown) {
      if (node.type === 'HtmlTag' && (shown.length > 1 || around.element === null)) {
        this.report.loseAll('svelte-html-beside', 'This {@html} stands beside other markup or straight in a block; the form has it as all that is in an element, so give it an element of its own.', node);
        continue;
      }
      if (text === undefined) children.push(...this.node(node, inner));
      else {
        const last = children.at(-1);
        // two texts meet where a comment stood
        if (last?.kind === 'text') {
          last.value += text;
          this.report.took(node);
        } else if (text) children.push({ kind: 'text', value: text, at: this.at(node) });
        else this.report.took(node);
      }
    }
    return { locals, children };
  }

  at(node: SvelteNode): FormStep['at'] {
    return this.report.at(node);
  }

  /** Code of the template as the form writes it. */
  value(place: unknown, around: Around, unused = false): t.Expression {
    const node = this.o.template.expression(place as Code);
    return this.rewrite(node, around, unused);
  }

  /** Without runes Svelte draws a piece of markup again for the names written in it, and does not look into the functions it calls. */
  private overlooked(node: t.Node): void {
    const { site } = this.o;
    const written = freeNames(node);
    for (const name of calledBy(node)) {
      if (!site.uses.func(name)) continue;
      const read = readBy(name, site).find((x) => !written.has(x));
      if (!read) continue;
      this.report.loseAll('svelte-function-reads', `This calls ${name}, which reads ${read}. Svelte draws this again only for the names written here, so it goes on showing the old value when ${read} changes; hand ${read} to ${name}, or keep the value in a $: statement.`, node);
      return;
    }
  }

  rewrite<N extends t.Node>(node: N, around: Around, unused = false): N {
    if (!unused && this.o.site.legacy && !isFunc(node)) this.overlooked(node);
    return this.code.rewrite(node, { world: 'template', locals: around.locals, unused, ...(unused ? {} : { follows: true }) } as Parameters<SvelteCode['rewrite']>[1]);
  }

  meaning(node: t.Node, around: Around): Meaning | null {
    return this.code.meaning(node, { world: 'template', locals: around.locals });
  }

  shape(node: t.Expression, around: Around): Shape {
    return this.o.site.shapes.of(node, around.shapes);
  }

  /** A name for something declared in the template, beside those of the component. */
  local(name: string, around: Around, ...also: Iterable<string>[]): string {
    const { taken } = this.o.site.table;
    const inner = [...around.locals.values()].flatMap((m) => ('name' in m ? [m.name] : []));
    return freshName(name, new Set([...taken, ...inner.filter((n) => n !== name), ...also.flatMap((x) => [...x])]));
  }

  // The parts of a template.

  private node(n: Part, around: Around): FormNode[] {
    switch (n.type) {
      case 'ExpressionTag': {
        const code = this.o.template.expression(n.expression as unknown as Code);
        const m = this.meaning(code, around);
        // `{children}`: what the parent put there, which is not always a snippet in the form
        if (m?.is === 'slot') return [{ kind: 'slot', name: (this.rewrite(code, around) as t.Identifier).name, args: [], fallback: [], at: this.at(n) }];
        return [this.text(this.rewrite(code, around), around, n)];
      }
      case 'HtmlTag':
        return this.html(n, around);
      case 'RenderTag':
        return this.render(n, this.o.template.expression(n.expression as unknown as Code), around);
      case 'IfBlock':
        return this.condition(n, around);
      case 'EachBlock':
        return this.list(n, around);
      case 'KeyBlock': {
        const [inner, leaving] = this.block(around);
        const key = this.value(n.expression, around);
        return this.leaves([{ kind: 'keyed', key, children: this.nodes(n.fragment, inner), at: this.at(n) }], leaving, n);
      }
      case 'AwaitBlock':
        return this.waiting(n, around);
      case 'SlotElement':
        return [slotNode(n, around, this)];
      case 'SvelteFragment':
        this.report.took(n, ...(n.attributes as SvelteNode[]));
        return this.nodes(n.fragment, around);
      case 'SvelteBoundary':
        this.report.loseAll('svelte-boundary', '<svelte:boundary> catches what fails inside it while drawing, for which the form has no place.', n);
        return [];
      case 'RegularElement':
      case 'SvelteElement':
        return elementNode(n, around, this);
      default:
        return isTag(n) ? componentNode(n, around, this) : [];
    }
  }

  /** `{value}` as text. Null and undefined show nothing; a string and a number show alike everywhere. */
  text(value: t.Expression, around: Around, at: SvelteNode): FormNode {
    const place = this.at(at);
    const bare = unwrap(value);
    if (t.isStringLiteral(bare)) {
      // `{' '}`, `{'{'}`: a text written as code
      this.report.took(...wrappersOf(value), bare);
      return { kind: 'text', value: bare.value, at: place };
    }
    const shape = this.shape(value, around);
    if (only(shape, 'string', 'number', 'nothing')) return { kind: 'value', expr: value, at: place };
    const kinds = parts(present(shape));
    if (kinds.every((k) => k.is === 'boolean' || k.is === 'string' || k.is === 'number')) return { kind: 'value', expr: standsAt(neutral('text', value), value), at: place };
    if (kinds.every((k) => k.is !== 'unknown')) {
      // Svelte shows a list or an object as the text the language makes of it
      const some = parts(shape).some((k) => k.is === 'nothing') ? t.logicalExpression('??', value, t.stringLiteral('')) : value;
      return { kind: 'value', expr: standsAt(t.callExpression(id('String'), [some]), value), at: place };
    }
    this.report.trust('svelte-shown-value', 'What is shown here is taken to be text, a number, or yes or no; the files do not say what it can be.', at);
    return { kind: 'value', expr: standsAt(neutral('text', value), value), at: place };
  }

  private html(n: AST.HtmlTag, around: Around): FormNode[] {
    return [{ kind: 'html', value: this.value(n.expression, around), at: this.at(n) }];
  }

  private branches = 0;

  /** One of several branches. Svelte makes each anew when its turn comes. */
  private choice(branches: Extract<FormNode, { kind: 'when' }>['branches'], at: FormNode['at']): FormNode {
    return { kind: 'when', branches: anew(branches, () => `${componentName(this.o.site.file)}-${++this.branches}`), at };
  }

  private condition(n: AST.IfBlock, around: Around): FormNode[] {
    const [inner, leaving] = this.block(around);
    const branches: Extract<FormNode, { kind: 'when' }>['branches'] = [];
    let block: AST.IfBlock | null = n;
    while (block) {
      this.report.took(block as SvelteNode);
      branches.push({ test: this.value(block.test, around), children: this.nodes(block.consequent, inner) });
      const next: Fragment | null = block.alternate;
      block = null;
      if (!next) break;
      const only: Fragment['nodes'][number] | undefined = next.nodes[0];
      if (next.nodes.length === 1 && only?.type === 'IfBlock' && only.elseif) block = only;
      else branches.push({ test: null, children: this.nodes(next, inner) });
    }
    return this.leaves([this.choice(branches, this.at(n))], leaving, n);
  }

  private list(n: AST.EachBlock, around: Around): FormNode[] {
    const source = this.value(n.expression, around);
    const from = this.listOf(source, around);
    const [block, leaving] = this.block(around);
    const locals = new Map(around.locals);
    const shapes = new Map(around.shapes);
    const pattern = n.context ? this.o.template.pattern(n.context as unknown as Code) : null;
    let index = n.index ? this.local(n.index, around) : null;
    if (n.index && index) {
      locals.set(n.index, { is: 'plain', name: index });
      shapes.set(index, { is: 'number' });
    }
    let item: t.LVal | null = null;
    if (pattern) {
      const names = namesOf(pattern);
      if (t.isIdentifier(pattern)) this.report.took(pattern);
      item = this.rewrite(t.arrowFunctionExpression([copy(pattern) as t.Identifier], t.blockStatement([])), around).params[0] as t.LVal;
      namesOf(item).forEach((name, i) => locals.set(names[i]!, { is: 'plain', name }));
      bind(item, itemOf(present(this.shape(source, around))), shapes, this.o.site.shapes);
      const [name] = names;
      if (t.isIdentifier(pattern) && name && givesAnother(n, name)) {
        // `bind:value={name}` on a list of texts: the place in the list is written
        const list = this.meaning(this.o.template.expression(n.expression as unknown as Code), around);
        if (list?.is === 'place') {
          index ??= this.local('index', around);
          shapes.set(index, { is: 'number' });
          locals.set(name, { ...list, path: [...list.path, id(index)] });
        } else this.report.loseAll('svelte-item-written', `${name} is given another value here, and the list it is in is no state that can be written.`, n);
      }
    }
    const inner: Around = { ...block, locals, shapes, inList: true };
    let key = n.key ? this.value(n.key, inner) : null;
    const { locals: constants, children } = this.open(n.body, inner);
    if (!key && children.some(isKeyed)) {
      // a row without a key is known by its place, and stays so when what is in it has a key of its own
      index ??= this.local('index', around);
      key = id(index);
    }
    let nodes: FormNode[] = [{ kind: 'each', list: from, item, index, key, locals: constants, children, at: this.at(n) }];
    nodes = this.leaves(nodes, leaving, n);
    if (!n.fallback) return nodes;
    const empty = t.binaryExpression('===', t.memberExpression(copy(from), id('length')), t.numericLiteral(0));
    return [this.choice([{ test: empty, children: this.nodes(n.fallback, block) }, { test: null, children: nodes }], this.at(n))];
  }

  /** What is known inside a row of a list, for a look ahead: only the kinds of its names count. */
  row(n: AST.EachBlock, around: Around): Around {
    const locals = new Map(around.locals);
    const shapes = new Map(around.shapes);
    if (n.index) {
      locals.set(n.index, { is: 'plain', name: n.index });
      shapes.set(n.index, { is: 'number' });
    }
    if (n.context) {
      const pattern = this.o.template.pattern(n.context as unknown as Code);
      for (const name of namesOf(pattern)) locals.set(name, { is: 'plain', name });
      bind(pattern, itemOf(present(this.shape(this.value(n.expression, around), around))), shapes, this.o.site.shapes);
    }
    return { ...around, locals, shapes, inList: true };
  }

  get top(): Around {
    return TOP;
  }

  /** Svelte goes through a list, through anything a list can be made of, and through nothing for null. */
  private listOf(source: t.Expression, around: Around): t.Expression {
    const shape = this.shape(source, around);
    const or = parts(shape).some((p) => p.is === 'nothing' || p.is === 'unknown') ? t.logicalExpression('??', source, t.arrayExpression([])) : source;
    if (parts(present(shape)).every((p) => p.is === 'list')) return or;
    return standsAt(t.callExpression(t.memberExpression(id('Array'), id('from')), [or]), source);
  }

  /** `{#await promise}`: which of its parts is shown is state that the promise writes. */
  private waiting(n: AST.AwaitBlock, around: Around): FormNode[] {
    const { site } = this.o;
    if (around.inBlock || around.locals.size) {
      this.report.loseAll('svelte-await-inside', 'This {#await} stands under a condition or in a list, where the form has no place for what it waits for; put it in a component of its own.', n);
      return [];
    }
    const at = this.at(n);
    const name = (base: string, kind: 'cell' | 'derived'): string => site.table.claim(base, kind);
    const [promise, state] = [name('promise', 'derived'), name('awaited', 'cell')];
    site.steps.push({ kind: 'derived', name: promise, value: this.value(n.expression, around), memo: true, type: null, at });
    const make = (is: string, value?: t.Expression): t.Expression => t.objectExpression([t.objectProperty(id('is'), t.stringLiteral(is)), t.objectProperty(id('value'), value ?? id('undefined'))]);
    const write = (value: t.Expression): t.Statement => t.expressionStatement(t.callExpression(id('$write'), [id(state), value]));
    site.steps.push({ kind: 'cell', name: state, init: make('pending'), lazy: false, type: null, at });
    const [value, on] = [site.fresh('value'), site.fresh('waits')];
    const settle = (is: string): t.Expression => t.arrowFunctionExpression([id(value)], t.blockStatement([t.ifStatement(id(on), write(make(is, id(value))))]));
    const then = t.optionalMemberExpression(id(promise), id('then'), false, true);
    const isPromise = t.binaryExpression('===', t.unaryExpression('typeof', then), t.stringLiteral('function'));
    const failed = n.catch ? [settle('catch')] : [];
    const body = t.blockStatement([
      t.ifStatement(t.unaryExpression('!', isPromise), t.blockStatement([write(make('then', id(promise))), t.returnStatement()])),
      t.variableDeclaration('let', [t.variableDeclarator(id(on), t.booleanLiteral(true))]),
      write(make('pending')),
      t.expressionStatement(t.unaryExpression('void', t.callExpression(t.memberExpression(id(promise), id('then')), [settle('then'), ...failed]))),
      t.returnStatement(t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(t.assignmentExpression('=', id(on), t.booleanLiteral(false)))]))),
    ]);
    site.steps.push({ kind: 'effect', when: 'before-update', deps: [id(promise)], body, at });
    const [inner, leaving] = this.block(around);
    const held = (): t.Expression => t.memberExpression(id(state), id('value'));
    const part = (fragment: Fragment | null, pattern: unknown): FormNode[] => {
      if (!fragment) return [];
      if (!pattern) return this.nodes(fragment, inner);
      const { around: within, declared } = this.taken(this.o.template.pattern(pattern as Code), held(), inner);
      const nodes = this.nodes(fragment, within);
      return declared ? [{ kind: 'group', locals: [declared], children: nodes, at }] : nodes;
    };
    const is = (what: string): t.Expression => t.binaryExpression('===', t.memberExpression(id(state), id('is')), t.stringLiteral(what));
    const branches = [
      { test: is('pending'), children: part(n.pending, null) },
      { test: n.catch ? is('then') : null, children: part(n.then, n.value) },
      ...(n.catch ? [{ test: null, children: part(n.catch, n.error) }] : []),
    ];
    return this.leaves([this.choice(branches, at)], leaving, n);
  }

  /** A block: what is inside can come and go. */
  private block(around: Around): [Around, Leaving] {
    const leaving: Leaving = { needed: false, skip: false, wait: false, starting: [], around: around.leaving };
    return [{ ...around, element: null, inBlock: true, leaving }, leaving];
  }

  /** Puts a block whose elements play an exit where the form keeps them until it is over. */
  private leaves(nodes: FormNode[], leaving: Leaving, at: SvelteNode): FormNode[] {
    heldBack(leaving, (code, message, node) => this.report.loseAll(code, message, node));
    if (!leaving.needed) return nodes;
    const attrs: FormAttr[] = [
      ...(leaving.skip ? [{ name: 'initial', value: t.booleanLiteral(false), at: this.at(at) }] : []),
      ...(leaving.wait ? [{ name: 'mode', value: t.stringLiteral('wait'), at: this.at(at) }] : []),
    ];
    return [{ kind: 'presence', attrs, children: nodes, at: this.at(at) }];
  }

  // Constants, snippets and what a pattern takes.

  private constant(n: AST.ConstTag, around: Around, out: t.VariableDeclaration[]): Around {
    this.report.took(n as SvelteNode);
    const written = this.o.template.declaration(n.declaration as unknown as Code);
    if (!written) return around;
    this.report.took(written, ...written.declarations);
    let inner = around;
    for (const d of written.declarations) {
      const value = this.rewrite(copy(d.init!), inner);
      const { around: next, declared } = this.taken(d.id as t.LVal, value, inner, true);
      inner = next;
      if (declared) out.push(declared);
    }
    return inner;
  }

  /**
   * Gives the names of a pattern to what is inside. A plain name for a value that can be read again needs no constant of
   * its own; anything else is declared where the markup stands.
   */
  taken(pattern: t.LVal, given: t.Expression, around: Around, always = false): { around: Around; declared: t.VariableDeclaration | null } {
    let value = given;
    if (t.isAssignmentPattern(pattern)) {
      // `strong = false`: which of the two it is may be known already
      const missing = isUndefined(value);
      if (missing || only(this.shape(value, around), 'string', 'number', 'boolean', 'object', 'list', 'function')) {
        this.report.took(pattern);
        if (missing) value = this.rewrite(copy(pattern.right), around);
        else this.report.leftOut(pattern.right);
        return this.taken(pattern.left as t.LVal, value, around, always);
      }
    }
    const locals = new Map(around.locals);
    const shapes = new Map(around.shapes);
    const target = t.isAssignmentPattern(pattern) ? pattern.left : pattern;
    if (!always && t.isIdentifier(target) && !t.isAssignmentPattern(pattern) && isStill(value)) {
      this.report.took(target, value);
      locals.set(target.name, { is: 'value', value });
      return { around: { ...around, locals, shapes }, declared: null };
    }
    const from = t.isAssignmentPattern(pattern) ? t.conditionalExpression(t.binaryExpression('===', value, id('undefined')), this.rewrite(copy(pattern.right), around), copy(value)) : value;
    if (t.isAssignmentPattern(pattern)) this.report.took(pattern);
    const names = namesOf(target);
    const placed = this.rewrite(t.arrowFunctionExpression([copy(target) as t.Identifier], t.blockStatement([])), around).params[0] as t.LVal;
    if (t.isIdentifier(target)) this.report.took(target);
    namesOf(placed).forEach((name, i) => locals.set(names[i]!, { is: 'plain', name }));
    bind(placed, this.shape(from, around), shapes, this.o.site.shapes);
    return { around: { ...around, locals, shapes }, declared: t.variableDeclaration('const', [standsAt(t.variableDeclarator(placed as t.Identifier, from), target)]) };
  }

  /** Remembers a snippet, which is read where it is shown. */
  private keep(n: AST.SnippetBlock, around: Around): Around {
    this.report.took(n as SvelteNode);
    const { name } = n.expression;
    const key = `${name} ${n.start}`;
    this.snippets.set(key, { node: n, around });
    const locals = new Map(around.locals);
    locals.set(name, { is: 'snippet', name: key });
    return { ...around, locals };
  }

  /** `{@render row(item)}`: a snippet of the template is read again here, and a prop is shown as the markup it is. */
  private render(n: AST.RenderTag, written: t.Expression, around: Around): FormNode[] {
    const node = unwrap(written);
    const at = this.at(n);
    if (t.isConditionalExpression(node)) {
      this.report.took(node);
      const branch = (x: t.Expression): FormNode[] => this.render(n, x, around);
      return [this.choice([{ test: this.rewrite(node.test, around), children: branch(node.consequent) }, { test: null, children: branch(node.alternate) }], at)];
    }
    if (!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) return this.noMarkup(n);
    const callee = unwrap(node.callee as t.Expression);
    this.report.took(written, node, n as SvelteNode);
    if (t.isConditionalExpression(callee)) {
      // `{@render (icon ?? fallback)()}` and `(a ? b : c)()`
      this.report.took(node.callee, callee);
      const call = (fn: t.Expression): t.Expression => standsAt(t.callExpression(fn, copy(node.arguments)), node);
      return [this.choice([{ test: this.rewrite(callee.test, around), children: this.render(n, call(callee.consequent), around) }, { test: null, children: this.render(n, call(callee.alternate), around) }], at)];
    }
    if (t.isLogicalExpression(callee, { operator: '??' }) || t.isLogicalExpression(callee, { operator: '||' })) {
      this.report.took(node.callee, callee);
      const call = (fn: t.Expression): t.Expression => standsAt(t.callExpression(fn, copy(node.arguments)), node);
      const first = this.meaning(callee.left, around);
      if (first?.is !== 'slot') return this.noMarkup(n);
      return [this.choice([{ test: this.rewrite(copy(callee.left), around), children: this.render(n, call(callee.left), around) }, { test: null, children: this.render(n, call(callee.right), around) }], at)];
    }
    const m = this.meaning(callee, around);
    const args = (): t.Expression[] => node.arguments.map((a) => (t.isExpression(a) ? this.rewrite(a, around) : (this.report.loseAll('svelte-snippet-arguments', 'What this snippet is given is spread from a list, so what each parameter is cannot be told.', a), id('undefined'))));
    if (m?.is === 'snippet') {
      this.code.tookChain(node.callee);
      return this.shown(m.name, args(), around, n);
    }
    if (m?.is === 'slot') {
      this.code.tookChain(node.callee);
      this.code.read(m, callee);
      return [{ kind: 'slot', name: m.prop, args: args(), ...(m.orText ? { called: true as const } : {}), fallback: [], at }];
    }
    return this.noMarkup(n);
  }

  private noMarkup(n: AST.RenderTag): FormNode[] {
    this.report.loseAll('svelte-snippet-value', 'The snippet shown here comes from a value, and nothing here says that it is markup of this component or a prop; show one that has a name.', n);
    return [];
  }

  /** A snippet's markup, with what it is given in place of its parameters. */
  private shown(key: string, args: t.Expression[], around: Around, at: SvelteNode): FormNode[] {
    const { node, around: own } = this.snippets.get(key)!;
    if (around.showing.includes(key)) {
      this.report.loseAll('svelte-snippet-recursive', `The snippet ${node.expression.name} shows itself; the form has that for a component. Make it one.`, at);
      return [];
    }
    let inner: Around = { ...own, element: null, svg: around.svg, svgText: around.svgText, inBlock: around.inBlock, inList: around.inList, leaving: around.leaving, showing: [...around.showing, key] };
    const locals: t.VariableDeclaration[] = [];
    // the names around the place that shows it are still names there, so nothing inside takes one of them
    node.parameters.forEach((p, i) => {
      const { around: next, declared } = this.taken(this.o.template.pattern(p as unknown as Code), args[i] ?? id('undefined'), { ...inner, shapes: new Map([...around.shapes, ...inner.shapes]) });
      inner = next;
      if (declared) locals.push(declared);
    });
    const children = this.nodes(node.body, inner);
    return locals.length ? [{ kind: 'group', locals, children, at: this.at(at) }] : children;
  }

  /** A snippet as a component is given it: the names of its parameters, and the markup. */
  given(key: string, around: Around): { name: string; args: string[]; children: FormNode[] } {
    const { node, around: own } = this.snippets.get(key)!;
    return { name: node.expression.name, ...this.function(node, { ...own, inBlock: true, inList: around.inList, showing: [...around.showing, key] }) };
  }

  /** The names and the markup of a snippet that others call. */
  function(node: AST.SnippetBlock, own: Around): { args: string[]; children: FormNode[] } {
    let inner: Around = { ...own, element: null, inBlock: true, leaving: null };
    const args: string[] = [];
    const locals: t.VariableDeclaration[] = [];
    for (const p of node.parameters) {
      const pattern = this.o.template.pattern(p as unknown as Code);
      const target = t.isAssignmentPattern(pattern) ? pattern.left : pattern;
      const plain = t.isIdentifier(target) && !t.isAssignmentPattern(pattern);
      const name = this.local(plain ? (target as t.Identifier).name : 'given', inner, args);
      args.push(name);
      const { around: next, declared } = this.taken(pattern, id(name), inner);
      inner = next;
      if (declared) locals.push(declared);
    }
    const children = this.nodes(node.body, inner);
    return { args, children: locals.length ? [{ kind: 'group', locals, children, at: this.at(node as SvelteNode) }] : children };
  }

  private asValue(key: string): { params: t.Identifier[]; nodes: FormNode[] } | null {
    const { args, children } = this.given(key, TOP);
    return { params: args.map((a) => id(a)), nodes: children };
  }
}

/** Whether something inside a list gives the name of its item another value (`bind:value={name}`), and not something in it. */
function givesAnother(n: AST.EachBlock, name: string): boolean {
  let found = false;
  const isName = (x: unknown): boolean => typeof x === 'object' && x !== null && 'type' in x && x.type === 'Identifier' && 'name' in x && x.name === name;
  const visit = (value: unknown): void => {
    if (found || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(visit);
    const node = value as Record<string, unknown>;
    if (node.type === 'BindDirective' && node.name !== 'this' && isName(node.expression)) found = true;
    if (node.type === 'AssignmentExpression' && isName(node.left)) found = true;
    if (node.type === 'UpdateExpression' && isName(node.argument)) found = true;
    for (const [key, inner] of Object.entries(node)) if (key !== 'loc' && key !== 'metadata') visit(inner);
  };
  visit(n.body);
  return found;
}

/** Whether what a row shows starts with a key, which could be taken for the row's own. */
const isKeyed = (n: FormNode): boolean => n.kind === 'keyed' || (n.kind === 'when' && n.branches.some((b) => b.children.some(isKeyed))) || ((n.kind === 'group' || n.kind === 'presence') && n.children.some(isKeyed));
