import * as t from '@babel/types';
import { capitalize } from '../../form/live/attributes.js';
import { propLocal, writeCell } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { declaredBy, unwrap } from '../../form/scope.js';
import type { FormProp } from '../../form/types.js';
import type { Meaning } from '../../form/live/meaning.js';
import { parts, type Shape } from '../../form/live/shapes.js';
import { besideMarkup } from '../../form/live/types.js';
import { id, isMember, isUndefined, keyOf, memberKey, propertyName, standsAt, wrappersOf } from '../../form/live/tree.js';
import { withMissing, withoutNull } from '../../form/live/values.js';
import { publicName } from './names.js';
import { isSnippetType, tellsOf } from './project.js';
import { Setup, type Reading } from './setup.js';
import { Reactive } from './reactive.js';
import { SCRIPT } from './site.js';
import { changesValue, type Use } from './uses.js';
import { snippetArguments } from './types.js';

type Row = ReturnType<Setup['s']['project']['declaredProps']>[number];

/** The script of a component: what a function with runes can do, and what the component takes from its parent. */
export class ComponentSetup extends Setup {
  readonly props: FormProp[] = [];
  /** the element or handle a ref of the parent reaches */
  forwards: string | null = null;
  refType: t.TSType | null = null;
  /** the props that hold an element of the component, which a parent reaches with its ref */
  readonly elementProps: string[] = [];
  /** the props as the script declares them */
  rows: readonly Row[] = [];
  /** the props held under one name, of which some are taken by theirs */
  private apart: { keys: Set<string>; name: string } | null = null;
  /** what `export function open()` gives a parent */
  private readonly exposed: { name: string; at: t.Node }[] = [];

  /** Finds the props first: their names are public, so everything else makes room for them. */
  prepare(statements: readonly t.Statement[]): void {
    const { s } = this;
    this.rows = s.project.declaredProps(s.file, s.names, statements);
    const { rows } = this;
    const filled = new Set((this.scan?.refs ?? []).flatMap((r) => (t.isIdentifier(r.code) ? [r.code.name] : [])));
    const gathered = statements.some((d) => t.isVariableDeclaration(d) && d.declarations.some(({ id, init }) => t.isObjectPattern(id) && id.properties.some((p) => t.isRestElement(p)) && !!init && this.isPropsCall(init)));
    const apart = (this.apart = this.takenApart(statements));
    for (const row of rows) {
      if (apart) {
        if (apart.keys.has(row.name)) this.take(row, rows);
        continue;
      }
      if (row.bindable && filled.has(row.local)) {
        this.given.add(row.local);
        this.elementProps.push(row.name);
      }
      // what only the type names is among the rest of the props, where the component gathers one
      else if (row.local || (!gathered && !this.isRefOnly(row))) this.take(row, rows);
    }
    // what they need inside has names that make room for all of the public ones
    const own = this.toKeep.map(({ row, prop, tells }) => ({ row, prop, tells, listener: this.listener(row, tells) }));
    for (const { row, prop, tells, listener } of own) this.written(row, prop, tells, listener);
  }

  /**
   * `let props = $props(); const { size = 48 } = $derived(props)` beside `<Dial {...props} />`: the props that are read by
   * name, and all the others, which are only handed on. Null where the props are held in any other way.
   */
  private takenApart(statements: readonly t.Statement[]): { keys: Set<string>; name: string } | null {
    const { s } = this;
    const [held] = statements.flatMap((x) => (t.isVariableDeclaration(x) ? x.declarations.filter((d) => t.isIdentifier(d.id) && !!d.init && this.isPropsCall(d.init)) : []));
    if (!held || this.rows.some((r) => r.type && isSnippetType(r.type, s.project.files))) return null;
    const { name } = held.id as t.Identifier;
    const keys = new Set<string>();
    let [spread, pattern] = [false, false];
    for (const u of s.uses.of(name)) {
      const [parent, above] = u.above;
      const key = isMember(parent) && parent.object === u.node ? memberKey(parent) : null;
      const taker = t.isCallExpression(parent) && s.names.rune(parent.callee) === '$derived' ? above : null;
      if (key !== null) keys.add(key);
      else if (u.template && !u.above.length) spread = true;
      else if (t.isVariableDeclarator(taker) && t.isObjectPattern(taker.id) && taker.id.properties.every((p) => t.isObjectProperty(p) && keyOf(p) !== null)) {
        pattern = true;
        for (const p of taker.id.properties) keys.add(keyOf(p as t.ObjectProperty)!);
      } else return null;
    }
    return spread && pattern && !keys.has('children') ? { keys, name } : null;
  }

