import { CssSelector, SelectorMatcher, TmplAstBoundAttribute, TmplAstContent, TmplAstElement, TmplAstTemplate } from '@angular/compiler';
import * as t from '@babel/types';
import type { Shape } from '../../form/live/shapes.js';
import { isMember, keyOf, memberKey } from '../../form/live/tree.js';
import { isElementType, isValueGetter, isVoidFunction, membersOfType, resultType, typeArgument, type Typed } from '../../form/live/types.js';
import { inScope, unwrap } from '../../form/scope.js';
import type { FormHook } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { isCalled } from './calls.js';
import { tokenOf, type Token } from './contexts.js';
import { Expressions } from './expressions.js';
import { Files } from './files.js';
import { readHook } from './hooks.js';
import { AngularNames, inputProp, outputProp } from './names.js';
import { Lines } from './nodes.js';
import { ownFile, type OwnFile } from './own-helpers.js';
import { angularClass, parseTemplateAt, textOf, visitTemplate, type AngularClass, type Template, type TemplatePlace } from './parse.js';
import { Report } from './report.js';

export interface InputFacts {
  /** the name in a template, and the name in the class */
  name: string;
  member: string;
  /** the name in the form */
  react: string;
  type: Typed | null;
  optional: boolean;
  fallback: t.Expression | null;
  /** `model()`: the class writes it, and the parent is told */
  model: boolean;
  transform: t.Expression | null;
  node: t.ClassProperty;
  call: t.CallExpression;
}

export interface OutputFacts {
  name: string;
  member: string;
  react: string;
  type: Typed | null;
  node: t.ClassProperty;
  call: t.CallExpression;
}

/** What another file has to know of a class with a decorator. */
export interface ClassFacts extends AngularClass {
  file: string;
  selector: string | null;
  inputs: readonly InputFacts[];
  outputs: readonly OutputFacts[];
  /** the member through which a parent hands over the attributes the component has no name for */
  rest: InputFacts | null;
  /**
   * `hasChildren = input(true)` beside an `<ng-content>`: whoever writes the element says whether anything stands between
   * its tags, which an Angular class cannot see. In the form it is a test of the children themselves.
   */
  given: InputFacts | null;
}

export interface ParamFacts {
  /** `getter`: a function without arguments that stands for a value read anew each time; `signal`: a signal itself */
  kind: 'getter' | 'signal' | 'value';
  /** the members of an object that are such functions */
  getters: ReadonlySet<string>;
  ignores: boolean;
  /** an effect of the function follows it, or state that starts anew with it: all of it, or these members */
  followed: ReadonlySet<string>;
}

export type Given =
  | { is: 'nothing' }
  /** `live`: read anew each time through a getter; `signal`: a signal, read by a call */
  | { is: 'members'; list: boolean; members: Map<string, { live: boolean; signal: boolean }> }
  | { is: 'signal' }
  | { is: 'value' }
  | { is: 'unknown' };

export interface HookFacts {
  name: string;
  file: string;
  fn: t.Function;
  params: ParamFacts[];
  gives: Given;
}

/** What stands on a tag besides plain attributes: a component, a directive, an icon. */
export type Match =
  | { is: 'class'; local: string; facts: ClassFacts; own: OwnFile | null }
  /** an icon of Lucide, by the name the file has for it */
  | { is: 'icon'; local: string }
  /** `[lucideIcon]="Icon"` */
  | { is: 'picked-icon' }
  /** a directive or component of a package, that nothing here knows */
  | { is: 'package'; local: string; from: string; name: string };

/** Functions of Angular that give something as long as the component lives. */
const SETS_UP = new Set(['signal', 'computed', 'linkedSignal', 'effect', 'afterRenderEffect', 'afterNextRender', 'afterEveryRender', 'inject', 'resource']);
const SIGNALS = new Set(['signal', 'computed', 'linkedSignal', 'input', 'input.required', 'model', 'model.required', 'viewChild', 'viewChild.required', 'viewChildren', 'contentChild', 'contentChildren', 'contentChild.required']);

export const isSignalCall = (api: string | null): boolean => api !== null && SIGNALS.has(api);

/** What the files of one conversion say about each other: the classes, their selectors, inputs and outputs, and the functions that set something up. */
export class Project {
  readonly files: Files;
  private readonly names = new Map<string, AngularNames>();
  private readonly classes = new Map<t.ClassDeclaration, ClassFacts>();
  private readonly own = new Map<string, OwnFile | null>();
  private readonly hooks = new Map<t.Function, HookFacts | null>();
  private readonly shapes = new Map<t.Function, Shape | null>();
  private readonly templates = new Map<t.ClassDeclaration, Template | null>();

