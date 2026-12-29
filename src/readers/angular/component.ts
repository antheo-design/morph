import { TmplAstContent, TmplAstElement } from '@angular/compiler';
import * as t from '@babel/types';
import { withNamesApart } from '../../form/live/apart.js';
import type { Defaults } from '../../form/live/defaults.js';
import { ordered, spreadOn } from '../../form/live/finish.js';
import { Shapes } from '../../form/live/shapes.js';
import { SharedChanges } from '../../form/live/shared.js';
import { Table } from '../../form/live/table.js';
import { keyOf, memberKey } from '../../form/live/tree.js';
import { propLocal } from '../../form/names.js';
import { unwrap } from '../../form/scope.js';
import type { FormComponent, FormImport, FormNode, FormProp, FormUnit } from '../../form/types.js';
import { walkComponent } from '../../form/walk.js';
import { AngularCode } from './code.js';
import { ComponentSetup, type Written } from './component-setup.js';
import { providedBy } from './contexts.js';
import { elementNode } from './element.js';
import { THIS } from './expressions.js';
import { freshIn } from './hooks.js';
import { controlledHost } from './controlled-host.js';
import { isBoxless } from './host.js';
import { STANDS_FOR } from './own-helpers.js';
import { BINDING } from './nodes.js';
import type { OwnFunctions } from './own-uses.js';
import { templatePieces, textsOf, visitTemplate, type Template } from './parse.js';
import type { ClassFacts, Project } from './project.js';
import type { Report } from './report.js';
import type { Site } from './site.js';
import { Uses } from './uses.js';
import { TOP, View, type Owner } from './view.js';

export interface ComponentInput {
  facts: ClassFacts;
  template: Template;
  /** the element around the component, where it is one of the page (host.ts) */
  host: { element: TmplAstElement; tag: string } | null;
  project: Project;
  report: Report;
  /** the imports of the file's form, for what the component needs beside them */
  imports: FormImport[];
  counters: ReadonlySet<string>;
  own: OwnFunctions;
  defaults: Defaults;
  /** the text of a style sheet the decorator names, by the path written there */
  sheet(path: string): string | null;
}

/** One class with `@Component`: the class and its template read together. */
export class ComponentReader implements Owner {
  readonly site: Site;
  readonly facts: ClassFacts;
  readonly template: Template;
  readonly styles: FormUnit['styles'] = [];
  /** style sheets that go to the whole page, as a file does that is imported for its effect */
  readonly sheetsOfThePage: string[] = [];
  private readonly table: Table;
  private readonly setup: ComponentSetup;
  /** what keeps the element around the component, a field, at what it is given */
  private readonly controls: t.ExpressionStatement | null;
  /** props the template asks for: what a parent puts between the tags */
  private readonly asked = new Map<string, FormProp>();

  constructor(private readonly input: ComponentInput) {
    const { facts, project, report, template, own } = input;
    const { file } = facts;
    this.facts = facts;
    this.template = template;
    const names = project.namesOf(file);
    const members = new Map();
    this.table = new Table(names.declared, () => null);
    const shapes = new Shapes(project.files, file, (n) => this.table.shapes.get(n) ?? null);
    const code = new AngularCode(this.table, report, shapes, names, members, own);
    this.site = {
      file,
      files: project.files,
      report,
      table: this.table,
      shapes,
      code,
      names,
      uses: new Uses(facts.node.body.body, [...templatePieces(template), ...(input.host ? templatePieces({ nodes: [input.host.element], code: template.code }) : [])], true),
      project,
      own,
      steps: [],
      members,
      counters: input.counters,
      imports: input.imports,
      idle: new Set(),
      lastSeen: new Set(),
      asks: (prop) => this.ask(prop),
      fresh: (base) => freshIn(base, this.table),
      at: (node) => report.at(node),
    };
    this.controls = input.host ? controlledHost(facts, project, facts.meta.get('host')) : null;
    this.setup = new ComponentSetup(this.site, facts, template, this.controls);
  }

  get refs(): ReadonlyMap<string, string> {
    return this.setup.refs;
  }

  get keepers(): ReadonlyMap<string, string> {
    return this.setup.keepers;
  }

  get handed(): Owner['handed'] {
    return this.setup.handed;
  }

  get makers(): Owner['makers'] {
    return this.setup.makers;
  }

  get objects(): ReadonlyMap<string, Written> {
    return this.setup.objects;
  }

