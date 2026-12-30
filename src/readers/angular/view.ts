import {
  type TmplAstBoundAttribute,
  TmplAstBoundText,
  TmplAstContent,
  TmplAstElement,
  TmplAstForLoopBlock,
  TmplAstIfBlock,
  TmplAstLetDeclaration,
  TmplAstSwitchBlock,
  TmplAstTemplate,
  TmplAstText,
  type AST,
} from '@angular/compiler';
import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { anew } from '../../form/live/branches.js';
import type { Meaning } from '../../form/live/meaning.js';
import { bind, itemOf, only, parts, present, type Shape } from '../../form/live/shapes.js';
import { id, standsAt } from '../../form/live/tree.js';
import { copy, freshName } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormNode, FormStep } from '../../form/types.js';
import type { AngularCode } from './code.js';
import { componentNode, iconNode } from './component-node.js';
import type { Written } from './component-setup.js';
import type { HandedOn } from './handed-rest.js';
import { elementNode, Tag } from './element.js';
import { kindOf, ownVariables, spanOf, type NgNode } from './nodes.js';
import { STANDS_FOR, type OwnFile } from './own-helpers.js';
import type { Template } from './parse.js';
import type { ClassFacts, Match } from './project.js';
import type { Report } from './report.js';
import type { Site } from './site.js';
import { isNamed, outletNode, type Waiting } from './templates.js';

/** What is declared around a point of the template, and what kind of place it is. */
export interface Around {
  locals: ReadonlyMap<string, Meaning>;
  /** kinds of the locals, by their names in the form */
  shapes: ReadonlyMap<string, Shape>;
  /** under a condition, in a list or in a template: not there from the start of the component to its end */
  inBlock: boolean;
  inList: boolean;
  /** the class of the element straight around that spaces its children (`space-y-2`), which a host without a box does not take */
  spaces?: string | null;
}

/** What the view needs of the component it belongs to. */
export interface Owner {
  site: Site;
  facts: ClassFacts;
  template: Template;
  /** the prop content of a parent is, said once for each place that shows it */
  content(node: TmplAstContent): string | null;
  /** the public name of a markup prop shown here, which is told whether it is given values */
  showsMarkup(prop: string, givesValues: boolean): string;
  /** the element ref a template reference fills */
  refs: ReadonlyMap<string, string>;
  /** the element ref each function is that only keeps an element (`[bindRef]="keep"`) */
  keepers: ReadonlyMap<string, string>;
  /** what each method gives that is called for the ref of a row (`[bindRef]="rowRef(i)"`) */
  makers: ReadonlyMap<string, { params: string[]; fn: t.Expression }>;
  /** bindings that hand an input on as one of the gathered attributes */
  handed: ReadonlyMap<TmplAstBoundAttribute, HandedOn>;
  /** the objects of the class only an animation is given */
  objects: ReadonlyMap<string, Written>;
}

type Locals = { around: Around; locals: t.VariableDeclaration[] };

/** The texts of a node that stand next to its neighbours on the page: its own, or those straight inside an `<ng-container>`. */
const textsOf = (n: NgNode): NgNode[] => (n instanceof TmplAstElement ? (n.children as NgNode[]).filter((c) => c instanceof TmplAstText || (c instanceof TmplAstElement && c.name === 'ng-container')).flatMap(textsOf) : [n]);

/** Reads the template of a component into the nodes of the form. */
export class View {
  readonly report: Report;
  readonly code: AngularCode;

  constructor(readonly o: Owner) {
    this.report = o.site.report;
    this.code = o.site.code;
  }

  /** The nodes of a piece of the template, with the constants declared in it (`@let`) around them. */
  nodes(written: readonly object[], around: Around): FormNode[] {
    const { locals, children } = this.open(written, around);
    if (!locals.length) return children;
    const at = written.find((n): n is NgNode => kindOf(n) !== null)!;
    return [{ kind: 'group', locals, children, at: this.at(at) }];
  }

