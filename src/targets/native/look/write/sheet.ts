import * as t from '@babel/types';
import type { NativeContext } from '../../plan.js';
import { namesIn } from '../../tree.js';
import { placeIn, type VarPlace } from '../around.js';
import { AROUND, AROUND_HERE, CSS, isCode, PLATFORM, ROOM, SPAN_OF, VAR_OF, VARS, WINDOW, type NativeValue, type Plain } from '../native/values.js';
import type { StyleTree } from '../engine.js';
import { isValue } from '../read/conditions.js';
import type { Question, Subject } from '../world.js';
import { bare } from '../../elements/file.js';
import { isKeyword } from './takes.js';
import { DEEPEST, keysOf, shortened, type Bag, type Depths, type StylePart } from './compose.js';

/** What a place in the source gives a style that is written there. */
export interface Site {
  /** how a question is asked there; null when it cannot be */
  ask: (question: Question) => t.Expression | null;
  /** the size of the window, by name */
  window: (side: 'width' | 'height') => t.Expression;
  /** the colour of the text around the component, null outside of one; `here`: around the element itself */
  colour: (here?: boolean) => t.Expression | null;
  /** the variables that something out of sight sets, by name; null where nothing can hand them over */
  vars: (place: VarPlace) => t.Expression | null;
}

type Pick = Extract<StylePart, { kind: 'pick' }>;

const isSome = (test: t.Expression): boolean => t.isCallExpression(test) && t.isMemberExpression(test.callee) && t.isIdentifier(test.callee.property, { name: 'some' });

/** The operators whose answer is a yes or no; `i % 2` is a number. */
const COMPARES = /^(?:[<>]=?|[!=]==?|in|instanceof)$/;

/** Whether a choice is written as a table: the source picks from one, or there are too many to ask for each. */
/** Worth a table of its own: one of the source, or more than two values of which none is left out. A string that can be anything has no row. */
const isTable = ({ cases, rest, subject }: Pick): boolean => !rest.length && cases.filter(([, parts]) => parts.length).length > 1 && (subject.table !== null || (subject.all !== null && cases.length > 2));

interface Table {
  /** what its rows hold: entries of a style sheet, or plain values */
  rows: Map<string, Bag> | Map<string, NativeValue | undefined>;
  key: string;
  /** every place it is named in, renamed together when its name has to change */
  uses: t.Identifier[];
  /** the table of the source it was made from, and the one its keys are asked from */
  source: t.ObjectExpression | null;
  asked: t.ObjectExpression | null;
}

/** The style sheets of one output file: entries with names a reader can follow, each written once. */
export class StyleBook {
  private readonly names: Set<string>;
  private readonly entries = new Map<string, Bag>();
  private readonly byContent = new Map<string, string>();
  private readonly tables = new Map<string, Table>();
  private sheet: string | null = null;
  /** the name of the style that is being written, to tell what a condition added to it */
  private root = '';

  constructor(private readonly ctx: NativeContext) {
    this.names = namesIn(ctx.ast);
    // while the source is still as it was written: what is made of its tables needs their keys later
    for (const { declarator } of constantsOf(ctx.ast.program)) {
      const { id, init } = declarator;
      const keys = t.isIdentifier(id) && t.isTSTypeAnnotation(id.typeAnnotation) ? keyTypeOf(id.typeAnnotation.typeAnnotation) : null;
      const table = keys && init ? bare(init) : null;
      if (keys && t.isObjectExpression(table)) keyTypes.set(table, { keys, ctx });
    }
  }

  /** Whether the file uses a name anywhere. */
  has(name: string): boolean {
    return this.names.has(name);
  }

  /** A name nothing in the file uses. */
  free(wanted: string): string {
    // what a row is picked by may be a variable of CSS: `--tone`
    const named = t.isValidIdentifier(wanted, false) ? wanted : pascal(wanted).replace(/^[^A-Za-z_$]*/, '').replace(/^./, (c) => c.toLowerCase()) || 'one';
    let name = named;
    for (let i = 2; this.names.has(name); i++) name = `${named}${i}`;
    this.names.add(name);
    return name;
  }