  read(at: t.Statement): FormComponent {
    const { site, table, setup, facts, template } = this;
    const { report } = site;
    const { node } = facts;
    report.took(at, node, node.id, node.body);
    node.implements?.forEach((x) => report.leftOut(x));
    if (node.superClass) report.loseAll('angular-extends', 'This class takes members from another class, which the form has no word for.', node.superClass);
    if (node.typeParameters) report.took(node.typeParameters);
    this.decorator();
    visitTemplate(template.nodes, (n) => {
      if (!(n instanceof TmplAstElement)) return;
      for (const i of n.inputs) {
        const target = i.type === BINDING.twoWay ? template.code.expression(i.value) : null;
        const bound = target && unwrap(target);
        if (t.isIdentifier(bound)) setup.boundTwice.add(bound.name);
      }
    });
    setup.readClass();
    setup.tellers();
    for (const { token, member, node: entry } of this.provided) {
      if (site.steps.some((s) => s.kind === 'context' && s.context === token.name)) report.loseAll('angular-provides-itself', `${facts.name} provides ${token.name} and asks for it too, and finds its own; in the form it would find the one around it.`, entry);
      else site.steps.push({ kind: 'provide', context: token.name, value: site.code.rewrite(t.callExpression(t.memberExpression(t.identifier(THIS), t.identifier(member)), []), { world: 'script' }), at: report.at(entry) });
    }
    const view = new View(this);
    const { host } = this.input;
    const inside = view.nodes(template.nodes, TOP);
    view.settle();
    const around = host ? (elementNode(host.element, [], TOP, view, true)[0] as Extract<FormNode, { kind: 'element' }>) : null;
    const { controls } = this;
    if (controls) {
      t.traverseFast(controls, (n) => report.took(n));
      report.trust('angular-own-file', `controlField comes from a file Morph writes: ${STANDS_FOR.controlled}.`, controls);
    }
    const kept = controls ? [{ name: '$controlled', value: true as const, at: report.at(controls) }] : [];
    const nodes = host && around ? [{ ...around, tag: host.tag, attrs: [...around.attrs, ...kept], children: inside }] : inside;
    const props = [...setup.props];
    for (const p of this.asked.values()) if (!props.some((x) => x.name === p.name)) props.push(p);
    for (const p of props) if (!table.kinds.has(propLocal(p.name))) table.fix(propLocal(p.name), 'prop');
    const place = report.at(node);
    const [root, more] = nodes;
    const { rest } = setup;
    const component: FormComponent = {
      name: facts.name,
      exported: !t.isClassDeclaration(at),
      isDefault: t.isExportDefaultDeclaration(at),
      propsType: null,
      props,
      rest,
      attributesOf: rest ? spreadOn(nodes, rest) : null,
      // what a parent writes on the tag beside the inputs stands on that element
      ...(host ? { fallthrough: true as const } : {}),
      typeParams: t.isTSTypeParameterDeclaration(node.typeParameters) ? node.typeParameters : null,
      forwards: setup.forwards,
      ...(setup.refType ? { refType: setup.refType } : {}),
      steps: site.steps,
      names: table.kinds,
      view: root && !more ? root : { kind: 'group', children: nodes, at: place },
      at: place,
    };
    new SharedChanges(site).component(component);
    this.input.defaults.settle(component, table.taken);
    component.names = ordered(table.kinds);
    withNamesApart(component.names, (visitor) => walkComponent(component, visitor));
    return component;
  }

  showsMarkup(prop: string, givesValues: boolean): string {
    const found = this.setup.props.find((p) => propLocal(p.name) === prop)!;
    if (givesValues) found.args = ['context'];
    return found.name;
  }

  /** `<ng-content>`: the prop a parent fills by what it writes between the tags. */
  content(node: TmplAstContent): string | null {
    const { report } = this.site;
    if (node.selector !== '*') {
      report.loseAll('angular-content-select', `<ng-content select="${node.selector}"> takes only some of what a parent puts here, picked by a selector, and the form knows markup by the name of its prop.`, node);
      return null;
    }
    // `<ng-content>nobody</ng-content>`: Angular itself asks whether anything was put here
    const asks = node.children.length > 0;
    this.ask({ name: 'children', type: null, optional: true, fallback: null, markup: true, ...(asks ? { asked: true as const } : {}), at: report.at(node) });
    return 'children';
  }

  private ask(prop: FormProp): void {
    const known = this.asked.get(prop.name);
    if (known && prop.asked) known.asked = true;
    if (known) return;
    this.asked.set(prop.name, prop);
    if (!this.table.kinds.has(propLocal(prop.name))) this.table.fix(propLocal(prop.name), 'prop');
  }

