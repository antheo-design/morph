import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { parseSource } from '../../../../analyzer/parse.js';
import { attributeName, bare, type FileView } from '../../elements/file.js';
import type { NativeContext } from '../../plan.js';
import type { Look, Styles } from '../engine.js';
import type { Loss } from '../native/reading.js';
import { readStyle, type InlineItem } from '../read/inline.js';
import { leavesOf } from '../read/leaves.js';
import { keyOf, placeOf, type Place } from '../read/place.js';
import { bodyOf, type LookElement } from '../read/tree.js';
import { messageOf, together } from '../report.js';
import { leavesOf as leavesOfTree, vary, World, type Settle } from '../world.js';
import { onlyWord } from '../css/value.js';
import { SOURCES } from '../native/text.js';
import { same } from '../native/values.js';
import { isTaken } from '../read/styles.js';
import type { Asking } from './asking.js';
import { togetherBy, type Depths } from './compose.js';
import type { Decision } from './decide.js';
import { HANDED, handedOn, notHandedOn } from './handed.js';
import { Later, type Change, type Run, type Write } from './later.js';
import { keyNode, type Site, type StyleBook } from './sheet.js';
import { handedVars } from './vars.js';

/** Some entries of a style in native terms, or an entry that stays as it is: a spread, a key only known at run time. */
type Piece = Styles | t.ObjectExpression['properties'][number];

type Where = ReturnType<Asking['siteAt']>;

interface Free {
  site: Where;
  pieces: Piece[];
  /** its type is written beside it, or what takes it says it */
  isTyped: boolean;
}

/**
 * Styles that are written where no element is: what a function that is typed `CSSProperties` returns, a row of a table
 * of them, `bodyStyle={{ padding: '4px 8px' }}`. The checker says which objects they are, from the type of the place they
 * stand in. An object without a type is one when the `style` of an element reads it as the app runs.
 */
export class FreeStyles {
  private readonly found = new Map<t.ObjectExpression, Free>();
  /** `style.boxShadow = …`: entries that are put into a style later */
  private readonly writes: Write[] = [];
  private readonly sites = new Map<Write, Where>();
  /** the types beside names whose styles are written to later */
  private readonly writable = new Set<t.TSTypeAnnotation>();
  /** where an entry of a style is read that others give, which may be a list: `props.style?.color` */
  private readonly asked = new Set<string>();

  constructor(
    private readonly ctx: NativeContext,
    private readonly view: FileView,
    private readonly look: Look,
    private readonly asking: Asking,
    private readonly book: StyleBook,
  ) {}

  /** Finds them and works them out, while the tree is still the source. */
  analyse(decisions: readonly Decision[]): void {
    this.find(decisions);
    this.analyseWrites();
  }

  private find(decisions: readonly Decision[]): void {
    for (const { element } of decisions) for (const item of element.inline) if (item.kind === 'set') readIn(this.look).add(item.node);
    this.view.program.traverse({
      // the style of an element was read with the element
      JSXAttribute: (path) => void (attributeName(path.node) === 'style' && path.skip()),
      AssignmentExpression: (path) => this.write(path),
      ObjectExpression: (path) => void (this.isStyle(path.node) && this.add(path.node, placeOf(this.view, path.scope), path, true)),
    });
    this.view.program.traverse({
      'MemberExpression|OptionalMemberExpression': (path) => this.ask(path as NodePath<Member>),
      // `{ ...style, width }`: spread out as it is, a list would give an object of the numbers 0, 1, 2
      SpreadElement: ({ node: { argument }, scope, parentPath }) => void (parentPath.isObjectExpression() && this.isGiven(argument, scope) && this.asked.add(spreadIn(argument))),
    });
    for (const { element } of decisions) {
      const { source, place } = element;
      if (!source || !place) continue;
      for (const item of element.inline) if (item.kind === 'open') this.readBy(item.code, place, source.path);
    }
  }

