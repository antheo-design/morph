import type { AttributeNode, DirectiveNode, ElementNode } from '@vue/compiler-dom';
import type { SFCTemplateBlock } from '@vue/compiler-sfc';
import * as t from '@babel/types';
import { writeCell, propLocal } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import type { FormComponent, FormImport, FormProp, FormStep } from '../../form/types.js';
import { walkComponent } from '../../form/walk.js';
import { withNamesApart } from '../../form/live/apart.js';
import { ordered, spreadOn, typeParams } from '../../form/live/finish.js';
import { Code, type World } from './code.js';
import { slotName } from './component-node.js';
import type { Composables } from './composables.js';
import { childFacts, slotsOf } from './facts.js';
import { checkBoxes } from './followed-boxes.js';
import { checkForeign } from './foreign.js';
import { ComponentSetup } from './component-setup.js';
import { packageTag } from './libraries.js';
import { Markup } from './markup.js';
import { boxOf, type Cell, type Meaning } from '../../form/live/meaning.js';
import { componentName } from '../../form/live/attributes.js';
import { camelize, capitalize } from './names.js';
import { settleOpen } from './open-props.js';
import type { AsSetup } from './options.js';
import { ownFile, type OwnFile } from './own-helpers.js';
import { reportMadeAgain, type Defaults } from '../../form/live/defaults.js';
import { Comparisons, reportCompared } from '../../form/live/identity.js';
import type { OwnHelpers } from './own-uses.js';
import { checkReach } from './reach.js';
import type { Report } from './report.js';
import { setterOf } from './setters.js';
import { Shapes } from '../../form/live/shapes.js';
import { SharedChanges } from '../../form/live/shared.js';
import type { Site } from './site.js';
import { Table } from '../../form/live/table.js';
import { TemplateRefs } from './template-refs.js';
import { id } from '../../form/live/tree.js';
import { Uses } from './uses.js';
import { how, TOP, viewOf, type Around, type ChildFacts, type Owner, type Tag } from './view.js';
import { drawn, renderedBy } from './vnodes.js';
import { VueNames } from './vue-names.js';

/** Components Vue has without an import. */
const BUILT_IN = new Set(['Teleport', 'Transition', 'TransitionGroup', 'KeepAlive', 'Suspense']);

export interface ComponentInput {
  file: string;
  /** the text of the whole file */
  code: string;
  /** what the names of the template and its tags are, for a component written with options */
  options?: Pick<AsSetup, 'template' | 'components' | 'render'>;
  /** the name of the constant that holds it, for a component made in a script */
  called?: string;
  template: SFCTemplateBlock | null;
  typescript: boolean;
  /** `<script setup generic="T">` */
  generic?: string;
  composables: Composables;
  report: Report;
  /** the imports of the file's form, for what the component needs beside them */
  imports: FormImport[];
  /** Morph's own functions in the file, which are no code of the component */
  own: OwnHelpers;
  defaults: Defaults;
}

/** One component of a `.vue` file: its script and its template read together. */
export class ComponentReader implements Owner {
  readonly report: Report;
  readonly source: string;
  readonly markup: Markup;
  readonly code: Code;
  readonly shapes: Shapes;
  readonly table: Table;
  readonly steps: FormStep[] = [];
  readonly site: Site;
  readonly refs: TemplateRefs;
  readonly own: OwnHelpers;
  private readonly names: VueNames;
  private readonly slots = new Map<string, FormProp>();
  /** the slots of the file, with whether it gives values to them */
  private readonly shown: ReadonlyMap<string, boolean>;
  private rest: string | null = null;
  /** the name the component gives itself, by which its own template can use it */
  private ownName: string | null = null;

