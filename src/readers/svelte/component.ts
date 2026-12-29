import * as t from '@babel/types';
import { withNamesApart } from '../../form/live/apart.js';
import { reportMadeAgain, type Defaults } from '../../form/live/defaults.js';
import { Comparisons, reportCompared } from '../../form/live/identity.js';
import { ordered, spreadOn, typeParams } from '../../form/live/finish.js';
import type { Meaning } from '../../form/live/meaning.js';
import { Shapes } from '../../form/live/shapes.js';
import { SharedChanges } from '../../form/live/shared.js';
import { Table } from '../../form/live/table.js';
import { id, isMember, memberKey } from '../../form/live/tree.js';
import { propLocal } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormComponent, FormImport, FormNode, FormProp, FormStep } from '../../form/types.js';
import { walkComponent } from '../../form/walk.js';
import { SvelteCode } from './code.js';
import { ComponentSetup } from './component-setup.js';
import { freshIn } from './hooks.js';
import { readsState } from './live.js';
import { publicName, SvelteNames, usesRunes } from './names.js';
import type { Fragment, Part, SvelteNode } from './nodes.js';
import { outside } from './outside.js';
import type { SvelteFile } from './parse.js';
import { propsTypeOf, type Project } from './project.js';
import type { Report } from './report.js';
import { scanTemplate, type Scan } from './scan.js';
import type { Site } from './site.js';
import { subscribed } from './stores.js';
import { listsAttributes, withoutMember } from './types.js';
import { Uses } from './uses.js';
import { announcedChanges } from './announced.js';
import { OwnFunctions } from './own-uses.js';
import { TOP, View, type Around, type Owner, type Tag } from './view.js';

export interface ComponentInput {
  file: string;
  source: string;
  parsed: SvelteFile;
  project: Project;
  report: Report;
  /** the imports of the file's form, for what the component needs beside them */
  imports: FormImport[];
  defaults: Defaults;
}

/** One `.svelte` file: its script and its template read together. */
export class ComponentReader implements Owner {
  readonly site: Site;
  readonly template: SvelteFile['code'];
  readonly fragment: Fragment;
  readonly own: OwnFunctions;
  private readonly table: Table;
  private readonly scan: Scan;
  private readonly names: SvelteNames;
  /** props the code and the template ask for: slots, forwarded events, members of `$$props` */
  private readonly asked = new Map<string, FormProp>();
  private readonly heads: FormNode[] = [];
  private readonly view: View;
  private setupOf: ComponentSetup | null = null;
  private readonly setup: t.Statement[];

  constructor(
    private readonly input: ComponentInput,
    /** the code of the file outside the component, with its imports */
    private readonly module: t.Statement[],
    /** the code of the component's script */
    setup: t.Statement[],
  ) {
    const { file, project, report, parsed } = input;
    this.template = parsed.code;
    this.fragment = parsed.fragment;
    this.names = new SvelteNames(module);
    this.own = new OwnFunctions(input.source, report);
    this.setup = setup = this.own.takeFrom(setup);
    this.scan = scanTemplate(parsed.fragment, parsed.code);
    const steps: FormStep[] = [];
    const { names } = this;
    const runes = parsed.options?.runes ?? [...setup, ...module, ...this.scan.pieces.map((p) => p.node)].some((n) => usesRunes(n));
    const announced = runes ? new Set<number>() : announcedChanges([...setup, ...this.scan.pieces.map((p) => p.node)], report);
    const uses = new Uses(setup, this.scan.pieces, names, !runes);
    this.table = new Table(names.declared, (name) => (runes ? null : this.builtIn(name)));
    const shapes = new Shapes(project.files, file, (n) => this.table.shapes.get(n) ?? null);
    const code = new SvelteCode(this.table, report, shapes, names);
    this.site = {
      file,
      files: project.files,
      report,
      table: this.table,
      shapes,
      code,
      names,
      uses,
      project,
      steps,
      typescript: parsed.typescript,
      legacy: !runes,
      idle: new Set(),
      lastSeen: new Set(),
      asks: (prop) => this.ask(prop),
      fresh: (base) => freshIn(base, this.table),
      at: (node) => report.at(node),
    };
    code.announced = announced;
    code.setsUp = (n) => project.hook(file, n) !== null || project.isStateful(file, n);
    code.isState = (n) => readsState(n, this.site);
    this.view = new View(this);
  }