  /** Writes them, before their code is copied to where an element reads it. */
  apply(depths: Depths): void {
    this.report();
    for (const [object, { site, pieces, isTyped }] of this.found) {
      const next = pieces.flatMap((piece) => (piece instanceof Map ? this.entries(piece, site, depths) : [piece]));
      if (next.some((p) => t.isObjectProperty(p) && keyOf(p)?.startsWith('--'))) this.withVars.add(object);
      if (sameEntries(object.properties, next)) continue;
      object.properties = next;
      if (!isTyped) this.untyped.add(object);
    }
    this.later?.nameBy(depths);
    // all of them are worked out before the first is written
    for (const { write, change } of this.runs.flatMap((run) => this.later?.written(run) ?? [])) this.put(write, change);
    for (const annotation of this.writable) this.free(annotation);
    if (this.untyped.size + this.withVars.size) this.addTypes();
  }

  /** Lays a list of styles together wherever one entry of it is read or all of them are spread, once everything stands in its place. */
  finish(): void {
    if (!this.asked.size) return;
    const flat = (style: t.Expression): t.Expression => t.callExpression(t.memberExpression(t.identifier(this.ctx.use('react-native', 'StyleSheet')), t.identifier('flatten')), [style]);
    t.traverseFast(this.ctx.ast.program, (node) => {
      if (t.isSpreadElement(node) && !t.isCallExpression(node.argument) && this.asked.has(spreadIn(node.argument))) node.argument = flat(node.argument);
      if (isMember(node) && this.asked.has(placeIn(node)) && t.isExpression(node.object) && !t.isCallExpression(node.object)) node.object = flat(node.object);
    });
  }

  /** Whether the type of an expression is a style of CSS. */
  private holdsStyle(node: t.Expression): boolean {
    const type = this.ctx.oracle.typeOfExpression(this.ctx.file, node.loc);
    return !!type && namesStyle(type);
  }

  private write(path: NodePath<t.AssignmentExpression>): void {
    const { left, operator } = path.node;
    if (!t.isMemberExpression(left) || !t.isIdentifier(left.object) || operator !== '=') return;
    const { property } = left;
    const key = t.isStringLiteral(property) ? property.value : !left.computed && t.isIdentifier(property) ? property.name : null;
    const binding = path.scope.getBinding(left.object.name)?.path.node;
    const annotation = t.isVariableDeclarator(binding) && t.isIdentifier(binding.id) && t.isTSTypeAnnotation(binding.id.typeAnnotation) ? binding.id.typeAnnotation : null;
    if (!annotation || !namesStyle(annotation.typeAnnotation)) return;
    this.writable.add(annotation);
    const { parentPath } = path;
    const held = path.scope.getBinding(left.object.name);
    if (key === null || !held || !parentPath?.isExpressionStatement()) {
      this.ctx.report('native-style', 'warning', `${left.object.name}: an entry is put into this style in a way that cannot be read, so it is not turned into one of a phone: write the name of the property, in a statement of its own.`, path.node);
      return;
    }
    const write: Write = { assignment: path.node, path: parentPath, key, binding: held, place: placeOf(this.view, path.scope) };
    this.writes.push(write);
    this.sites.set(write, this.asking.siteAt(path));
  }

  private later: Later | null = null;
  private runs: readonly Run[] = [];

  /** Works out what each line that writes to a style comes to, with all that is in the style by then. */
  private analyseWrites(): void {
    if (!this.writes.length) return;
    const later = (this.later = new Later((items, at) => {
      const { styles, losses } = this.work(items, at.place, this.siteOf(at));
      return { styles, messages: messagesOf(losses) };
    }));
    this.runs = later.read(this.writes);
    for (const run of this.runs) {
      const lost = later.lost(run);
      for (const { write, message } of lost) this.tell(message, write.assignment);
      later.written(run);
      const [write] = run.writes;
      if (write && !lost.length && !later.holds(run)) this.ctx.report('native-style', 'warning', `${write.binding.identifier.name}.${write.key}: what it comes to on a phone depends on entries that are put into this style only at times, or on a value that may have changed since: put the entries that belong together into the style in one place.`, write.assignment);
    }
  }