  /** The style of an element as the expression for its `style`; null when there is nothing to say. */
  /** `then`: what comes after it, as code or as more of a style that is known; `depths`: how what takes the style over writes its sides. */
  expression(parts: readonly StylePart[], name: string, site: Site, then: readonly (t.Expression | readonly StylePart[])[] = [], depths: Depths = new Map()): t.Expression | null {
    this.root = name;
    const isKnown = (one: t.Expression | readonly StylePart[]): one is readonly StylePart[] => Array.isArray(one);
    const list = [...this.list(parts, name, site, new Map(depths)), ...then.flatMap((one) => (isKnown(one) ? this.list(one, `${name}Own`, site, new Map(DEEPEST)) : [one]))];
    const [only] = list;
    if (!only) return null;
    return list.length === 1 ? only : t.arrayExpression(list);
  }

  private list(parts: readonly StylePart[], name: string, site: Site, used: Map<string, number>): t.Expression[] {
    return parts.flatMap((part): t.Expression[] => {
      if (part.kind === 'bag') return this.bag(part.bag, name, site, used);
      if (part.kind === 'when') {
        const [first] = part.any;
        const asked = part.any.flatMap((question) => {
          const test = site.ask(question);
          return test ? [{ question, test }] : [];
        });
        if (!first || !asked.length) return this.list(part.no, name, site, used);
        const [yes, no] = [this.one(part.yes, `${name}${suffix(first)}`, site, used), this.one(part.no, `${name}${opposite(first)}`, site, used)];
        const test = asked.map((a) => a.test).reduce((a, b) => t.logicalExpression('||', a, b));
        if (yes && no) return [t.conditionalExpression(test, yes, no)];
        if (yes) return [t.logicalExpression('&&', asked.map((a) => this.boolean(a.test, a.question)).reduce((a, b) => t.logicalExpression('||', a, b)), yes)];
        return no ? [t.logicalExpression('&&', negated(test), no)] : [];
      }
      const { subject, cases, rest } = part;
      if (isTable(part) && cases.every(([, p]) => p.every((x) => x.kind === 'bag' && [...x.bag.values()].every((v) => !isCode(v) || v.fixed)))) return [this.table(part, name, used)];
      const made = new Map(cases.map(([value, own]) => [value, this.one(own, `${name}${pascal(value)}`, site, used)]));
      let out = this.one(rest, name, site, used);
      let asked = [...made];
      if (!out) {
        // with nothing for the rest only values with a style are asked for, and the last of all there are not even that
        asked = asked.filter(([, one]) => one);
        const last = asked.length > 1 && subject.all?.every((value) => made.get(value)) ? asked.pop() : null;
        if (last) out = last[1];
      }
      for (const [value, made] of asked.reverse()) {
        const test = site.ask({ kind: 'equals', key: '', subject, value });
        if (!test) continue;
        if (made && out) out = t.conditionalExpression(test, made, out);
        else if (made) out = t.logicalExpression('&&', test, made);
        else if (out) out = t.logicalExpression('&&', negated(test), out);
      }
      return out ? [out] : [];
    });
  }

  private one(parts: readonly StylePart[], name: string, site: Site, used: Map<string, number>): t.Expression | null {
    const list = this.list(parts, name, site, used);
    return list.length > 1 ? t.arrayExpression(list) : (list[0] ?? null);
  }

  /** `0 && styles.x` is a number, which is no style: a condition that can be one is made a yes or no. */
  private boolean(test: t.Expression, question: Question): t.Expression {
    if (question.kind !== 'test' || t.isUnaryExpression(test, { operator: '!' }) || (t.isBinaryExpression(test) && COMPARES.test(test.operator)) || isSome(test)) return test;
    return this.ctx.oracle.numberKind(this.ctx.file, question.code.loc) === 'never' ? test : t.unaryExpression('!', t.unaryExpression('!', test));
  }

  private bag(bag: Bag, name: string, site: Site, used: Map<string, number>): t.Expression[] {
    const short = shortened(bag, used);
    const fixed: Bag = new Map([...short].filter(([, v]) => !isCode(v) || v.fixed));
    const running = [...short].filter(([, v]) => isCode(v) && !v.fixed);
    const out: t.Expression[] = fixed.size ? [this.entry(fixed, name)] : [];
    if (running.length) out.push(t.objectExpression(running.map(([key, v]) => t.objectProperty(t.identifier(key), this.value(v, site)))));
    return out;
  }