  /** Reads the script, then the markup, and what the two say together. */
  read(): FormComponent {
    const { site, table, scan } = this;
    const { report, file, parsed } = this.input;
    const setup = new ComponentSetup(site, scan, this.input.imports);
    this.setupOf = setup;
    setup.prepare(this.setup);
    setup.nameGiven();
    // a slot is a prop of the form, so what is inside makes room for its name too
    for (const slot of scan.slots.keys()) table.taken.add(slotProp(slot));
    for (const listen of this.outerStores()) listen();
    setup.read(this.setup);
    setup.settle();
    const nodes = this.view.nodes(parsed.fragment, { ...TOP, keeps: parsed.options?.preserveWhitespace === true, svg: parsed.options?.namespace === 'svg' });
    const props = [...setup.props];
    const has = (name: string): boolean => props.some((p) => p.name === name);
    for (const [name, at] of site.code.sent) if (!has(name)) props.push({ name, type: null, optional: true, fallback: null, markup: false, at: report.at(at) });
    for (const [name, at] of site.code.slots) if (!has(name) && !this.asked.has(name)) props.push({ name, type: null, optional: true, fallback: null, markup: true, at: report.at(at) });
    for (const p of this.asked.values()) if (!has(p.name)) props.push(p);
    for (const p of props) if (!table.kinds.has(propLocal(p.name))) table.fix(propLocal(p.name), 'prop');
    const all = [...this.heads, ...nodes];
    const [root, more] = all;
    const whole = report.lines.whole(file);
    const { rest } = setup;
    const propsType = this.propsType(setup);
    const component: FormComponent = {
      name: site.project.nameOf(file),
      exported: true,
      isDefault: true,
      defaultOnly: true,
      propsType,
      props,
      rest,
      attributesOf: rest && !(propsType && listsAttributes({ type: propsType, file }, site.project.files)) ? spreadOn(nodes, rest) : null,
      typeParams: parsed.generics ? typeParams(parsed.generics) : null,
      forwards: setup.forwards,
      ...(setup.refType ? { refType: setup.refType } : {}),
      steps: site.steps,
      names: table.kinds,
      view: root && !more ? root : { kind: 'group', children: all, at: whole },
      at: whole,
    };
    const shared = new SharedChanges(site);
    shared.component(component);
    setup.effects.close(shared.changes);
    // without runes the state holds the very object it is given
    if (!site.legacy) {
      const compared = new Comparisons(component.steps, table, this.module, false);
      reportCompared(compared.in((v) => walkComponent(component, v)), report, 'Svelte');
    }
    this.input.defaults.settle(component, table.taken, !site.legacy);
    reportMadeAgain(component, report, 'Svelte', false);
    component.names = ordered(table.kinds);
    withNamesApart(component.names, (visitor) => walkComponent(component, visitor));
    return component;
  }

  /** The type written for all props, without the element a parent reaches, which is no prop of the form. */
  private propsType(setup: ComponentSetup): t.TSType | null {
    for (const s of this.setup) {
      if (!t.isVariableDeclaration(s)) continue;
      for (const d of s.declarations) {
        const init = d.init ? unwrap(d.init) : null;
        if (!t.isCallExpression(init) || this.names.rune(init.callee) !== '$props') continue;
        const written = propsTypeOf(d, init);
        return written && setup.elementProps.reduce((type, name) => withoutMember(type, name), copy(written));
      }
    }
    return null;
  }

  /** The members of the props' type that are no props in the form. */
  get elementProps(): readonly string[] {
    return this.setupOf?.elementProps ?? [];
  }