  private siteOf(write: Write): Where {
    return this.sites.get(write) ?? this.asking.siteAt(write.path);
  }

  private put(write: Write, change: Change): void {
    const { assignment, path, key } = write;
    const { left } = assignment;
    if (!t.isMemberExpression(left)) return;
    const site = this.siteOf(write);
    const entries = [...change].map(([name, tree]) => this.entry(name, tree ? this.book.choice(tree, name, site) : t.identifier('undefined')));
    const [only] = entries;
    if (!only) {
      // it was said to be lost; a variable of CSS is in nobody's way
      if (!key.startsWith('--')) path.remove();
      return;
    }
    if (entries.length > 1 || key.startsWith('--')) path.node.expression = t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('assign')), [left.object, t.objectExpression(entries)]);
    else {
      left.property = only.key as t.Identifier;
      left.computed = false;
      assignment.right = only.value as t.Expression;
    }
  }

  /** The entries of a style of React Native are there to be read only: one that is written to says that it is not. */
  private free(annotation: t.TSTypeAnnotation): void {
    const name = this.ctx.use('react-native', 'TextStyle', { type: true });
    const visit = (type: t.TSType): t.TSType => {
      if (t.isTSTypeReference(type) && t.isIdentifier(type.typeName, { name })) return writableOf(name);
      if (t.isTSIntersectionType(type) || t.isTSUnionType(type)) type.types = type.types.map(visit);
      return type;
    };
    annotation.typeAnnotation = visit(annotation.typeAnnotation);
  }

  private ask(path: NodePath<Member>): void {
    const { object, property, computed } = path.node;
    if (computed || !t.isIdentifier(property) || !t.isExpression(object) || (path.parentPath.isAssignmentExpression() && path.key === 'left')) return;
    if (this.isGiven(object, path.scope)) this.asked.add(placeIn(path.node));
  }

  /** Whether a style is one that others give: only that is typed as a list in the output, a style of the file is an object. */
  private isGiven(style: t.Expression, scope: Scope): boolean {
    const root = bare(style);
    const binding = t.isIdentifier(root) ? scope.getBinding(root.name) : null;
    const isGiven = binding ? binding.kind === 'param' || (t.isVariableDeclarator(binding.path.node) && t.isObjectPattern(binding.path.node.id)) : t.isMemberExpression(root) && t.isIdentifier(root.object, { name: 'props' });
    return isGiven && this.holdsStyle(style);
  }

  private readonly untyped = new Set<t.Node>();
  /** styles with variables of CSS in them, which a type of React Native has no word for */
  private readonly withVars = new Set<t.Node>();

  private isStyle(object: t.ObjectExpression): boolean {
    return object.properties.length > 0 && this.ctx.oracle.askedTypes(this.ctx.file, object.loc).has('CSSProperties');
  }

  /** What an element's `style` reads when the app runs: objects in the code itself, and those the names in it stand for. */
  private readBy(code: t.Expression, place: Place, path: NodePath): void {
    // entries that belong to another pass, such as `x` of a motion element
    if (t.isObjectExpression(code) && code.properties.every((p) => t.isObjectProperty(p) && keyOf(p) !== null)) return;
    t.traverseFast(code, (node) => {
      if (t.isObjectExpression(node) && this.isStyle(node)) this.add(node, place, path, true);
    });
    for (const { node, place: at } of leavesOf(code, place)) {
      if (t.isObjectExpression(node)) leftIn(this.look).add(node);
      const own = t.isObjectExpression(node) ? this.pathOf(node) : null;
      if (own && t.isObjectExpression(node)) this.add(node, at, own, false);
    }
  }

  private paths: Map<t.Node, NodePath> | null = null;

  /** Where an object is written, when that is in this file. */
  private pathOf(object: t.ObjectExpression): NodePath | null {
    if (!this.paths) {
      const all = (this.paths = new Map<t.Node, NodePath>());
      this.view.program.traverse({ ObjectExpression: (path) => void all.set(path.node, path) });
    }
    return this.paths.get(object) ?? null;
  }

  private add(object: t.ObjectExpression, place: Place, path: NodePath, isTyped: boolean): void {
    if (this.found.has(object)) return;
    const site = this.asking.siteAt(path);
    const free: Free = { site, pieces: [], isTyped };
    this.found.set(object, free);
    let known: t.ObjectProperty[] = [];
    const flush = (): void => {
      if (known.length) free.pieces.push(this.styles(t.objectExpression(known), object, place, site));
      known = [];
    };
    for (const p of object.properties) {
      if (t.isObjectProperty(p) && keyOf(p) !== null && t.isExpression(p.value)) known.push(p);
      else {
        flush();
        free.pieces.push(p);
      }
    }
    flush();
  }

  private styles(entries: t.ObjectExpression, node: t.Node, place: Place, site: Where): Styles {
    const all = readStyle(entries, place);
    const { styles, losses } = this.work(all, place, site);
    // what an element reads of it while converting was said there
    this.lost.push({ all, messages: messagesOf(losses), node });
    return styles;
  }

  private readonly lost: { all: readonly InlineItem[]; messages: ReadonlySet<string>; node: t.Node }[] = [];

  /**
   * Says what is lost. An element of any file may read one of these styles while converting, and then it was said there:
   * unless another element takes the same one as the app runs, with all that is lost of it.
   */
  private report(): void {
    const [read, left] = [readIn(this.look), leftIn(this.look)];
    for (const { all, messages, node } of this.lost) if (left.has(node) || !all.some((item) => item.kind === 'set' && read.has(item.node))) for (const message of messages) this.tell(message, node);
  }

  private tell(message: string, node: t.Node): void {
    const [severity = '', ...words] = message.split(' ');
    this.ctx.report('native-style', severity === 'info' ? 'info' : 'warning', words.join(' '), node);
  }

  /** What the entries of a style come to on a phone, and what of them is lost. */
  private work(all: readonly InlineItem[], place: Place, site: Where): { styles: Styles; losses: Loss[] } {
    const { inline, losses, assumed } = handedOn(all);
    const element: LookElement = { start: -3, source: null, tag: null, drawn: null, parent: bodyOf(this.ctx.conversion), place, classes: new Map(), items: [], open: [], unknown: [], inline, spreads: [], file: null };
    const before = this.look.looseLosses.length;
    const settle: Settle = (question) => {
      if (site.can(question)) return undefined;
      losses.push({ property: 'style', written: 'style', why: 'it is not the same at all times, and a style outside of a component does not change: put it into the component', severity: 'warning', line: 0 });
      return false;
    };
    const said = this.look.styles(element, HANDED, { settle, defaults: {} });
    losses.push(...this.look.looseLosses.splice(before), ...notHandedOn(this.look, element));
    for (const name of assumed) said.delete(name);
    // `color: 'inherit'` is an entry without a value: what lays it over the text around it then leaves that as it is
    for (const [name, css] of Object.entries(SOURCES)) {
      const property = HANDED.get(name);
      const takes = (world: World): boolean => css.some((one) => isTaken(onlyWord(this.look.cascade.winner(element, one, world)?.value ?? []) ?? ''));
      const start = World.open.settledBy(settle);
      if (property && all.some((item) => item.kind === 'set' && isTaken(onlyWord(item.value) ?? '')) && leavesOfTree(vary(takes, (a, b) => a === b, start)).some(Boolean)) said.set(name, vary((world) => (takes(world) ? undefined : property(this.look.read(element, world))), same, start));
    }
    for (const [name, tree] of handedVars(this.look, element, all)) said.set(name, tree);
    return { styles: said, losses };
  }

  private entries(styles: Styles, site: Site, depths: Depths): t.ObjectProperty[] {
    return [...togetherBy(styles, depths)].map(([name, tree]) => this.entry(name, this.book.choice(tree, name, site)));
  }

  private entry(name: string, value: t.Expression): t.ObjectProperty {
    return t.objectProperty(keyNode(name), value, false, t.isIdentifier(value, { name }));
  }

  /** `{ … } satisfies TextStyle`: without a type `flexDirection: 'row'` would be any string. And `cssVars({ '--tone': tone })`. */
  private addTypes(): void {
    const { ctx, untyped, withVars } = this;
    if (!/\.tsx?$/.test(ctx.file)) return;
    const visit = (node: t.Node): void => {
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const child: unknown = Reflect.get(node, key);
        const typed = (c: unknown): unknown => {
          if (!t.isNode(c)) return c;
          visit(c);
          if (withVars.has(c) && t.isExpression(c)) return t.callExpression(t.identifier(ctx.helper('look-vars', 'cssVars')), [c]);
          return untyped.has(c) && t.isExpression(c) && !t.isTSSatisfiesExpression(node) ? t.tsSatisfiesExpression(c, t.tsTypeReference(t.identifier(ctx.use('react-native', 'TextStyle', { type: true })))) : c;
        };
        Reflect.set(node, key, Array.isArray(child) ? child.map(typed) : typed(child));
      }
    };
    visit(this.view.program.node);
  }
}