  constructor(files: ReadonlyMap<string, string>) {
    this.files = new Files(files);
  }

  namesOf(file: string): AngularNames {
    let made = this.names.get(file);
    if (!made) this.names.set(file, (made = new AngularNames(this.files.statements(file))));
    return made;
  }

  ownFile(file: string | null): OwnFile | null {
    if (file === null) return null;
    if (!this.own.has(file)) this.own.set(file, ownFile(this.files.text(file) ?? ''));
    return this.own.get(file)!;
  }

  // Classes.

  /** The class with a decorator that a name of a file stands for. */
  classNamed(file: string, name: string): ClassFacts | null {
    const found = this.files.find(file, name);
    if (found?.in !== 'files' || !('declared' in found) || !t.isClassDeclaration(found.declared.node)) return null;
    const made = angularClass(found.declared.node, this.namesOf(found.declared.file));
    return made && this.factsOf(made, found.declared.file);
  }

  factsOf(made: AngularClass, file: string): ClassFacts {
    const known = this.classes.get(made.node);
    if (known) return known;
    const names = this.namesOf(file);
    const inputs: InputFacts[] = [];
    const outputs: OutputFacts[] = [];
    for (const m of made.node.body.body) {
      const call = t.isClassProperty(m) && m.value ? unwrap(m.value) : null;
      const member = t.isClassProperty(m) ? keyOf(m) : null;
      if (!t.isClassProperty(m) || member === null || !t.isCallExpression(call)) continue;
      const api = names.api(call.callee);
      if (api === 'output') {
        const name = optionOf(call, 'alias', 0) ?? member;
        outputs.push({ name, member, react: outputProp(name), type: typed(call, file), node: m, call });
      } else if (api === 'input' || api === 'input.required' || api === 'model' || api === 'model.required') {
        const required = api.endsWith('.required');
        const [first] = call.arguments;
        const name = optionOf(call, 'alias', required ? 0 : 1) ?? member;
        inputs.push({
          name,
          member,
          react: inputProp(name),
          type: typed(call, file) ?? (required ? null : ofLiteral(first, file)),
          optional: !required,
          fallback: required || !t.isExpression(first) ? null : first,
          model: api.startsWith('model'),
          transform: optionNode(call, 'transform', required ? 0 : 1),
          node: m,
          call,
        });
      }
    }
    const rest = inputs.find((i) => i.name === 'restProps' && isRecord(i.type?.type) && t.isObjectExpression(i.fallback) && !i.fallback.properties.length) ?? null;
    const given = inputs.find((i) => i.name === 'hasChildren' && !i.model && !i.transform && t.isBooleanLiteral(i.fallback, { value: true })) ?? null;
    const facts: ClassFacts = { ...made, file, selector: textOf(made.meta.get('selector')), inputs, outputs, rest, given };
    if (given && !this.contentPlaces(facts).length) facts.given = null;
    this.classes.set(made.node, facts);
    return facts;
  }

  /** What Angular finds for a tag among the classes the component lists in its \`imports\`. */
  matches(of: ClassFacts, node: TmplAstElement | TmplAstTemplate): Match[] {
    const tag = selectorFor(node);
    const out: Match[] = [];
    for (const local of this.imported(of)) {
      const facts = this.classNamed(of.file, local);
      if (facts) {
        if (facts.selector !== null && matchesTag(facts.selector, tag)) out.push({ is: 'class', local, facts, own: this.ownFile(facts.file) });
        continue;
      }
      const found = this.files.find(of.file, local);
      if (found?.in !== 'package') continue;
      const { from, imported } = found;
      if (from === '@lucide/angular') {
        if (imported === 'LucideDynamicIcon' ? matchesTag('svg[lucideIcon]', tag) : matchesTag(`svg[${imported.charAt(0).toLowerCase()}${imported.slice(1)}]`, tag)) out.push(imported === 'LucideDynamicIcon' ? { is: 'picked-icon' } : { is: 'icon', local });
      } else if (from !== '@angular/common' || !COMMON[imported] || matchesTag(COMMON[imported], tag)) out.push({ is: 'package', local, from, name: imported });
    }
    return out;
  }

  private imported(of: ClassFacts): string[] {
    const list = of.meta.get('imports');
    return t.isArrayExpression(list) ? list.elements.flatMap((e) => (t.isIdentifier(e) ? [e.name] : [])) : [];
  }