  constructor(
    private readonly input: ComponentInput,
    /** the code of the file outside the component */
    private readonly module: t.Statement[],
    /** the code of the component's setup */
    private readonly setup: t.Statement[],
  ) {
    const { file, report, composables } = input;
    this.report = report;
    this.source = input.code;
    this.markup = new Markup(input.template, input.typescript, report);
    this.names = new VueNames(module, true, composables.notImported(file));
    this.own = input.own;
    this.shown = slotsOf(this.markup.nodes, [...setup, ...(input.options?.render ? [input.options.render] : [])], this.names);
    for (const name of this.own.names) this.names.declared.add(name);
    if (input.options) this.markup.rename(input.options.template);
    // the template of a component written with options does not see the names of its file
    const sees = (world: World): boolean => world === 'script' || !input.options;
    this.table = new Table(this.names.declared, (name, world) => (sees(world) ? this.names.meaning(name) : null) ?? (world === 'template' ? this.builtIn(name) : null));
    this.shapes = new Shapes(composables.files, file, (n) => this.table.shapes.get(n) ?? (this.code.slots.has(n) ? { is: 'markup' } : null));
    this.code = new Code(this.table, report, this.shapes, this.own);
    this.code.slotName = (slot) => this.slotProp(slot);
    this.code.draw = (node, args, isLocal) => drawn(node, args, isLocal, this);
    const vue = (callee: t.Node): string | null => this.names.of(callee);
    this.refs = new TemplateRefs(this.markup, setup, (el) => this.holder(el));
    this.site = {
      file,
      files: composables.files,
      report,
      table: this.table,
      shapes: this.shapes,
      code: this.code,
      uses: new Uses(setup, this.markup, vue, input.options?.render),
      composables,
      steps: this.steps,
      vue,
      typescript: input.typescript,
      called: null,
      ignoresResult: (tag, prop) => {
        const known = this.tag(tag);
        return known.is === 'component' && known.file !== null && this.child(known.file)?.props.get(prop)?.ignores === true;
      },
      idle: new Set(),
      lastSeen: new Set(),
    };
  }

  /** Reads the setup, then the view, and what the two say together. */
  read(): FormComponent {
    const { generic, options, called } = this.input;
    const setup = new ComponentSetup(this.site, this.refs, () => this.attrs());
    setup.prepare(this.setup);
    // a slot is a prop of the form, so what is inside makes room for its name too
    for (const slot of this.shown.keys()) this.table.taken.add(this.slotProp(slot));
    setup.read(this.setup);
    setup.settle();
    this.ownName = setup.options.name;
    this.reaches();
    const nodes = options?.render ? renderedBy(options.render, this) : viewOf(this.markup.nodes, TOP, this);
    const props = [...setup.props];
    const has = (name: string): boolean => props.some((p) => p.name === name);
    const withValues = new Set([...this.shown].filter(([, values]) => values).map(([slot]) => this.slotProp(slot)));
    for (const [name, at] of this.code.sent) if (!has(name)) props.push({ name, type: null, optional: true, fallback: null, markup: false, at: this.report.at(at) });
    for (const [name, at] of this.code.slots) if (!has(name) && !this.slots.has(name)) props.push({ name, type: null, optional: true, fallback: null, markup: true, ...(withValues.has(name) ? { args: ['scope'] } : {}), at: this.report.at(at) });
    for (const p of this.slots.values()) props.push(p);
    for (const p of props) if (!this.table.kinds.has(propLocal(p.name))) this.table.fix(propLocal(p.name), 'prop');
    if (this.rest) this.table.kinds.set(this.rest, 'rest');
    const [root, more] = nodes;
    const fallthrough = setup.options.inheritAttrs && root !== undefined && !more && (root.kind === 'element' || root.kind === 'component' || root.kind === 'when');
    const component: FormComponent = {
      name: called ?? (options && setup.options.name ? setup.options.name : componentName(this.input.file)),
      exported: true,
      isDefault: true,
      defaultOnly: true,
      propsType: setup.propsType,
      props,
      rest: this.rest,
      attributesOf: this.rest ? spreadOn(nodes, this.rest) : null,
      ...(fallthrough ? { fallthrough: true as const } : {}),
      typeParams: generic ? typeParams(generic) : null,
      forwards: setup.forwards,
      steps: this.steps,
      names: this.table.kinds,
      view: root && !more ? root : { kind: 'group', children: nodes, at: this.whole() },
      at: this.whole(),
    };
    if (setup.open.props.length || setup.open.events.length) settleOpen(component, setup.open, this.code.sent.keys(), this.report);
    const shared = new SharedChanges(this.site);
    shared.component(component);
    setup.close(shared.changes);
    const compared = new Comparisons(component.steps, this.table, this.module, true);
    reportCompared(compared.in((v) => walkComponent(component, v)), this.report, 'Vue');
    this.input.defaults.settle(component, this.table.taken);
    reportMadeAgain(component, this.report, 'Vue', true);
    component.names = ordered(this.table.kinds);
    checkForeign(this.site);
    checkBoxes(component, this.table, this.report);
    withNamesApart(component.names, (visitor) => walkComponent(component, visitor));
    return component;
  }