  /** `styles.title`: an entry with this content, by the name it was first given. */
  entry(bag: Bag, wanted: string): t.Expression {
    const content = `${wanted} ${JSON.stringify([...bag].map(([k, v]) => [k, isCode(v) ? v.key : v]))}`;
    let name = this.byContent.get(content);
    if (!name) {
      name = wanted;
      for (let i = 2; this.entries.has(name); i++) name = `${wanted}${i}`;
      this.byContent.set(content, name);
      this.entries.set(name, bag);
    }
    this.sheet ??= this.has('styles') ? this.free('sheet') : this.free('styles');
    return t.memberExpression(t.identifier(this.sheet), t.identifier(name));
  }

  private table({ subject, cases }: Pick, name: string, used: Map<string, number>): t.Expression {
    const depth = new Map(used);
    const rows = new Map(cases.map(([value, parts]): [string, Bag] => {
      const own = new Map(depth);
      const bag = shortened(new Map(parts.flatMap((p) => (p.kind === 'bag' ? [...p.bag] : []))), own);
      for (const [side, level] of own) used.set(side, Math.max(level, used.get(side) ?? 0));
      return [value, bag];
    }));
    return this.tableOf(rows, subject, name, JSON.stringify([...rows].map(([k, b]) => [k, [...b].map(([p, v]) => [p, isCode(v) ? v.key : v])])));
  }

  /** `sizes[size]`: a row of a table, which takes the name of the table it was made from when nothing else needs that. */
  private tableOf(rows: Table['rows'], subject: Subject, name: string, key: string): t.Expression {
    const { ctx } = this;
    // a table of colours for one attribute has a name of its own; one of styles takes the place of the classes
    const from = isBags(rows) && subject.table && holdsClasses(subject.table) && constantOf(ctx.ast, subject.table);
    let found = [...this.tables].find(([, table]) => table.key === key);
    if (!found) {
      const more = `${this.root.endsWith('Text') ? 'text' : ''}${name.slice(this.root.length)}`;
      const wanted = from ? (more ? `${more.charAt(0).toLowerCase()}${more.slice(1)}${pascal(from)}` : from) : isBags(rows) ? `${name}${pascal(lastName(subject.code))}s` : `${name}s`;
      const isFree = from !== null && from !== false && wanted === from && ![...this.tables.keys()].includes(from);
      const table: Table = { rows, key, uses: [], source: from ? subject.table : null, asked: subject.table };
      const own = isFree ? from : this.free(wanted);
      this.tables.set(own, table);
      found = [own, table];
    }
    const id = t.identifier(found[0]);
    found[1].uses.push(id);
    const code = t.cloneNode(subject.code);
    if (!subject.told && !subject.table && this.isAnyText(subject.code)) {
      // every class it is given is a row, though its type is `string`
      const named = t.identifier(found[0]);
      found[1].uses.push(named);
      const table = t.tsTypeQuery(named);
      return t.memberExpression(id, t.tsAsExpression(code, t.tsTypeOperator(table, 'keyof')), true);
    }
    return t.memberExpression(id, subject.told === '!' ? t.tsNonNullExpression(code) : subject.told ? t.tsAsExpression(code, t.cloneNode(subject.told)) : code, true);
  }

  /** Whether the types say no more of a value than that it is a text. */
  private isAnyText(code: t.Expression): boolean {
    const { file, oracle } = this.ctx;
    return /\.[mc]?tsx?$/.test(file) && t.isTSStringKeyword(oracle.typeOfExpression(file, code.loc));
  }