  /** The same with the constants on their own, for a block that has a place for them. */
  open(written: readonly object[], outer: Around): { locals: t.VariableDeclaration[]; children: FormNode[] } {
    let around = outer;
    const locals: t.VariableDeclaration[] = [];
    const children: FormNode[] = [];
    for (const n of written) {
      // what the reader has no word for was reported when the template was listed
      if (kindOf(n) === null) continue;
      if (n instanceof TmplAstLetDeclaration) {
        this.report.took(n);
        const made = this.constant(n.name, this.value(n.value, around), around, n);
        around = made.around;
        locals.push(...made.locals);
      } else {
        for (const made of this.node(n as NgNode, around)) {
          const last = children.at(-1);
          // two texts meet where a comment or a declaration stood
          if (made.kind === 'text' && last?.kind === 'text') {
            last.value += made.value;
            this.report.took(...textsOf(n as NgNode));
          } else children.push(made);
        }
      }
    }
    return { locals, children };
  }

  at(node: NgNode): FormStep['at'] {
    return this.report.at(node);
  }

  /** Code of the template as the form writes it. */
  value(code: AST, around: Around, unused = false): t.Expression {
    const node = this.o.template.code.expression(code);
    if (node) return this.rewrite(copy(node), around, unused);
    this.report.lose('angular-template-code', 'This piece of the template has no reading here: a pipe, or something JavaScript has no words for.', this.report.lines.at({ start: code.sourceSpan.start, end: code.sourceSpan.end }, this.report.file));
    return id('undefined');
  }

  rewrite<N extends t.Node>(node: N, around: Around, unused = false): N {
    return this.code.rewrite(node, { world: 'template', locals: around.locals, unused });
  }

  meaning(node: t.Node, around: Around): Meaning | null {
    return this.code.meaning(node, { world: 'template', locals: around.locals });
  }

  shape(node: t.Expression, around: Around): Shape {
    return this.o.site.shapes.of(node, around.shapes);
  }

  /** A name for something declared in the template, beside those of the component. */
  local(name: string, around: Around): string {
    const inner = [...around.locals.values()].flatMap((m) => ('name' in m ? [m.name] : []));
    return freshName(name, new Set([...this.o.site.table.taken, ...inner]));
  }

  own(what: OwnFile, name: string, at: NgNode): void {
    this.report.trust('angular-own-file', `${name} comes from a file Morph writes: ${STANDS_FOR[what]}.`, at);
  }

  matches(node: TmplAstElement | TmplAstTemplate): Match[] {
    return this.o.site.project.matches(this.o.facts, node);
  }

  /** templates with a name that nobody has taken yet */
  private readonly templates = new Map<string, Waiting>();

  /** A template under this name. It finds the names around the place it is written, so it is only taken where these are the same. */
  takeTemplate(name: string, around: Around): Waiting | null {
    const found = this.templates.get(name);
    if (!found || found.around.locals !== around.locals) return null;
    this.templates.delete(name);
    return found;
  }

  /** Nothing of a template shows by itself, and one handed to two places would stand in the form twice. */
  settle(): void {
    for (const { node } of this.templates.values()) this.report.loseAll('angular-template', 'This ng-template is handed to no component in a way this reader knows.', node);
  }

  // The parts of a template.