  private whole(): FormComponent['at'] {
    const lines = this.source.split('\n');
    return { file: this.input.file, line: 1, column: 0, endLine: lines.length, endColumn: lines.at(-1)!.length };
  }

  // What the template asks of its component.

  get taken(): ReadonlySet<string> {
    return this.table.taken;
  }

  tag(name: string): Tag {
    const pascal = capitalize(camelize(name));
    const [head, ...members] = name.split('.');
    const file = this.input.file;
    const { options } = this.input;
    for (const tried of members.length ? [head!] : [name, camelize(name), pascal]) {
      const written = options ? options.components.get(tried) : tried;
      if (written === undefined) continue;
      const m = this.table.meaning(written, 'script');
      if (m && m.is !== 'api') {
        if (this.table.has(written)) {
          const value = this.code.read(m.is === 'ref' ? { is: 'place', cell: m.cell, path: m.path ?? [] } : m, id(written));
          if (value) return { is: 'value', name: name, picks: members.reduce<t.Expression>((o, k) => t.memberExpression(o, t.identifier(k)), value) };
        }
      }
      if (m?.is === 'api') return { is: 'vue', name: m.name };
      if (!this.names.declared.has(written)) continue;
      const found = this.site.files.find(file, written);
      if (found?.in === 'package') return packageTag(found.from, found.imported, [written, ...members]);
      const component = found?.in === 'files' && 'component' in found ? found.component : null;
      return { is: 'component', name: [written, ...members].join('.'), file: component, from: null, imported: 'default' };
    }
    if (BUILT_IN.has(pascal)) return { is: 'vue', name: pascal };
    if (pascal === (this.ownName ?? componentName(file))) return { is: 'component', name: pascal, file, from: null, imported: 'default' };
    return { is: 'unknown' };
  }

  ofVue(name: string): string {
    const { imports } = this.input;
    const known = imports.find((i) => i.from === 'vue' && i.imported === name);
    if (known) return known.local;
    const local = this.fresh(name);
    imports.push({ from: 'vue', imported: name, local, typeOnly: false });
    this.table.taken.add(local);
    return local;
  }

  attrs(): string {
    this.rest ??= this.table.claim('attrs', 'rest', { is: 'object', members: null });
    return this.rest;
  }

  get attrsName(): string | null {
    return this.rest;
  }

  attrsMayHold(name: string): boolean {
    const own = name === 'class' ? 'className' : name;
    return !this.table.kinds.has(own) || this.table.kinds.get(own) !== 'prop';
  }

  /** The prop a slot given to another component is; what that component declares is not looked at here. */
  slotName(slot: string): string {
    return slotName(slot, () => false);
  }

  private slotProp(slot: string): string {
    return slotName(slot, (name) => this.table.kinds.get(name) === 'prop' && !this.slots.has(name));
  }

  givesValues(slot: string): boolean {
    return this.shown.get(slot) === true;
  }

  slot(slot: string, args: string[], at: AttributeNode | DirectiveNode | ElementNode): string {
    const name = this.slotProp(slot);
    const known = this.slots.get(name);
    if (!known) {
      this.slots.set(name, { name, type: null, optional: true, fallback: null, markup: true, ...(args.length ? { args } : {}), at: this.report.at(at) });
      this.table.fix(name, 'prop');
    } else if (args.length) known.args = args;
    return name;
  }

  ref(name: string, inList: boolean, at: AttributeNode | DirectiveNode): t.Expression | null {
    const m = this.table.meaning(this.refs.variable(name), 'script');
    if (m?.is !== 'ref' && !(m?.is === 'place' && !m.path.length)) {
      // nothing in the script reads it
      this.report.took(at);
      return null;
    }
    return this.filled({ is: 'ref', cell: m.cell, path: m.path ?? [] }, name, inList, at);
  }

  refIn(node: t.Expression, around: Around, at: DirectiveNode): t.Expression | null {
    const m = this.code.meaning(node, how(around));
    if (m?.is !== 'ref') return null;
    if (around.inList) this.report.loseAll('vue-ref-in-list', 'Vue makes a list of the elements this ref gets, one for each row, and the ref belongs to an object; keep them through a function.', at);
    this.code.tookChain(node);
    return this.filled(m, 'here', false, at);
  }