  /** The type of a table whose keys the source spells out: asked for by any string, it has to say so again. */
  private tableType(rows: Table['rows'], asked: t.ObjectExpression | null): t.TSType | null {
    const known = asked && keyTypes.get(asked);
    // a type of another file has no name here; `string` has
    if (!known || (known.ctx !== this.ctx && !t.isTSStringKeyword(known.keys))) return null;
    const kinds = isBags(rows) ? [] : [...new Set([...rows.values()].map((v) => (v === undefined ? 'undefined' : typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string')))].sort();
    const values = kinds.map((kind) => (kind === 'number' ? t.tsNumberKeyword() : kind === 'boolean' ? t.tsBooleanKeyword() : kind === 'string' ? t.tsStringKeyword() : t.tsUndefinedKeyword()));
    const [only] = values;
    const value = isBags(rows) ? t.tsTypeReference(t.identifier(this.ctx.use('react-native', 'TextStyle', { type: true }))) : only && values.length === 1 ? only : t.tsUnionType(values);
    return t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.cloneNode(known.keys), value]));
  }

  /** A value that is no part of a style, as an expression that asks what it depends on: `open ? 1 : undefined`. */
  choice(tree: StyleTree, name: string, site: Site): t.Expression {
    if ('value' in tree) return tree.value === undefined ? t.identifier('undefined') : this.value(tree.value, site);
    const picked = pickedFrom(tree);
    if (picked) {
      const { subject, rows, rest } = picked;
      const yes = [...rows].flatMap(([value, is]) => (is === true ? [value] : []));
      // a yes or no for one value or two is asked, and needs no table
      if (yes.length && yes.length < 3 && [rest ?? false, ...rows.values()].every((is) => typeof is === 'boolean') && rest !== true) {
        const tests = yes.map((value) => site.ask({ kind: 'equals', key: '', subject, value }));
        if (tests.every((one) => one !== null)) return tests.reduce((a, b) => t.logicalExpression('||', a, b));
      }
      const row = this.tableOf(picked.rows, picked.subject, name, JSON.stringify([name, ...picked.rows]));
      return picked.rest === undefined ? row : t.logicalExpression('??', row, this.value(picked.rest, site));
    }
    const test = site.ask(tree.question);
    const [on, off] = [tree.yes, tree.no].map((side) => ('value' in side ? side.value : null));
    if (test && on === true && !off && off !== null) return this.boolean(test, tree.question);
    if (test && off === true && !on && on !== null) return negated(test);
    const [yes, no] = [this.choice(tree.yes, name, site), this.choice(tree.no, name, site)];
    return test ? t.conditionalExpression(test, yes, no) : no;
  }

  value(value: NativeValue, site: Site | null): t.Expression {
    if (!isCode(value)) return literal(value);
    const code = t.cloneNode(value.code);
    const settle = (node: t.Node): t.Node => {
      if (t.isIdentifier(node) && node.name.startsWith(CSS)) return t.identifier(this.ctx.helper('look-css', node.name.slice(CSS.length)));
      if (isVars(node)) return site?.vars(placeIn(node.name)) ?? t.objectExpression([]);
      if (t.isIdentifier(node, { name: ROOM })) return t.identifier(this.ctx.helper('look-contain', 'roomIn'));
      if (t.isIdentifier(node, { name: VAR_OF })) return t.identifier(this.ctx.helper('look-contain', 'varOf'));
      if (t.isIdentifier(node, { name: SPAN_OF })) return t.identifier(this.ctx.helper('look-contain', 'spanOf'));
      if (t.isIdentifier(node, { name: PLATFORM })) return t.identifier(this.ctx.use('react-native', 'Platform'));
      if (t.isIdentifier(node, { name: AROUND })) return site?.colour() ?? t.identifier('undefined');
      if (t.isIdentifier(node, { name: AROUND_HERE })) return site?.colour(true) ?? t.identifier('undefined');
      if (site && t.isIdentifier(node, { name: WINDOW.vw })) return site.window('width');
      if (site && t.isIdentifier(node, { name: WINDOW.vh })) return site.window('height');
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const child: unknown = Reflect.get(node, key);
        // a colour of a phone may be one of its own (`PlatformColor`), which is no text until it is made one
        const isText = (c: t.Node): boolean => t.isTemplateLiteral(node) && t.isIdentifier(c) && (c.name === AROUND || c.name === AROUND_HERE);
        const settled = (c: t.Node): t.Node => (isText(c) ? t.callExpression(t.identifier('String'), [settle(c) as t.Expression]) : settle(c));
        Reflect.set(node, key, Array.isArray(child) ? child.map((c: unknown) => (t.isNode(c) ? settled(c) : c)) : t.isNode(child) ? settled(child) : child);
      }
      return node;
    };
    return settle(code) as t.Expression;
  }