  private node(n: NgNode, around: Around): FormNode[] {
    if (n instanceof TmplAstText) return n.value ? [{ kind: 'text', value: n.value, at: this.at(n) }] : (this.report.took(n), []);
    if (n instanceof TmplAstBoundText) return this.texts(n, around);
    const outlet = n instanceof TmplAstElement || n instanceof TmplAstTemplate ? outletNode(n, around, this) : null;
    if (outlet) return outlet;
    if (n instanceof TmplAstTemplate && isNamed(n)) {
      this.templates.set(n.references[0]!.name, { node: n, around });
      return [];
    }
    if (n instanceof TmplAstElement) return n.name === 'ng-container' ? this.container(n, around) : this.element(n, around);
    if (n instanceof TmplAstIfBlock) return this.condition(n, around);
    if (n instanceof TmplAstForLoopBlock) return this.list(n, around);
    if (n instanceof TmplAstSwitchBlock) return this.choice(n, around);
    if (n instanceof TmplAstContent) return this.content(n, around);
    this.report.loseAll('angular-template', `This ${kindOf(n)} has no reading here.`, n);
    return [];
  }

  /** `Hello {{ name() }}!`: a text for each piece between the values. */
  private texts(n: TmplAstBoundText, around: Around): FormNode[] {
    const pieces = this.o.template.code.pieces(n.value);
    if (!pieces) return [this.text(this.value(n.value, around), around, n)];
    return pieces.strings.flatMap((text, i): FormNode[] => {
      const value = pieces.values[i];
      return [...(text ? [{ kind: 'text' as const, value: text, at: this.at(n) }] : []), ...(value ? [this.text(this.value(value, around), around, n)] : [])];
    });
  }

  /** `{{ value }}`: nothing for null and undefined, else the text the language makes of it. */
  private text(value: t.Expression, around: Around, at: NgNode): FormNode {
    const place = this.at(at);
    if (t.isStringLiteral(value)) return this.report.took(value), { kind: 'text', value: value.value, at: place };
    const shape = this.shape(value, around);
    if (only(shape, 'string', 'number', 'nothing')) return { kind: 'value', expr: value, at: place };
    const kinds = parts(present(shape));
    if (kinds.every((k) => k.is === 'boolean' || k.is === 'string' || k.is === 'number')) return { kind: 'value', expr: standsAt(neutral('text', value), value), at: place };
    if (kinds.every((k) => k.is !== 'unknown')) {
      const some = parts(shape).some((k) => k.is === 'nothing') ? t.logicalExpression('??', value, t.stringLiteral('')) : value;
      return { kind: 'value', expr: standsAt(t.callExpression(id('String'), [some]), value), at: place };
    }
    this.report.trust('angular-shown-value', 'What is shown here is taken to be text, a number, or yes or no; the files do not say what it can be.', at);
    return { kind: 'value', expr: standsAt(neutral('text', value), value), at: place };
  }

  private element(n: TmplAstElement, around: Around): FormNode[] {
    const matches = this.matches(n);
    const component = matches.find((m) => m.is === 'class' && m.facts.kind === 'Component');
    if (component?.is === 'class') return componentNode(n, component, around, this);
    if (matches.some((m) => m.is === 'icon' || m.is === 'picked-icon')) return iconNode(n, matches, around, this);
    return elementNode(n, matches, around, this);
  }

  /** `<ng-container>` is nothing on the page. With `motionPresence` on it, what is inside keeps playing its exit before it leaves. */
  private container(n: TmplAstElement, around: Around): FormNode[] {
    const matches = this.matches(n);
    const presence = matches.find((m) => m.is === 'class' && m.own === 'motion');
    this.report.took(n);
    const tag = new Tag(n, matches, around, this, 'container');
    const children = this.nodes(n.children, presence ? { ...around, inBlock: true } : around);
    if (!presence) return children;
    return [{ kind: 'presence', attrs: tag.presence, children, at: this.at(n) }];
  }

  private condition(n: TmplAstIfBlock, around: Around): FormNode[] {
    const inner: Around = { ...around, inBlock: true };
    const branches = n.branches.map((b) => {
      this.report.took(b);
      const test = b.expression ? this.value(b.expression, around) : null;
      if (!b.expressionAlias || !test) return { test, children: this.nodes(b.children, inner) };
      // `@if (user(); as person)`: the value that was asked, under a name
      this.report.took(b.expressionAlias);
      const named = this.constant(b.expressionAlias.name, copy(test), inner, b);
      return { test, children: this.within(named, b.children, b) };
    });
    return [this.apart(branches, n)];
  }