  private isPropsCall(init: t.Expression): boolean {
    const call = unwrap(init);
    return t.isCallExpression(call) && this.s.names.rune(call.callee) === '$props';
  }

  /** `ref?: HTMLButtonElement` in the type of the props, for an element another prop of the pattern takes. */
  private isRefOnly(row: Row): boolean {
    return row.name === 'ref' && !row.local;
  }

  private take(row: Row, rows: readonly Row[]): void {
    const { s } = this;
    const name = publicName(row.name);
    if (this.props.some((p) => p.name === name)) return;
    const markup = (row.type !== null && isSnippetType(row.type, s.project.files)) || (this.scan?.rendered.has(row.local) ?? false) || (!row.type && name === 'children');
    const type = row.type?.type ?? null;
    // `Snippet | string`: the parent may give a text in its place, which the template has to tell apart
    const orText = markup && type !== null && besideMarkup(type).any;
    const local = propLocal(name);
    const given: Shape = type ? s.shapes.ofType({ type, file: row.type!.file }) : row.fallback ? { is: 'unknown' } : { is: 'unknown' };
    const shape = row.optional && !row.fallback ? withMissing(given, true) : row.fallback && given.is === 'choice' ? ({ is: 'choice', of: parts(given).filter((x) => x.is !== 'nothing') } as Shape) : given;
    s.table.fix(local, 'prop', markup ? { is: 'choice', of: [{ is: 'markup' }, { is: 'nothing' }] } : shape);
    const values = markup ? this.argumentsOf(row, type) : [];
    this.props.push({
      name,
      type: markup && !orText ? null : type,
      optional: row.optional,
      fallback: row.fallback && !isUndefined(unwrap(row.fallback)) ? copy(row.fallback) : null,
      markup,
      ...(values.length ? { args: values } : {}),
      at: s.report.at(row.node),
    });
    if (row.fallback && isUndefined(unwrap(row.fallback))) s.report.leftOut(row.fallback);
    if (!row.local) return;
    if (markup) return s.table.mean(row.local, { is: 'slot', prop: local, ...(orText ? { orText } : {}) });
    s.table.mean(row.local, { is: 'place', cell: { name: local, kind: 'prop', write: { by: 'nobody', why: 'it belongs to the parent' }, deep: false }, path: [] });
    const uses = s.uses.of(row.local);
    if (s.uses.isReplaced(row.local) || ((row.bindable || s.legacy) && uses.some(changesValue))) this.toKeep.push({ row, prop: local, tells: tellsOf(row.name, new Set(rows.map((r) => r.name))) });
  }

  /** The names of the values a snippet is called with. */
  private argumentsOf(row: Row, type: t.TSType | null): string[] {
    const count = Math.max(this.scan?.rendered.get(row.local) ?? 0, 0);
    const named = snippetArguments(type);
    return Array.from({ length: Math.max(count, named.length) }, (_, i) => named[i] ?? (count === 1 ? 'value' : `value${i + 1}`));
  }

  /** props the component gives another value, with the prop that tells the parent */
  private readonly toKeep: { row: Row; prop: string; tells: string }[] = [];

  /** The prop that tells the parent of a new value, which is there as soon as `bind:` can be. */
  private listener(row: Row, tells: string): string {
    const { s } = this;
    const listener = propLocal(tells);
    if (!row.bindable || this.props.some((p) => p.name === tells)) return listener;
    const value = id('value');
    if (row.type) value.typeAnnotation = t.tsTypeAnnotation(copy(row.type.type));
    const type = row.type ? t.tsFunctionType(null, [value], t.tsTypeAnnotation(t.tsVoidKeyword())) : null;
    this.props.push({ name: tells, type, optional: true, fallback: null, markup: false, at: s.report.at(row.node) });
    s.table.fix(listener, 'prop', { is: 'function', gives: () => ({ is: 'unknown' }) });
    return listener;
  }