  /** `$cart`, for a store that is imported or is a prop: it is listened to from the start. */
  private outerStores(): (() => void)[] {
    const { site, table, names } = this;
    const out: (() => void)[] = [];
    for (const name of [...site.uses.used()]) {
      const store = name.slice(1);
      if (!name.startsWith('$') || name.startsWith('$$') || !store || names.rune(id(name))) continue;
      const isProp = table.meaning(store, 'script')?.is === 'place';
      if (!names.declared.has(store) && !isProp) continue;
      const reading = subscribed(store, site.uses.of(name)[0]!.node, site, this.input.imports, isProp);
      out.push(() => reading.read());
    }
    return out;
  }

  private ask(prop: FormProp): void {
    if (this.asked.has(prop.name)) return;
    this.asked.set(prop.name, prop);
    if (!this.table.kinds.has(propLocal(prop.name))) this.table.fix(propLocal(prop.name), 'prop');
  }

  // What the template asks of its component.

  tag(name: string, around: Around): Tag {
    const [head, ...members] = name.split('.') as [string, ...string[]];
    const { table, names, site } = this;
    if (around.locals.has(head) || table.has(head)) {
      const node = members.reduce<t.Expression>((o, k) => t.memberExpression(o, id(k)), id(head));
      return { is: 'value', name, picks: this.view.rewrite(node, around) };
    }
    if (!names.declared.has(head)) {
      site.report.lose('svelte-unknown-tag', `<${name}> is neither imported nor declared here.`, site.report.lines.whole(site.file));
      return { is: 'component', name, file: null };
    }
    const found = site.files.find(site.file, head);
    return { is: 'component', name, file: !members.length && found?.in === 'files' && 'component' in found ? found.component : null };
  }

  givesValues(slot: string): boolean {
    return this.scan.slots.get(slot) === true;
  }

  slot(slot: string, args: string[], at: t.Node | SvelteNode): string {
    const name = slotProp(slot);
    const place = this.site.report.at(at as SvelteNode);
    if (this.setupOf?.props.some((p) => p.name === name)) {
      this.site.report.loseAll('svelte-slot-name', `The slot ${slot} has the name of a prop of this component, and in the form a slot is a prop; give one of them another name.`, at as SvelteNode);
      return name;
    }
    const known = this.asked.get(name);
    if (known) {
      if (args.length) known.args = args;
    } else this.ask({ name, type: null, optional: true, fallback: null, markup: true, ...(args.length ? { args } : {}), at: place });
    return name;
  }

  outside(node: Part): void {
    this.heads.push(...outside(node, this.view));
  }

  /** The names every component of Svelte 4 has. */
  private builtIn(name: string): Meaning | null {
    switch (name) {
      case '$$restProps':
        return { is: 'attrs', name: this.setupOf!.gathers('restProps') };
      case '$$slots':
        return { is: 'slots' };
      case '$$props':
        return this.wholeProps();
      default:
        return null;
    }
  }

  /** `$$props.class`: each member is a prop. The object as one value has the declared props in it too. */
  private wholeProps(): Meaning {
    const { site } = this;
    const members = new Map<string, Meaning>();
    for (const u of site.uses.of('$$props')) {
      const [parent] = u.above;
      const key = isMember(parent) && parent.object === u.node ? memberKey(parent) : null;
      if (key === null) continue;
      const name = publicName(key);
      const declared = this.setupOf!.rows.find((r) => r.name === key);
      const known = declared && this.table.meaning(declared.local, 'script');
      if (known) members.set(key, known);
      else {
        this.ask({ name, type: null, optional: true, fallback: null, markup: false, at: site.report.at(u.node) });
        members.set(key, { is: 'place', cell: { name: propLocal(name), kind: 'prop', write: { by: 'nobody', why: 'it belongs to the parent' }, deep: false }, path: [] });
      }
    }
    return { is: 'object', what: '$$props', members };
  }
}

/** The prop a slot is: `<slot>` is what stands inside the component. */
function slotProp(slot: string): string {
  return slot === 'default' ? 'children' : slot;
}