  /**
   * Writes the style sheets: at the end of the file, where people put them, and a table that was made from one of the
   * source in the place of that one. Markup that is made while the file loads, as in a list of steps with their icons,
   * needs its styles before it, so there they stand in front of it.
   */
  finish(): void {
    const { program } = this.ctx.ast;
    const add = (name: string, statement: t.Statement): void => {
      const at = readWhileLoading(program, name);
      program.body.splice(at < 0 ? program.body.length : at, 0, statement);
    };
    const create = (entries: ReadonlyMap<string, Bag>): t.Expression => {
      const object = t.objectExpression([...entries].map(([key, bag]) => t.objectProperty(keyNode(key), t.objectExpression([...bag].map(([property, v]) => t.objectProperty(t.identifier(property), this.value(v, null)))))));
      return t.callExpression(t.memberExpression(t.identifier(this.ctx.use('react-native', 'StyleSheet')), t.identifier('create')), [object]);
    };
    const constant = (name: string, init: t.Expression, type: t.TSType | null = null): t.Statement => {
      const id = t.identifier(name);
      if (type) id.typeAnnotation = t.tsTypeAnnotation(type);
      return t.variableDeclaration('const', [t.variableDeclarator(id, init)]);
    };
    if (this.sheet && this.entries.size) add(this.sheet, constant(this.sheet, create(this.entries)));
    for (const [name, { rows, uses, source, asked }] of this.tables) {
      const table = isBags(rows) ? create(rows) : t.objectExpression([...rows].map(([key, v]) => t.objectProperty(keyNode(key), v === undefined ? t.identifier('undefined') : this.value(v, null))));
      // the type of a prop that takes certain words only, which a table of strings is too wide for
      const words = !isBags(rows) && isKeyword(name) ? t.tsAsExpression(table, t.tsTypeReference(t.identifier('const'))) : null;
      const made = words ?? table;
      const type = words ? null : this.tableType(rows, asked);
      const place = source && constantAt(program, source);
      if (place?.name === name) {
        if (!readElsewhere(program, name, uses)) {
          place.declarator.init = made;
          if (t.isIdentifier(place.declarator.id)) place.declarator.id.typeAnnotation = type && t.tsTypeAnnotation(type);
          continue;
        }
        const other = this.free(`${name}Styles`);
        for (const use of uses) use.name = other;
        add(other, constant(other, made, type));
      } else if (place) program.body.splice(program.body.indexOf(place.statement) + 1, 0, constant(name, made, type));
      else add(name, constant(name, made, type));
    }
  }
}

/** The marker that stands for the variables around an element, until it is written. */
export const isVars = (node: t.Node): node is t.Identifier => t.isIdentifier(node) && node.name.startsWith(VARS);

/** The type of the keys of each table of the source that has one written. */
const keyTypes = new WeakMap<t.ObjectExpression, { keys: t.TSType; ctx: NativeContext }>();

/** The keys a table of the source says it has: `string` of `Record<string, Icon>`. */
function keyTypeOf(type: t.TSType | null): t.TSType | null {
  if (t.isTSTypeReference(type) && t.isIdentifier(type.typeName, { name: 'Record' })) return type.typeParameters?.params[0] ?? null;
  if (!t.isTSTypeLiteral(type)) return null;
  const [member] = type.members;
  return t.isTSIndexSignature(member) ? (member.parameters[0]?.typeAnnotation as t.TSTypeAnnotation | null)?.typeAnnotation ?? null : null;
}

const isBags = (rows: Table['rows']): rows is Map<string, Bag> => [...rows.values()].every((row) => row instanceof Map);

/** A choice of three or more values by one expression, as the rows of a table. */
function pickedFrom(tree: StyleTree): { subject: Subject; rows: Map<string, NativeValue | undefined>; /** what holds for a string that has no row */ rest: NativeValue | undefined } | null {
  if ('value' in tree || tree.question.kind !== 'equals') return null;
  const { subject } = tree.question;
  const rows = new Map<string, NativeValue | undefined>();
  let rest: StyleTree = tree;
  while ('question' in rest) {
    const { question, yes, no } = rest as Extract<StyleTree, { question: Question }>;
    if (question.kind !== 'equals' || question.subject.key !== subject.key || !('value' in yes) || (isCode(yes.value) && !yes.value.fixed)) return null;
    rows.set(question.value, yes.value);
    rest = no;
  }
  const keys = subject.table ? keysOf(subject.table) : subject.all;
  if (!keys || keys.length < 3 || (isCode(rest.value) && !rest.value.fixed)) return null;
  const { value } = rest;
  const table = new Map([...new Set([...keys, ...rows.keys()])].map((key) => [key, rows.has(key) ? rows.get(key) : value]));
  if (!subject.all && value !== undefined && [...table.values()].includes(undefined)) return null;
  return { subject, rows: table, rest: subject.all ? undefined : value };
}