  /** what a written prop needs in front of everything else */
  private readonly first: (() => void)[] = [];

  /**
   * A prop that the component gives another value. Svelte keeps it as the component's own until the parent gives a new
   * one, and with `bind:` the parent has it too; so it is a cell that follows the prop, and a function that sets both.
   */
  private written(row: Row, prop: string, tells: string, listener: string): void {
    const { s } = this;
    const shape = s.table.shapes.get(prop);
    const kept = s.table.claim(`${prop}Now`, 'cell', shape);
    const setter = s.table.claim(`set${capitalize(prop)}`, 'function');
    s.table.mean(row.local, { is: 'place', cell: { name: kept, kind: 'cell', write: { by: 'call', name: setter }, deep: true }, path: [] });
    if (s.legacy) s.code.quiet.add(kept);
    const { bindable } = row;
    const at = s.report.at(row.node);
    const type = row.type ? (row.optional && !row.fallback ? t.tsUnionType([copy(row.type.type), t.tsUndefinedKeyword()]) : row.type.type) : null;
    this.first.push(() => {
      const next = s.fresh('next');
      s.steps.push({ kind: 'cell', name: kept, init: id(prop), lazy: false, type, at });
      s.steps.push({ kind: 'effect', when: 'before-update', deps: [id(prop)], body: t.blockStatement([t.expressionStatement(writeCell(kept, id(prop)))]), at });
      const tell = bindable ? [t.expressionStatement(t.optionalCallExpression(id(listener), [id(next)], true))] : [];
      s.steps.push({ kind: 'function', name: setter, node: t.arrowFunctionExpression([id(next)], t.blockStatement([t.expressionStatement(writeCell(kept, id(next))), ...tell])), at });
      if (bindable) s.report.trust('svelte-bindable', `A parent that writes bind:${row.name} is told of a new value through ${tells}, and gives it back as ${publicName(row.name)}.`, row.node);
    });
  }

  override read(statements: t.Statement[]): void {
    const { s } = this;
    for (const make of this.first) make();
    const reactive = s.legacy ? new Reactive(s, statements) : null;
    reactive?.declare();
    super.read(reactive ? reactive.others : statements);
    reactive?.read();
    if (!this.exposed.length) return;
    // a parent reaches these through `bind:this`
    const members = this.exposed.flatMap(({ name, at }) => {
      const m = this.s.table.meaning(name, 'script');
      const value = m && this.s.code.read(m, at);
      return value ? [t.objectProperty(propertyName(name), value, false, t.isIdentifier(value, { name }))] : [];
    });
    if (this.forwards) return this.s.report.loseAll('svelte-two-handles', 'A parent reaches an element of this component and functions it exports; the form has one of the two.', this.exposed[0]!.at);
    this.forwards = 'expose';
    this.s.steps.push({ kind: 'expose', members: t.objectExpression(members), at: this.s.report.at(this.exposed[0]!.at) });
  }

  protected override statement(x: t.Statement): Reading {
    const { s } = this;
    if (s.legacy && t.isVariableDeclaration(x) && x.declarations.some((d) => t.isIdentifier(d.id) && this.isProp(d.id.name))) return this.exportedLater(x);
    if (!t.isExportNamedDeclaration(x)) return super.statement(x);
    if (x.source) return { read: () => s.report.loseAll('svelte-export', 'This hands on something of another file, which a component of the form does not do.', x) };
    const inner = x.declaration;
    if (!inner) {
      // `export { focus }`, and `export { className as class }`, which project.ts has among the props
      const props = new Set(s.legacy ? this.rows.map((r) => r.local) : []);
      for (const y of x.specifiers) if (t.isExportSpecifier(y) && !props.has(y.local.name)) this.exposed.push({ name: y.local.name, at: y });
      return { read: () => s.report.leftOut(x) };
    }
    if (t.isTSInterfaceDeclaration(inner) || t.isTSTypeAliasDeclaration(inner)) return { read: () => s.report.took(x, inner) };
    if (s.legacy && t.isVariableDeclaration(inner) && inner.kind !== 'const') {
      return {
        read: () => {
          s.report.took(x, inner);
          for (const d of inner.declarations) s.report.took(d, d.id);
          this.settleGiven(inner.declarations);
        },
      };
    }
    for (const name of declaredBy(inner)) this.exposed.push({ name, at: x });
    const made = super.statement(inner);
    return { ...(made.shape ? { shape: made.shape } : {}), read: () => (s.report.took(x), made.read()) };
  }