const reads = new WeakMap<Look, Set<t.Node>>();
/** The values of entries that the style of an element is worked out from, in any file. */
function readIn(look: Look): Set<t.Node> {
  let read = reads.get(look);
  if (!read) reads.set(look, (read = new Set()));
  return read;
}

const lefts = new WeakMap<Look, Set<t.Node>>();
/** The objects that the style of an element is when the app runs, in any file. */
function leftIn(look: Look): Set<t.Node> {
  let left = lefts.get(look);
  if (!left) lefts.set(look, (left = new Set()));
  return left;
}

/** What is lost, each thing once: how much it matters, and the words for it. */
const messagesOf = (losses: Loss[]): Set<string> => new Set(together(losses).map((loss) => `${loss.severity} ${messageOf(loss)}`));

type Member = t.MemberExpression | t.OptionalMemberExpression;
const isMember = (node: t.Node): node is Member => t.isMemberExpression(node) || t.isOptionalMemberExpression(node);

/** Where a member is read in the source, which a copy of it keeps. */
const spreadIn = ({ loc }: t.Expression): string => (loc ? `${loc.start.line}:${loc.start.column} ...` : '');
const placeIn = ({ loc, property }: Member): string => (loc && t.isIdentifier(property) ? `${loc.start.line}:${loc.start.column} ${property.name}` : '');