  /** The template of a class as its own file has it, without an account of it: for what a parent has to know. */
  templateOf(of: ClassFacts): Template | null {
    const known = this.templates.get(of.node);
    if (known !== undefined) return known;
    const code = this.files.text(of.file) ?? '';
    const literal = of.meta.get('template');
    const url = textOf(of.meta.get('templateUrl'));
    const other = url === null ? null : this.files.resolve(of.file, /^\.{0,2}\//.test(url) ? url : `./${url}`);
    let made: Template | null = null;
    if (literal && textOf(literal) !== null) made = this.parsed(new Lines(code), { start: literal.start! + 1, end: literal.end! - 1, escaped: true }, of);
    else if (other !== null) made = this.parsed(new Lines(this.files.text(other)!), { start: 0, end: this.files.text(other)!.length, escaped: false }, of);
    this.templates.set(of.node, made);
    return made;
  }

  private parsed(lines: Lines, place: TemplatePlace, of: ClassFacts): Template | null {
    const { template, errors } = parseTemplateAt(lines, place, t.isBooleanLiteral(of.meta.get('preserveWhitespaces'), { value: true }), new Expressions(lines, () => null));
    return errors.length ? null : template;
  }

  /** The one element at the top of a component on which it spreads what it has no name for, so that a listener there hears what one around it would. */
  restRoot(of: ClassFacts): TmplAstElement | null {
    if (!of.rest) return null;
    const nodes = (this.templateOf(of)?.nodes ?? []).filter((n) => !(n as { value?: unknown; name?: unknown }).constructor.name.endsWith('LetDeclaration'));
    const [root] = nodes;
    if (nodes.length !== 1 || !(root instanceof TmplAstElement)) return null;
    const spread = root.inputs.find((i) => i.name === 'spreadProps' || i.name === of.rest!.name);
    if (!(spread instanceof TmplAstBoundAttribute)) return null;
    const child = this.matches(of, root).find((m) => m.is === 'class' && m.facts.kind === 'Component');
    return child?.is === 'class' ? this.restRoot(child.facts) : root;
  }

  /** What each `<ng-content>` of a component takes: `*` for everything. */
  contentPlaces(of: ClassFacts): string[] {
    const out: string[] = [];
    visitTemplate(this.templateOf(of)?.nodes ?? [], (n) => void (n instanceof TmplAstContent && out.push(n.selector)));
    return out;
  }

  // Functions that set something up.

  /** The token behind a name, when it is one the form has a context for, and the file it is written in. */
  token(file: string, name: string): (Token & { file: string }) | null {
    const found = this.files.find(file, name);
    if (found?.in !== 'files' || !('declared' in found) || !t.isVariableDeclarator(found.declared.node)) return null;
    const token = tokenOf(found.declared.node.init, this.namesOf(found.declared.file));
    return token && { ...token, file: found.declared.file };
  }

  hook(file: string, name: string): HookFacts | null {
    const found = this.files.find(file, name);
    if (found?.in !== 'files' || !('declared' in found)) return null;
    const { node } = found.declared;
    const fn = t.isFunctionDeclaration(node) ? node : t.isVariableDeclarator(node) && node.init ? unwrap(node.init) : null;
    return t.isFunction(fn) ? this.factsOfHook(fn, name, found.declared.file) : null;
  }

  factsOfHook(fn: t.Function, name: string, file: string): HookFacts | null {
    const known = this.hooks.get(fn);
    if (known !== undefined) return known;
    this.hooks.set(fn, null);
    if (!this.setsUp(fn, file)) return null;
    const facts: HookFacts = { name, file, fn, params: fn.params.map((p) => this.param(p, fn, file)), gives: this.resultOf(fn, file) };
    this.hooks.set(fn, facts);
    return facts;
  }

  /** Whether calling this sets up something that lives as long as the component. */
  private setsUp(fn: t.Function, file: string): boolean {
    const names = this.namesOf(file);
    let found = false;
    walkCode(fn.body, {
      enter: (n, place) => {
        if (found || (t.isFunction(n) && !isCalled(n, place.parent))) return false;
        if (!t.isCallExpression(n)) return undefined;
        const api = names.api(n.callee, place.scope);
        if (api && (SETS_UP.has(api) || isSignalCall(api))) found = true;
        else if (t.isIdentifier(n.callee) && !inScope(place.scope, n.callee.name)) found = this.hook(file, n.callee.name) !== null;
        return undefined;
      },
    });
    return found;
  }

  private param(p: t.Function['params'][number], fn: t.Function, file: string): ParamFacts {
    const target = t.isAssignmentPattern(p) ? p.left : p;
    const written = 'typeAnnotation' in target && t.isTSTypeAnnotation(target.typeAnnotation) ? target.typeAnnotation.typeAnnotation : null;
    const none: ParamFacts = { kind: 'value', getters: new Set(), ignores: false, followed: t.isIdentifier(target) ? this.followed(target.name, fn, file) : new Set() };
    if (!t.isIdentifier(target)) return none;
    if (!written) return { ...none, kind: this.onlyCalled(target.name, fn) ? 'getter' : 'value' };
    if (t.isTSTypeReference(written) && t.isIdentifier(written.typeName) && /^(?:Writable|Input|Model)?Signal$/.test(this.namesOf(file).from(written.typeName.name)?.name ?? '')) return { ...none, kind: 'signal' };
    if (isValueGetter(written)) return { ...none, kind: 'getter' };
    const { members } = membersOfType({ type: written, file }, this.files);
    const getters = [...members.values()].filter((m) => m.type !== null && isValueGetter(m.type.type) && !isElementType(resultType(m.type.type)!)).map((m) => m.name);
    return { ...none, getters: new Set(getters), ignores: isVoidFunction(written) };
  }

  /** What an effect or a linkedSignal of a function follows of one of its parameters: `''` for the whole of it, the names of members else. */
  private followed(name: string, fn: t.Function, file: string): ReadonlySet<string> {
    const names = this.namesOf(file);
    const out = new Set<string>();
    const look = (root: t.Node): void => {
      walkCode(root, {
        enter(n, place) {
          if (t.isCallExpression(n) && names.api(n.callee) === 'untracked') return false;
          if (t.isIdentifier(n, { name }) && !inScope(place.scope, name)) out.add(isMember(place.parent) && place.key === 'object' ? (memberKey(place.parent) ?? '') : '');
          return undefined;
        },
      });
    };
    t.traverseFast(fn.body, (n) => {
      const api = t.isCallExpression(n) ? names.api(n.callee) : null;
      if ((api === 'effect' || api === 'afterRenderEffect' || api === 'linkedSignal') && t.isCallExpression(n)) n.arguments.forEach(look);
    });
    return out;
  }

  /** In code without types: a parameter that is only ever called with nothing, and whose result is read. */
  private onlyCalled(name: string, fn: t.Function): boolean {
    let uses = 0;
    let getter = true;
    walkCode(fn.body, {
      enter(n, place) {
        if (!t.isIdentifier(n, { name }) || inScope(place.scope, name) || place.role === 'declare') return;
        if (isMember(place.parent) && place.key === 'property' && !place.parent.computed) return;
        uses++;
        if (!t.isCallExpression(place.parent) || place.key !== 'callee' || place.parent.arguments.length) getter = false;
      },
      leave(n) {
        if (t.isExpressionStatement(n) && t.isCallExpression(n.expression) && t.isIdentifier(n.expression.callee, { name })) getter = false;
      },
    });
    return uses > 0 && getter;
  }

  private resultOf(fn: t.Function, file: string): Given {
    if (!t.isBlockStatement(fn.body)) return this.givenBy(fn.body, fn, file);
    let count = 0;
    walkCode(fn.body, {
      enter(n) {
        if (t.isFunction(n)) return false;
        if (t.isReturnStatement(n) && n.argument) count++;
        return undefined;
      },
    });
    const last = fn.body.body.at(-1);
    if (!count) return { is: 'nothing' };
    return count === 1 && t.isReturnStatement(last) ? this.givenBy(last.argument!, fn, file) : { is: 'unknown' };
  }

  /** What a function hands out, by the way each member is written. */
  private givenBy(node: t.Expression, fn: t.Function, file: string): Given {
    const n = unwrap(node);
    if (this.isSignal(n, fn, file)) return { is: 'signal' };
    if (t.isArrayExpression(n)) return { is: 'members', list: true, members: new Map(n.elements.map((e, i) => [String(i), { live: false, signal: t.isExpression(e) && this.isSignal(unwrap(e), fn, file) }])) };
    if (!t.isObjectExpression(n) || n.properties.some((p) => t.isSpreadElement(p) || keyOf(p) === null)) return { is: 'value' };
    const members = new Map<string, { live: boolean; signal: boolean }>();
    for (const p of n.properties as (t.ObjectProperty | t.ObjectMethod)[]) {
      if (t.isObjectMethod(p, { kind: 'set' })) return { is: 'unknown' };
      members.set(keyOf(p)!, { live: t.isObjectMethod(p, { kind: 'get' }), signal: t.isObjectProperty(p) && t.isExpression(p.value) && this.isSignal(unwrap(p.value), fn, file) });
    }
    return { is: 'members', list: members.size > 0 && [...members.keys()].every((key, i) => key === String(i)), members };
  }

  /** Whether a value of a function is a signal: made there by Angular, read only, asked of a provider, or what another such function gives. */
  private isSignal(node: t.Expression, fn: t.Function, file: string): boolean {
    const names = this.namesOf(file);
    if (t.isCallExpression(node)) {
      const api = names.api(node.callee);
      if (isSignalCall(api)) return true;
      const [asked] = node.arguments;
      if (api === 'inject') return t.isIdentifier(asked) && this.token(file, asked.name) !== null;
      if (t.isIdentifier(node.callee)) return this.hook(file, node.callee.name)?.gives.is === 'signal';
      return isMember(node.callee) && memberKey(node.callee) === 'asReadonly';
    }
    if (!t.isIdentifier(node) || !t.isBlockStatement(fn.body)) return false;
    return fn.body.body.some((s) => t.isVariableDeclaration(s) && s.declarations.some((d) => t.isIdentifier(d.id, { name: node.name }) && d.init !== null && d.init !== undefined && this.isSignal(unwrap(d.init), fn, file)));
  }

  shapeOfHook(file: string, name: string): Shape | null {
    const facts = this.hook(file, name);
    if (!facts) return null;
    if (!this.shapes.has(facts.fn)) {
      this.shapes.set(facts.fn, null);
      this.shapes.set(facts.fn, this.readHook(facts, new Report(facts.file, new Lines(this.files.text(facts.file) ?? ''))).shape);
    }
    return this.shapes.get(facts.fn)!;
  }

  readHook(facts: HookFacts, report: Report): { hook: FormHook; shape: Shape } {
    return readHook(facts, this, report);
  }
}

/** What TypeScript makes of `input(5)`: the type of the word, not the word itself. */
function ofLiteral(value: t.Node | undefined, file: string): Typed | null {
  if (t.isNumericLiteral(value)) return { type: t.tsNumberKeyword(), file };
  if (t.isStringLiteral(value)) return { type: t.tsStringKeyword(), file };
  return t.isBooleanLiteral(value) ? { type: t.tsBooleanKeyword(), file } : null;
}

function typed(call: t.CallExpression, file: string): Typed | null {
  const type = typeArgument(call);
  return type && { type, file };
}

function optionNode(call: t.CallExpression, name: string, at: number): t.Expression | null {
  const given = call.arguments[at];
  if (!t.isObjectExpression(given)) return null;
  const p = given.properties.find((x): x is t.ObjectProperty => t.isObjectProperty(x) && keyOf(x) === name);
  return p && t.isExpression(p.value) ? p.value : null;
}

function optionOf(call: t.CallExpression, name: string, at: number): string | null {
  return textOf(optionNode(call, name, at) ?? undefined);
}

function isRecord(type: t.TSType | undefined): boolean {
  return t.isTSTypeReference(type) && t.isIdentifier(type.typeName, { name: 'Record' });
}

/** Which tags directives of `@angular/common` stand on. One of another package could stand on any. */
const COMMON: Readonly<Record<string, string>> = { NgTemplateOutlet: '[ngTemplateOutlet]', NgClass: '[ngClass]', NgStyle: '[ngStyle]' };

/** A tag as Angular's own matcher sees it: its name, its classes, and the names of everything written on it. */
function selectorFor(node: TmplAstElement | TmplAstTemplate): CssSelector {
  const made = new CssSelector();
  if (node instanceof TmplAstElement) made.setElement(node.name.replace(/^:\w+:/, ''));
  else made.setElement('ng-template');
  for (const a of node.attributes) {
    made.addAttribute(a.name.replace(/^:\w+:/, ''), a.value);
    if (a.name === 'class') a.value.trim().split(/\s+/).filter(Boolean).forEach((c) => made.addClassName(c));
  }
  for (const i of node.inputs) if (i.type === 0 || i.type === 5) made.addAttribute(i.name, '');
  for (const o of node.outputs) made.addAttribute(o.name, '');
  if (node instanceof TmplAstTemplate) for (const a of node.templateAttrs) made.addAttribute(a.name, '');
  return made;
}

function matchesTag(selector: string, tag: CssSelector): boolean {
  const matcher = new SelectorMatcher<string>();
  matcher.addSelectables(CssSelector.parse(selector), selector);
  return matcher.match(tag, null);
}