/** Whether a table holds nothing but class strings, so that one of styles can stand in its place. */
const holdsClasses = (table: t.ObjectExpression): boolean => table.properties.every((p) => t.isObjectProperty(p) && t.isExpression(p.value) && !t.isObjectExpression(bare(p.value)));

/** The constant at the top of a file that holds an object, by name. */
const constantOf = (file: t.File, object: t.ObjectExpression): string | null => constantAt(file.program, object)?.name ?? null;

interface Constant {
  name: string;
  statement: t.Statement;
  declarator: t.VariableDeclarator;
}

const constantsOf = (program: t.Program): Constant[] =>
  program.body.flatMap((statement) => {
    const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    return t.isVariableDeclaration(declaration) ? declaration.declarations.flatMap((declarator) => (t.isIdentifier(declarator.id) ? [{ name: declarator.id.name, statement, declarator }] : [])) : [];
  });

const constantAt = (program: t.Program, object: t.ObjectExpression): Constant | null => constantsOf(program).find(({ declarator }) => declarator.init && bare(declarator.init) === object) ?? null;

/** Whether a name is read as a value anywhere but in these places. A type may still ask for its keys. */
function readElsewhere(program: t.Program, name: string, but: readonly t.Identifier[]): boolean {
  let found = false;
  const visit = (node: t.Node, parent: t.Node | null, above: t.Node | null): void => {
    if (t.isTSType(node)) return;
    if (t.isIdentifier(node, { name }) && !but.includes(node) && parent && t.isReferenced(node, parent, above ?? undefined)) found = true;
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, node, parent);
    }
  };
  visit(program, null, null);
  return found;
}

/** What takes a component and keeps it for later. */
const KEEPS = /^(?:memo|forwardRef|lazy|observer)$/;

/** Whether what a function does waits: it has a name to be called by, or belongs to an element or a class. */
function isKept(parent: t.Node | null): boolean {
  if (t.isVariableDeclarator(parent) || t.isObjectProperty(parent) || t.isJSXExpressionContainer(parent) || t.isClassProperty(parent) || t.isExportDefaultDeclaration(parent)) return true;
  if (!t.isCallExpression(parent)) return false;
  const { callee } = parent;
  const name = t.isMemberExpression(callee) ? callee.property : callee;
  return t.isIdentifier(name) && KEEPS.test(name.name);
}

/**
 * The first statement of a file that reads a name while the file loads, or -1. What a function reads counts where it is
 * called at once, as by `map`, and where a function of the file that reads it is named outside of every other one.
 */
function readWhileLoading(program: t.Program, wanted: string): number {
  const names = new Set([wanted]);
  const reads = (root: t.Node, atOnce: boolean): boolean => {
    let found = false;
    const visit = (node: t.Node, parent: t.Node | null, above: t.Node | null): void => {
      if (found || t.isTSType(node)) return;
      if (atOnce && (t.isFunctionDeclaration(node) || t.isObjectMethod(node) || t.isClassMethod(node) || (t.isFunction(node) && isKept(parent)))) return;
      if (t.isIdentifier(node) && names.has(node.name) && parent && t.isReferenced(node, parent, above ?? undefined) && !(node.name !== wanted && isKept(parent))) found = true;
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const child: unknown = Reflect.get(node, key);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, node, parent);
      }
    };
    visit(root, null, null);
    return found;
  };
  // functions that read it, and those that call them
  const functions = program.body.flatMap((statement) => {
    const own = t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement) ? statement.declaration : statement;
    if (t.isFunctionDeclaration(own) && own.id) return [{ name: own.id.name, body: own.body as t.Node }];
    return t.isVariableDeclaration(own) ? own.declarations.flatMap(({ id, init }) => (t.isIdentifier(id) && t.isFunction(init) ? [{ name: id.name, body: init.body as t.Node }] : [])) : [];
  });
  for (let size = 0; size < names.size; ) {
    size = names.size;
    for (const { name, body } of functions) if (!names.has(name) && reads(body, false)) names.add(name);
  }
  return program.body.findIndex((statement) => !t.isImportDeclaration(statement) && reads(statement, true));
}

export const keyNode = (key: string): t.Identifier | t.StringLiteral => (/^[A-Za-z_$][\w$]*$/.test(key) ? t.identifier(key) : t.stringLiteral(key));