  private isProp(local: string): boolean {
    return this.rows.some((r) => r.local === local);
  }

  /** `let className = ''; export { className as class }` */
  private exportedLater(x: t.VariableDeclaration): Reading {
    const { s } = this;
    if (!x.declarations.every((d) => t.isIdentifier(d.id) && this.isProp(d.id.name))) {
      return { read: () => s.report.loseAll('svelte-props', 'Some of the names declared together here are props and some are not; declare them apart.', x) };
    }
    return {
      read: () => {
        s.report.took(x);
        for (const d of x.declarations) s.report.took(d, d.id);
        this.settleGiven(x.declarations);
      },
    };
  }

  /** `export let ref = null` for an element of the component. */
  private settleGiven(declarations: readonly t.VariableDeclarator[]): void {
    for (const d of declarations) if (t.isIdentifier(d.id) && this.given.has(d.id.name)) this.element(d.id.name, d.id, d.init ?? null);
  }

  private element(local: string, at: t.Node, fallback: t.Expression | null): void {
    const { s } = this;
    s.report.leftOut(fallback);
    const row = this.rows.find((r) => r.local === local);
    const type = row?.type ? withoutNull(row.type.type) : null;
    const cell = s.table.cellOf(local);
    if (!cell) return;
    if (cell.kind !== 'element') return s.report.loseAll('svelte-given-shown', `The element ${local} is kept for the parent, and what is shown here follows it too; keep it in a $state of its own beside that.`, at);
    if (this.forwards) return s.report.loseAll('svelte-two-handles', 'A parent reaches two elements of this component through props of their own; the form has one ref.', at);
    this.forwards = cell.name;
    this.refType = type;
    s.steps.push({ kind: 'element', name: cell.name, type, at: s.report.at(at) });
  }

  /** Gives the elements a parent reaches their names. */
  nameGiven(): void {
    const { s } = this;
    for (const local of this.given) {
      const shown = s.uses.of(local).some((u) => u.tracked === 'shown');
      const form = s.table.claim(local, shown ? 'cell' : 'element');
      s.table.mean(local, { is: 'place', cell: { name: form, kind: shown ? 'cell' : 'element', write: { by: 'cell' }, deep: false }, path: [] });
    }
  }

  protected override asProps(d: t.VariableDeclarator, _call: t.CallExpression, tookCall: () => void): Reading | null {
    const { s } = this;
    const { report } = s;
    if (t.isIdentifier(d.id)) return this.whole(d, d.id, tookCall);
    if (!t.isObjectPattern(d.id)) return null;
    const elements: { local: string; at: t.Node; fallback: t.Expression | null }[] = [];
    const read: (() => void)[] = [];
    for (const p of d.id.properties) {
      if (t.isRestElement(p)) {
        if (!t.isIdentifier(p.argument)) return this.lost(d, 'svelte-props-pattern', 'The rest of the props is taken apart further here.');
        this.gathers(p.argument.name);
        read.push(() => report.took(p, p.argument));
        continue;
      }
      const key = keyOf(p);
      const local = t.isAssignmentPattern(p.value) ? p.value.left : p.value;
      if (key === null || !t.isIdentifier(local)) return this.lost(d, 'svelte-props-pattern', 'A prop is taken apart further here, which Svelte follows and the form has no step for; take the prop by its name.');
      const bound = t.isAssignmentPattern(p.value) ? unwrap(p.value.right) : null;
      if (t.isAssignmentPattern(p.value)) report.took(...wrappersOf(p.value.right));
      const call = t.isCallExpression(bound) && s.names.rune(bound.callee) === '$bindable' ? bound : null;
      if (call) read.push(() => report.took((p.value as t.AssignmentPattern).right, call, call.callee));
      if (this.given.has(local.name)) elements.push({ local: local.name, at: p, fallback: call ? ((call.arguments[0] as t.Expression | undefined) ?? null) : bound });
      read.push(() => report.took(p, p.key, p.value, local));
    }
    return {
      read: () => {
        tookCall();
        report.took(d.id);
        read.forEach((r) => r());
        for (const e of elements) this.element(e.local, e.at, e.fallback);
      },
    };
  }