/** Whether a type is `CSSProperties`, or that and more. */
function namesStyle(type: t.TSType): boolean {
  if (t.isTSUnionType(type) || t.isTSIntersectionType(type)) return type.types.some(namesStyle);
  if (t.isTSParenthesizedType(type)) return namesStyle(type.typeAnnotation);
  if (!t.isTSTypeReference(type)) return false;
  const { typeName } = type;
  return (t.isTSQualifiedName(typeName) ? typeName.right.name : t.isIdentifier(typeName) ? typeName.name : '') === 'CSSProperties';
}

/** `{ -readonly [Name in keyof TextStyle]: TextStyle[Name] }` */
function writableOf(style: string): t.TSType {
  const [statement] = parseSource(`type Style = { -readonly [Name in keyof ${style}]: ${style}[Name] };`, 'style.ts').program.body;
  if (!t.isTSTypeAliasDeclaration(statement)) throw new Error('the type of a style that is written to could not be made');
  return statement.typeAnnotation;
}

/** Whether nothing changes, whatever the order: then the entries stay as their author wrote them. */
function sameEntries(before: t.ObjectExpression['properties'], after: t.ObjectExpression['properties']): boolean {
  if (before.length !== after.length) return false;
  const key = (p: t.ObjectExpression['properties'][number]): string | null => (t.isObjectProperty(p) ? keyOf(p) : null);
  return before.every((p) => after.some((q) => p === q || (key(p) !== null && key(p) === key(q) && t.isObjectProperty(p) && t.isObjectProperty(q) && t.isNodesEquivalent(p.value, q.value))));
}