  private branches = 0;

  /** One of several branches. Angular makes each anew when its turn comes. */
  private apart(branches: Extract<FormNode, { kind: 'when' }>['branches'], at: NgNode): FormNode {
    return { kind: 'when', branches: anew(branches, () => `${this.o.facts.name}-${++this.branches}`), at: this.at(at) };
  }

  private within({ around, locals }: Locals, children: readonly object[], at: NgNode): FormNode[] {
    const made = this.open(children, around);
    const all = [...locals, ...made.locals];
    return all.length ? [{ kind: 'group', locals: all, children: made.children, at: this.at(at) }] : made.children;
  }

  /** `@switch`: the first case that is the same value (`===`), or the default wherever it stands. */
  private choice(n: TmplAstSwitchBlock, around: Around): FormNode[] {
    const inner: Around = { ...around, inBlock: true };
    const branches: Extract<FormNode, { kind: 'when' }>['branches'] = [];
    let otherwise: FormNode[] | null = null;
    for (const group of n.groups) {
      this.report.took(group, ...group.cases);
      const tests = group.cases.flatMap((c) => (c.expression ? [t.binaryExpression('===', this.value(n.expression, around), this.value(c.expression, around))] : []));
      const children = this.nodes(group.children, inner);
      if (tests.length < group.cases.length) otherwise = children;
      else branches.push({ test: tests.reduce<t.Expression>((a, b) => (a === b ? a : t.logicalExpression('||', a, b)), tests[0]!), children });
    }
    if (otherwise && branches.length) branches.push({ test: null, children: otherwise });
    return branches.length ? [this.apart(branches, n)] : (this.report.took(n), otherwise ?? []);
  }

  private list(n: TmplAstForLoopBlock, around: Around): FormNode[] {
    const { report } = this;
    const written = this.o.template.code.expression(n.expression);
    const tracked = n.trackBy ? this.o.template.code.expression(n.trackBy) : null;
    const single = written && unwrap(written);
    report.took(n.item, ...ownVariables(n));
    const [only1, more] = t.isArrayExpression(single) ? single.elements : [];
    if (t.isExpression(only1) && !more && t.isIdentifier(tracked && unwrap(tracked), { name: n.item.name }) && !ownVariables(n).length && !n.empty) {
      // a list of one value known by that value: what is inside is made anew whenever it changes
      report.took(written, single, tracked);
      const key = this.rewrite(copy(only1), around);
      const inner = new Map(around.locals).set(n.item.name, { is: 'value', value: key });
      return [{ kind: 'keyed', key, children: this.nodes(n.children, { ...around, locals: inner, inBlock: true }), at: this.at(n) }];
    }
    const source = this.value(n.expression, around);
    const from = this.listOf(source, around);
    const locals = new Map(around.locals);
    const shapes = new Map(around.shapes);
    const item = this.local(n.item.name, around);
    locals.set(n.item.name, { is: 'plain', name: item });
    bind(id(item), itemOf(present(this.shape(source, around))), shapes, this.o.site.shapes);
    let index: string | null = null;
    const place = (): t.Identifier => {
      index ??= this.local(ownVariables(n).find((v) => v.value === '$index')?.name ?? 'index', { ...around, locals });
      shapes.set(index, { is: 'number' });
      return id(index);
    };
    const count = (): t.Expression => t.memberExpression(copy(from), id('length'));
    const used = this.namesIn(n);
    for (const v of n.contextVariables) {
      if (v.name === v.value && !used.has(v.name)) continue;
      const value = of(v.value, place, count);
      if (!value) report.loseAll('angular-list-variable', `${v.value} is nothing this reader knows of a list.`, v);
      else locals.set(v.name, t.isIdentifier(value) ? { is: 'plain', name: value.name } : { is: 'value', value });
    }
    const inner: Around = { locals, shapes, inBlock: true, inList: true, spaces: around.spaces };
    // `track $index`: a row is known by its place
    const key = n.trackBy ? this.value(n.trackBy, t.isIdentifier(tracked, { name: '$index' }) ? { ...inner, locals: new Map(locals).set('$index', { is: 'plain', name: place().name }) } : inner) : null;
    const { locals: constants, children } = this.open(n.children, inner);
    const nodes: FormNode[] = [{ kind: 'each', list: from, item: standsAt(id(item), null), index, key, locals: constants, children, at: this.at(n) }];
    if (!n.empty) return nodes;
    report.took(n.empty);
    const empty = t.binaryExpression('===', t.memberExpression(copy(from), id('length')), t.numericLiteral(0));
    return [this.apart([{ test: empty, children: this.nodes(n.empty.children, { ...around, inBlock: true }) }, { test: null, children: nodes }], n)];
  }