  /** the name the rest of the props has in the form */
  rest: string | null = null;

  gathers(name: string): string {
    this.rest ??= this.s.table.claim(name, 'rest', { is: 'object', members: null });
    this.s.table.mean(name, { is: 'attrs', name: this.rest });
    return this.rest;
  }

  /** `let props = $props()`: each member is a prop, where only members of it are used. */
  private whole(d: t.VariableDeclarator, name: t.Identifier, tookCall: () => void): Reading {
    const { s } = this;
    const rows = new Map(this.rows.map((r) => [r.name, r]));
    const apart = this.apart;
    if (apart?.name === name.name) {
      const members = this.membersOf(apart.keys, rows, d);
      // what nobody named comes first, as in `{ ...props, size }`
      this.gathers(name.name);
      s.table.mean(name.name, { is: 'object', what: 'the props', members: new Map([[`...${name.name}`, { is: 'attrs', name: this.rest! } as Meaning], ...members]) });
      return { read: () => (tookCall(), s.report.took(d.id)) };
    }
    const keys = new Set<string>();
    for (const u of s.uses.of(name.name)) {
      const [parent] = u.above;
      const key = isMember(parent) && parent.object === u.node ? memberKey(parent) : null;
      // `<button {...props}>`: everything the parent gives, with its members read out of it
      if (key === null && u.template && !u.above.length && !this.rows.some((r) => r.type && isSnippetType(r.type, s.project.files)) && !s.uses.of(name.name).some(readsChildren)) {
        this.gathers(name.name);
        return { read: () => (tookCall(), s.report.took(d.id)) };
      }
      if (key === null) return this.lost(d, 'svelte-props-whole', `The props are used here as one object (${name.name}); take those it needs by name, and the others with a rest.`);
      keys.add(key);
    }
    s.table.mean(name.name, { is: 'object', what: 'the props', members: this.membersOf(new Set([...rows.keys(), ...keys]), rows, d) });
    return { read: () => (tookCall(), s.report.took(d.id)) };
  }

  /** What each member of the props stands for, with the ones no type names declared too. */
  private membersOf(keys: ReadonlySet<string>, rows: ReadonlyMap<string, Row>, d: t.Node): Map<string, Meaning> {
    const members = new Map<string, Meaning>();
    for (const key of keys) {
      if (!rows.has(key)) this.take({ name: key, local: '', type: null, optional: true, fallback: null, bindable: false, node: d }, []);
      const p = this.props.find((x) => x.name === publicName(key));
      if (!p) continue;
      const cell = { name: propLocal(p.name), kind: 'prop', write: { by: 'nobody', why: 'it belongs to the parent' }, deep: false } as const;
      members.set(key, p.markup ? { is: 'slot', prop: cell.name } : { is: 'place', cell, path: [] });
    }
    return members;
  }

  /** The defaults of the props, once every name they may use is known. */
  settle(): void {
    this.effects.settle();
    for (const p of this.props) if (p.fallback) p.fallback = standsAt(this.s.code.rewrite(p.fallback, SCRIPT), p.fallback);
  }
}

/** `props.children`: markup, which is no attribute. */
function readsChildren({ node, above: [parent] }: Use): boolean {
  return isMember(parent) && parent.object === node && memberKey(parent) === 'children';
}