export function literal(value: Plain): t.Expression {
  if (value === null) return t.nullLiteral();
  if (typeof value === 'string') return t.stringLiteral(value);
  if (typeof value === 'boolean') return t.booleanLiteral(value);
  if (typeof value === 'number') return value < 0 ? t.unaryExpression('-', t.numericLiteral(-value)) : t.numericLiteral(value);
  if (Array.isArray(value)) return t.arrayExpression((value as readonly Plain[]).map(literal));
  return t.objectExpression(Object.entries(value).map(([k, v]) => t.objectProperty(keyNode(k), literal(v as Plain))));
}

export function negated(test: t.Expression): t.Expression {
  if (t.isUnaryExpression(test, { operator: '!' })) return test.argument;
  const turned = t.isBinaryExpression(test) ? ({ '===': '!==', '!==': '===', '<': '>=', '>=': '<', '>': '<=', '<=': '>' } as const)[test.operator as '==='] : undefined;
  if (turned && t.isBinaryExpression(test)) return t.binaryExpression(turned, test.left, test.right);
  return t.unaryExpression('!', test);
}

export const pascal = (text: string): string => text.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');

/** The last name in an expression: `size` of `props.size ?? 'md'`. */
function lastName(code: t.Expression): string {
  if (t.isIdentifier(code)) return code.name;
  if ((t.isMemberExpression(code) || t.isOptionalMemberExpression(code)) && t.isIdentifier(code.property) && !code.computed) return code.property.name;
  if (t.isLogicalExpression(code)) return lastName(code.left);
  return 'kind';
}

/** What a condition adds to the name of an entry: `cardOpen`, `titleWide`. */
function suffix(question: Question): string {
  switch (question.kind) {
    case 'dark':
      return 'Dark';
    case 'rtl':
      return 'Rtl';
    case 'still':
      return 'Still';
    case 'ios':
      return 'Ios';
    case 'portrait':
      return 'Portrait';
    case 'least':
      return question.side === 'width' ? (question.points >= 1024 ? 'Wider' : 'Wide') : 'Tall';
    case 'state':
      return pascal(question.state);
    case 'equals':
      return question.subject.number ? testName(isValue(question.subject, question.value)) : pascal(question.value);
    case 'test':
      return testName(question.code);
  }
}

const OPPOSITES: Readonly<Record<string, string>> = { dark: 'Light', portrait: 'Landscape', ios: 'Android', rtl: 'Ltr' };

function opposite(question: Question): string {
  if (question.kind === 'least') return 'Narrow';
  const known = OPPOSITES[question.kind];
  if (known) return known;
  const own = suffix(question);
  if (own === 'Even' || own === 'Odd') return own === 'Even' ? 'Odd' : 'Even';
  if (own === 'Active' || own === 'Inactive') return own === 'Active' ? 'Inactive' : 'Active';
  return own.startsWith('Not') ? own.slice(3) || 'Other' : `Not${own}`;
}

function testName(code: t.Expression): string {
  if (t.isIdentifier(code)) return pascal(code.name.replace(/^(?:is|has|show|should)(?=[A-Z])/, ''));
  if (t.isMemberExpression(code) || t.isOptionalMemberExpression(code)) return t.isIdentifier(code.property) && !code.computed ? pascal(code.property.name.replace(/^(?:is|has)(?=[A-Z])/, '')) : 'On';
  if (t.isCallExpression(code) && t.isIdentifier(code.callee)) return pascal(code.callee.name.replace(/^(?:is|has)(?=[A-Z])/, ''));
  if (t.isBinaryExpression(code)) {
    if (/^[!=]==?$/.test(code.operator)) {
      const { left, right } = code;
      const isSame = code.operator.startsWith('=');
      // every second one of a list, counted from 0
      if (t.isBinaryExpression(left, { operator: '%' })) return t.isNumericLiteral(left.right, { value: 2 }) && t.isNumericLiteral(right) ? ((right.value === 0) === isSame ? 'Even' : 'Odd') : 'Some';
      if (t.isNumericLiteral(right, { value: 0 })) return isSame ? 'First' : 'NotFirst';
      if (t.isBinaryExpression(right, { operator: '-' })) return isSame ? 'Last' : 'NotLast';
      if (t.isStringLiteral(right) && /^[A-Za-z][\w -]{0,20}$/.test(right.value)) return isSame ? pascal(right.value) : `Not${pascal(right.value)}`;
      return isSame ? 'Active' : 'Inactive';
    }
    return 'On';
  }
  return 'On';
}