  /** The names the code inside a list uses, to tell which of `$index`, `$count` and the others it asks for. */
  private namesIn(n: TmplAstForLoopBlock): Set<string> {
    const { start, end } = spanOf(n);
    return new Set(this.report.lines.code.slice(start, end).match(/\$\w+/g) ?? []);
  }

  /** Angular goes through a list, through anything a list can be made of, and through nothing for null. */
  private listOf(source: t.Expression, around: Around): t.Expression {
    const shape = this.shape(source, around);
    const or = parts(shape).some((p) => p.is === 'nothing' || p.is === 'unknown') ? t.logicalExpression('??', source, t.arrayExpression([])) : source;
    if (parts(present(shape)).every((p) => p.is === 'list')) return or;
    return standsAt(t.callExpression(t.memberExpression(id('Array'), id('from')), [or]), source);
  }

  /** `<ng-content>`: what the parent put between the tags. What stands inside it is shown when there is none. */
  private content(n: TmplAstContent, around: Around): FormNode[] {
    const name = this.o.content(n);
    if (name === null) return [];
    this.report.took(...n.attributes);
    return [{ kind: 'slot', name, args: [], fallback: this.nodes(n.children, { ...around, inBlock: true }), at: this.at(n) }];
  }

  /** A name for a value, where the template declares one (`@let`, `as`). */
  private constant(name: string, value: t.Expression, around: Around, at: NgNode): Locals {
    const form = this.local(name, around);
    const locals = new Map(around.locals).set(name, { is: 'plain', name: form });
    const shapes = new Map(around.shapes);
    bind(id(form), this.shape(value, around), shapes, this.o.site.shapes);
    const made = t.variableDeclarator(id(form), value);
    const { line, column, endLine, endColumn } = this.at(at);
    made.loc = { start: { line, column, index: spanOf(at).start }, end: { line: endLine, column: endColumn, index: spanOf(at).end }, filename: '', identifierName: undefined };
    return { around: { ...around, locals, shapes }, locals: [t.variableDeclaration('const', [made])] };
  }
}

/** `$index`, `$count` and what Angular works out from them. */
function of(name: string, index: () => t.Identifier, count: () => t.Expression): t.Expression | null {
  const half = (rest: number): t.Expression => t.binaryExpression('===', t.binaryExpression('%', index(), t.numericLiteral(2)), t.numericLiteral(rest));
  switch (name) {
    case '$index':
      return index();
    case '$count':
      return count();
    case '$first':
      return t.binaryExpression('===', index(), t.numericLiteral(0));
    case '$last':
      return t.binaryExpression('===', index(), t.binaryExpression('-', count(), t.numericLiteral(1)));
    case '$even':
      return half(0);
    case '$odd':
      return half(1);
    default:
      return null;
  }
}

export const TOP: Around = { locals: new Map(), shapes: new Map(), inBlock: false, inList: false };