  // What the decorator says.

  private decorator(): void {
    const { report } = this.site;
    const { decorator, object, name } = this.facts;
    report.took(decorator, decorator.expression, object);
    if (t.isCallExpression(decorator.expression)) report.took(decorator.expression.callee, decorator.expression.arguments[0]);
    for (const p of object?.properties ?? []) {
      const key = t.isObjectProperty(p) ? keyOf(p) : null;
      const value = t.isObjectProperty(p) && t.isExpression(p.value) ? unwrap(p.value) : undefined;
      switch (key) {
        // how it is found, how it is compiled, and what stands in the template, which is read there
        case 'selector':
        case 'imports':
        case 'template':
        case 'templateUrl':
        case 'preserveWhitespaces':
          report.leftOut(p);
          break;
        case 'standalone':
          if (t.isBooleanLiteral(value, { value: true })) report.leftOut(p);
          else report.loseAll('angular-module', `${name} belongs to an NgModule, and what it finds in its template is said there.`, p);
          break;
        case 'changeDetection':
          // both ways show every change of a signal; a plain field that changes is refused where it is shown
          report.leftOut(p);
          break;
        case 'styles':
        case 'styleUrl':
        case 'styleUrls':
          this.sheets(key, value, p);
          break;
        case 'encapsulation':
          if (t.isMemberExpression(value) && /^(Emulated|None)$/.test(memberKey(value) ?? '')) report.leftOut(p);
          else report.loseAll('angular-encapsulation', 'This puts the component into a shadow tree of its own, where styles and events work otherwise, and the form has no word for that.', p);
          break;
        case 'host':
          report.leftOut(p);
          break;
        case 'providers':
          this.providers(value, p);
          break;
        default:
          report.loseAll('angular-decorator', `${key ?? 'A member'} in the decorator of ${name} has no reading here.`, p);
      }
    }
    this.hostNote(decorator);
  }

  /** contexts the component hands down, and the member that has the value */
  private readonly provided: { token: t.Identifier; member: string; node: t.Node }[] = [];

  private providers(value: t.Expression | undefined, at: t.Node): void {
    const { report, project, file } = this.site;
    const entries = t.isArrayExpression(value) ? value.elements : [null];
    const all = entries.map((e) => {
      const found = providedBy(e, this.facts.name, project.namesOf(file));
      return found && project.token(file, found.token.name) ? { ...found, node: e! } : null;
    });
    if (all.some((x) => x === null)) return report.loseAll('angular-providers', `${this.facts.name} provides something the form has no word for: only a signal of the class itself, under a token of the project, is a context.`, at);
    report.leftOut(at);
    this.provided.push(...all.filter((x) => x !== null));
  }

  /** What is still different about the element Angular puts around the component (host.ts). */
  private hostNote(at: t.Node): void {
    const { report } = this.site;
    const { name, selector } = this.facts;
    if (isBoxless(this.facts)) {
      return report.trust(
        'angular-host',
        `Angular puts an element <${selector ?? 'ng-component'}> around ${name}, which the form leaves out: with display: contents it has no box, and events and inherited styles pass through it. It is still there for a selector that counts children or asks for a direct child.`,
        at,
      );
    }
    if (!this.input.host) report.lose('angular-host', `Which element Angular puts around ${name}, or what stands on it, cannot be told: its selector (${selector ?? 'none'}) names no single tag, or something of \`host\` is no plain text.`, at);
  }

  private sheets(key: string, value: t.Expression | undefined, p: t.Node): void {
    const { report } = this.site;
    const texts = textsOf(value);
    report.leftOut(p);
    const reach = this.facts.meta.get('encapsulation');
    const everywhere = t.isMemberExpression(reach) && memberKey(reach) === 'None';
    for (const text of texts) {
      const css = text === null || key === 'styles' ? text : this.input.sheet(text);
      if (everywhere && text !== null && key !== 'styles') this.sheetsOfThePage.push(/^\.{0,2}\//.test(text) ? text : `./${text}`);
      else if (css === null) report.lose('angular-style', text === null ? 'This style is put together while the code runs.' : `The style sheet ${text} is not among the files.`, p);
      else if (everywhere && css.trim()) this.styles.push({ css, scoped: false, at: report.at(p) });
      else if (/:host\b|::ng-deep/.test(css)) report.lose('angular-host-style', 'This style reaches the element around the component or the components inside it, and the form has styles only for the elements of the component itself.', p);
      else if (css.trim()) this.styles.push({ css, scoped: true, at: report.at(p) });
    }
  }
}