  /** What puts an element in a ref: its box, or a function that gives it as the new state. */
  private filled(m: Extract<Meaning, { is: 'ref' }>, name: string, inList: boolean, at: AttributeNode | DirectiveNode): t.Expression | null {
    const { cell } = m;
    const node = this.fresh('node');
    const own = t.memberExpression(boxOf(cell), t.identifier('current'));
    if (cell.kind === 'cell' && !m.path?.length) return t.arrowFunctionExpression([id(node)], writeCell(cell.name, id(node)));
    if (cell.kind !== 'box' && cell.kind !== 'element') {
      // state of another component or composable, which gives a function that sets it
      const set = setterOf(m, id(name), this.site);
      if (!set) this.report.loseAll('vue-given-ref', `The ref ${name} is kept by someone else, and nothing here can be told that sets it.`, at);
      this.report.took(at);
      return set;
    }
    if (!inList) return boxOf(cell);
    // Vue adds the element of each row to the list, and takes it out when the row goes
    const kept = this.fresh('kept');
    const list = cell.noneYet ? t.assignmentExpression('??=', copy(own), t.arrayExpression([])) : own;
    const add = t.expressionStatement(t.callExpression(t.memberExpression(list, t.identifier('push')), [id(node)]));
    const others = t.callExpression(t.memberExpression(copy(own), t.identifier('filter')), [t.arrowFunctionExpression([id(kept)], t.binaryExpression('!==', id(kept), id(node)))]);
    const leave = t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(t.assignmentExpression('=', copy(own), others))]));
    return t.arrowFunctionExpression([id(node)], t.blockStatement([add, t.returnStatement(leave)]));
  }

  changes(name: string): boolean {
    const kind = this.table.kinds.get(name);
    return kind !== undefined && kind !== 'element' && kind !== 'box' && kind !== 'function' && kind !== 'id';
  }

  step(step: FormStep): void {
    this.steps.push(step);
    if ('name' in step) this.table.fix(step.name, step.kind === 'cell' ? 'cell' : 'derived');
  }

  holding<T>(name: string, read: () => T): T {
    if (this.table.taken.has(name)) return read();
    this.table.taken.add(name);
    const out = read();
    this.table.taken.delete(name);
    return out;
  }

  fresh(base: string): string {
    let name = base;
    for (let n = 2; this.table.taken.has(name); n++) name = `${base}${n}`;
    return name;
  }

  private branches = 0;

  branchKey(): string {
    return `${componentName(this.input.file)}-${++this.branches}`;
  }

  child(file: string): ChildFacts | null {
    return childFacts(file, this.input.composables);
  }

  /** `v-motion-layout` and `v-motion-drag` come from a file Morph writes; it is known by its content, not by its name. */
  isMotion(directive: string): boolean {
    return this.ownDirective(directive) === 'motion-layout';
  }

  ofField(directive: string): 'controlled' | 'defaultValue' | 'defaultChecked' | null {
    const own = this.ownDirective(directive);
    if (own === 'controlled') return 'controlled';
    return own === 'default-value' ? (directive === 'default-checked' ? 'defaultChecked' : 'defaultValue') : null;
  }

  private ownDirective(directive: string): OwnFile | null {
    const { files } = this.site;
    const found = files.find(this.input.file, `v${capitalize(camelize(directive))}`);
    return found?.in === 'files' && 'declared' in found ? ownFile(files.text(found.declared.file) ?? '') : null;
  }

  /** What the script asks of other components through their refs. */
  private reaches(): void {
    for (const [key, places] of this.markup.refs) {
      for (const { node, inList } of places) {
        const tag = node.tagType === 1 ? this.tag(node.tag) : null;
        if (tag?.is !== 'component') continue;
        checkReach(this.site.uses.of(this.refs.variable(key)), node.tag, inList, tag.file ? this.child(tag.file)?.exposed : undefined, this.report);
      }
    }
  }

  /** What a template ref on this tag holds, when it is not an element. */
  private holder(el: ElementNode): Cell['holds'] | null {
    if (el.tagType !== 1) return null;
    const tag = this.tag(el.tag);
    if (tag.is === 'motion') return 'motion';
    return tag.is === 'component' || tag.is === 'value' ? 'component' : null;
  }

  /** The names every Vue template has. */
  private builtIn(name: string): Meaning | null {
    switch (name) {
      case '$attrs':
        return { is: 'attrs', name: this.attrs() };
      case '$slots':
        return { is: 'slots' };
      case '$emit':
        return { is: 'emit' };
      case '$props':
        return { is: 'object', what: 'the props', members: this.table.members };
      case '$nextTick':
        return { is: 'api', name: 'nextTick' };
      default:
        return null;
    }
  }
}
