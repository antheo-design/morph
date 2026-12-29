import type { AST } from 'svelte/compiler';
import * as t from '@babel/types';
import { componentName } from '../../form/live/attributes.js';
import type { Shape } from '../../form/live/shapes.js';
import { isMember, keyOf } from '../../form/live/tree.js';
import { isElementType, isValueGetter, isVoidFunction, membersOfType, resultType, typeNamed, type Typed } from '../../form/live/types.js';
import { inScope, unwrap } from '../../form/scope.js';
import type { FormHook } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { contextCall, isContextMaker, madeContext, madeWithFallback, type ContextCall, type ContextKey } from './context-keys.js';
import { Files } from './files.js';
import { readHook } from './hooks.js';
import { outsider } from './libraries.js';
import { bindProp, publicName, SvelteNames, usesRunes } from './names.js';
import { isTag, type Fragment } from './nodes.js';
import { ownFile, type OwnFile } from './own-helpers.js';
import type { Asked } from './own-motion.js';
import { holdsOwn } from './own-uses.js';
import { Report } from './report.js';
import { textOf } from './scan.js';
import { runsAtOnce } from './uses.js';

/** What a function with runes, or a context, hands out. */
export type Gives =
  | { is: 'nothing' }
  /** `{ get open() { … }, set open(v) { … }, close }`: `live` for a member that is read anew each time */
  | { is: 'members'; list: boolean; members: Map<string, { live: boolean; setter: boolean }> }
  | { is: 'value' }
  /** several results, or none that is written out */
  | { is: 'unknown' };

export interface ParamFacts {
  /** `getter`: a function without arguments that stands for a value read anew each time */
  kind: 'getter' | 'value';
  /** the members of an object that are such functions */
  getters: ReadonlySet<string>;
  /** taken apart by a pattern, so its values are those of the first moment */
  once: boolean;
  /** a function whose result nobody looks at */
  ignores: boolean;
}

export interface HookFacts {
  name: string;
  file: string;
  fn: t.Function;
  params: ParamFacts[];
  gives: Gives;
}

export interface PropFacts {
  /** the name in the form */
  react: string;
  markup: boolean;
  /** a bare one is `true` and not an empty text */
  boolean: boolean;
  /** `bind:` on it reaches an element: the component's own ref */
  element: boolean;
  /** the prop that is told of a new value */
  tells: string;
  ignores: boolean;
}

export interface ChildFacts {
  props: ReadonlyMap<string, PropFacts>;
  /** what the elements that are there as long as the component ask of the list or condition around it */
  asks: Asked;
}

const LIFE = new Set(['onMount', 'onDestroy', 'beforeUpdate', 'afterUpdate', 'getContext', 'setContext', 'createEventDispatcher']);

/** What the files of one conversion say about each other: the functions with runes, the contexts, and what each component takes. */
export class Project {
  readonly files: Files;
  private readonly names = new Map<string, SvelteNames>();
  private readonly hooks = new Map<t.Function, HookFacts | null>();
  private readonly makers = new Map<t.ClassDeclaration, boolean>();
  private readonly shapes = new Map<t.Function, Shape | null>();
  private readonly children = new Map<string, ChildFacts | null>();
  private readonly own = new Map<string, OwnFile | null>();
  private readonly given = new Map<string, Gives | null>();

  constructor(files: ReadonlyMap<string, string>) {
    this.files = new Files(files);
  }

  /** The names a file has from Svelte. */
  namesOf(file: string): SvelteNames {
    const known = this.names.get(file);
    if (known) return known;
    const statements = this.files.statements(file);
    const made = new SvelteNames(statements);
    this.names.set(file, made);
    return made;
  }

  /** Which of the files Morph writes beside a component this is. */
  ownFile(file: string | null): OwnFile | null {
    if (file === null) return null;
    if (!this.own.has(file)) this.own.set(file, ownFile(this.files.text(file) ?? ''));
    return this.own.get(file)!;
  }

  /** What a name of a file imports from one of Morph's own files: `motionAction`. */
  ownName(file: string, name: string): { file: OwnFile; name: string } | null {
    for (const s of this.files.statements(file)) {
      if (!t.isImportDeclaration(s)) continue;
      for (const x of s.specifiers) {
        if (x.local.name !== name || !t.isImportSpecifier(x)) continue;
        const own = this.ownFile(this.files.resolve(file, s.source.value));
        return own ? { file: own, name: t.isIdentifier(x.imported) ? x.imported.name : x.imported.value } : null;
      }
    }
    return null;
  }

  // Functions with runes.

  /** What a function by this name does, when calling it sets up state, effects or a context. */
  hook(file: string, name: string): HookFacts | null {
    const found = this.files.find(file, name);
    if (found?.in !== 'files' || !('declared' in found)) return null;
    const { node } = found.declared;
    const fn = t.isFunctionDeclaration(node) ? node : t.isVariableDeclarator(node) && node.init ? unwrap(node.init) : null;
    return t.isFunction(fn) ? this.factsOf(fn, nameOfNode(node) ?? name, found.declared.file) : null;
  }

  factsOf(fn: t.Function, name: string, file: string): HookFacts | null {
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
        if (found || (t.isFunction(n) && !runsAtOnce(n, place.parent))) return false;
        if (t.isNewExpression(n) && t.isIdentifier(n.callee) && !inScope(place.scope, n.callee.name)) {
          const { name } = n.callee;
          found = names.api(n.callee) !== null || this.isStateful(file, name) || this.hook(file, name) !== null || outsider(name, file, this.files)?.sets === true;
          return undefined;
        }
        if (!t.isCallExpression(n)) return undefined;
        const head = isMember(n.callee) && t.isIdentifier(n.callee.object) ? n.callee.object : n.callee;
        if (t.isIdentifier(head) && !inScope(place.scope, head.name) && (this.isStateful(file, head.name) || outsider(head.name, file, this.files)?.sets)) {
          found = true;
          return false;
        }
        const rune = names.rune(n.callee);
        const api = names.api(n.callee);
        if (rune && !/^\$(?:state\.snapshot|effect\.tracking|inspect)/.test(rune)) found = true;
        else if ((api && LIFE.has(api)) || this.contextCall(n, file)) found = true;
        else if (t.isIdentifier(n.callee) && !inScope(place.scope, n.callee.name)) found = this.hook(file, n.callee.name) !== null;
        return undefined;
      },
    });
    return found;
  }

  private param(p: t.Function['params'][number], fn: t.Function, file: string): ParamFacts {
    const target = t.isAssignmentPattern(p) ? p.left : p;
    const written = 'typeAnnotation' in target && t.isTSTypeAnnotation(target.typeAnnotation) ? target.typeAnnotation.typeAnnotation : null;
    const none: ParamFacts = { kind: 'value', getters: new Set(), once: false, ignores: false };
    if (t.isObjectPattern(target) || t.isArrayPattern(target)) return { ...none, once: true };
    if (!t.isIdentifier(target)) return none;
    if (!written) return { ...none, kind: this.onlyCalled(target.name, fn) ? 'getter' : 'value' };
    if (isValueGetter(written)) return { ...none, kind: 'getter' };
    const { members } = membersOfType({ type: written, file }, this.files);
    const getters = [...members.values()].filter((m) => m.type !== null && isGetter(m.type, this.files)).map((m) => m.name);
    return { ...none, getters: new Set(getters), ignores: isVoidFunction(written) };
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
        // `callback();` alone is no value
        if (t.isExpressionStatement(n) && t.isCallExpression(n.expression) && t.isIdentifier(n.expression.callee, { name })) getter = false;
      },
    });
    return uses > 0 && getter;
  }

  private resultOf(fn: t.Function, file: string): Gives {
    if (!t.isBlockStatement(fn.body)) return this.givesOf(fn.body, file);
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
    return count === 1 && t.isReturnStatement(last) ? this.givesOf(last.argument!, file) : { is: 'unknown' };
  }

  /** What an object handed out has in it, by the way each member is written. */
  givesOf(node: t.Expression, file: string): Gives {
    const n = unwrap(node);
    if (t.isArrayExpression(n)) return { is: 'members', list: true, members: new Map(n.elements.map((_, i) => [String(i), { live: false, setter: false }])) };
    const asked = t.isCallExpression(n) ? this.contextCall(n, file) : null;
    if (asked?.does === 'ask') return (asked.key && this.contextGives(asked.key)) ?? { is: 'value' };
    if (!t.isObjectExpression(n) || n.properties.some((p) => t.isSpreadElement(p) || keyOf(p) === null)) return { is: 'value' };
    const members = new Map<string, { live: boolean; setter: boolean }>();
    for (const p of n.properties as (t.ObjectProperty | t.ObjectMethod)[]) {
      const key = keyOf(p)!;
      const known = members.get(key) ?? { live: false, setter: false };
      members.set(key, { live: known.live || (t.isObjectMethod(p) && p.kind === 'get'), setter: known.setter || (t.isObjectMethod(p) && p.kind === 'set') });
    }
    const list = members.size > 0 && [...members.keys()].every((key, i) => key === String(i));
    return { is: 'members', list, members };
  }

  /** What the providers of a context hand out, when they all say the same. */
  contextGives(key: ContextKey): Gives | null {
    const known = this.given.get(key.name);
    if (known !== undefined) return known;
    this.given.set(key.name, null);
    // a value that is followed is read whole each time, so none of its members has to be
    if (this.contextCalls().some(({ call }) => call.live && call.key?.name === key.name)) {
      const whole: Gives = { is: 'value' };
      this.given.set(key.name, whole);
      return whole;
    }
    const found = this.contextCalls().flatMap(({ file, call }) => (call.does === 'provide' && call.key?.name === key.name && t.isExpression(call.value) ? [this.givesOf(call.value, file)] : []));
    const [first] = found;
    const same = first !== undefined && found.every((g) => describe(g) === describe(first));
    const gives: Gives | null = first && same ? first : null;
    this.given.set(key.name, gives);
    return gives;
  }

  private contextCall(call: t.CallExpression, file: string): ContextCall | null {
    return contextCall(call, file, this.files, this.namesOf(file).api(call.callee));
  }

  private calls: { file: string; call: ContextCall }[] | null = null;

  /** Every place in the files that hands something to the components inside it, or asks for it. */
  private contextCalls(): { file: string; call: ContextCall }[] {
    if (this.calls) return this.calls;
    const out: { file: string; call: ContextCall }[] = [];
    for (const file of this.files.paths) {
      for (const s of this.files.statements(file)) {
        t.traverseFast(s, (n) => {
          const call = t.isCallExpression(n) ? this.contextCall(n, file) : null;
          if (call) out.push({ file, call });
        });
      }
    }
    return (this.calls = out);
  }

  /** The file the form declares a context in: that of its key, else the first that provides it, else the first that asks. */
  homeOfContext(name: string): { file: string; is: 'key' | 'text' } | null {
    const all = this.contextCalls().filter((x) => x.call.key?.name === name);
    const key = all.find((x) => x.call.key!.file !== null)?.call.key;
    if (key?.file) return { file: key.file, is: 'key' };
    const first = all.find((x) => x.call.does === 'provide') ?? all[0];
    return first ? { file: first.file, is: 'text' } : null;
  }

  /** Whether a name of a file is only a word for a context: its key, or one of the two functions `createContext()` gives. */
  isContextWord(file: string, name: string): boolean {
    const found = this.files.find(file, name);
    if (found?.in !== 'files') return false;
    if ('part' in found) return madeContext(found.part.node.id) !== null;
    if (!('declared' in found)) return false;
    const { node, file: home } = found.declared;
    if (t.isVariableDeclarator(node) ? node.init && madeWithFallback(node.init, home, this.files) : isContextMaker(node, home, this.files)) return true;
    return this.contextCalls().some((x) => {
      const written = x.call.written;
      const key = written && t.isIdentifier(written) ? this.files.find(x.file, written.name) : null;
      return key?.in === 'files' && 'declared' in key && key.declared.node === node;
    });
  }

  /** The kind of value a function with runes gives, told from its code. */
  shapeOfHook(file: string, name: string): Shape | null {
    const facts = this.hook(file, name);
    if (!facts) return null;
    if (!this.shapes.has(facts.fn)) {
      this.shapes.set(facts.fn, null);
      this.shapes.set(facts.fn, this.readHook(facts, new Report(facts.file, this.files.text(facts.file) ?? '')).shape);
    }
    return this.shapes.get(facts.fn)!;
  }

  readHook(facts: HookFacts, report: Report): { hook: FormHook; shape: Shape } {
    return readHook(facts, this, report);
  }

  /** Why a class that keeps state is not read as a function with runes, in a sentence; null for one that is, and for any other name. */
  whyStateful(file: string, name: string): string | null {
    const found = this.classOf(file, name);
    if (!found || !this.isStateful(file, name)) return null;
    if (!usesRunes(found.cls)) return `${name} sets something up in the component that makes one, through functions its own code calls; the form has no place for that in a class.`;
    return `${name} keeps state in its fields, and it cannot be read as a function with runes: ${this.files.whyClass(found.cls)}.`;
  }

  /** Whether making one of a class sets up state or effects, and it is still a class (classes.ts). */
  isStateful(file: string, name: string): boolean {
    const found = this.classOf(file, name);
    return found !== null && (usesRunes(found.cls) || this.setsUpWhenMade(found.cls, found.file));
  }

  private classOf(file: string, name: string): { cls: t.ClassDeclaration; file: string } | null {
    const found = name ? this.files.find(file, name) : null;
    return found?.in === 'files' && 'declared' in found && t.isClassDeclaration(found.declared.node) ? { cls: found.declared.node, file: found.declared.file } : null;
  }

  /** The same through its constructor and the first values of its fields: `constructor() { onMount(…) }`. */
  private setsUpWhenMade(cls: t.ClassDeclaration, file: string): boolean {
    const known = this.makers.get(cls);
    if (known !== undefined) return known;
    this.makers.set(cls, false);
    const runs = cls.body.body.flatMap((m): t.Statement[] => {
      if (t.isClassMethod(m) && m.kind === 'constructor') return m.body.body;
      return (t.isClassProperty(m) || t.isClassPrivateProperty(m)) && m.value && !m.static ? [t.expressionStatement(m.value)] : [];
    });
    const does = this.setsUp(t.functionExpression(null, [], t.blockStatement(runs)), file);
    this.makers.set(cls, does);
    return does;
  }

  // Components.

  /** The component a tag stands for, when its file is there. */
  component(file: string, tag: string): string | null {
    const found = this.files.find(file, tag);
    return found?.in === 'files' && 'component' in found ? found.component : null;
  }

  ignoresResult(file: string, tag: string, prop: string): boolean {
    const component = this.component(file, tag);
    return component !== null && this.child(component)?.props.get(prop)?.ignores === true;
  }

  /**
   * Whether a component takes a style the way React writes one. A style that is only spread onto its element is; one the
   * component has a name for is the text its code expects, unless Morph wrote that code out of React's.
   */
  takesStyleObject(file: string | null): boolean {
    const child = file === null ? null : this.child(file);
    return !child || !child.props.has('style') || holdsOwn(this.files.text(file!) ?? '', this.files.setup(file!), 'toStyle');
  }

  child(file: string): ChildFacts | null {
    const known = this.children.get(file);
    if (known !== undefined) return known;
    this.children.set(file, null);
    const facts = this.look(file);
    this.children.set(file, facts);
    return facts;
  }

  private look(file: string): ChildFacts | null {
    const root = this.files.root(file);
    if (!root) return null;
    const names = this.namesOf(file);
    const props = new Map<string, PropFacts>();
    const filled = new Set<string>();
    visitTags(root.fragment, (el) => {
      for (const a of el.attributes) if (a.type === 'BindDirective' && a.name === 'this' && (a.expression as { type: string }).type === 'Identifier') filled.add((a.expression as unknown as { name: string }).name);
      if (el.type === 'SlotElement') {
        const name = el.attributes.find((a): a is AST.Attribute => a.type === 'Attribute' && a.name === 'name');
        const slot = (name && textOf(name)) ?? 'default';
        const react = slot === 'default' ? 'children' : slot;
        props.set(react, { react, markup: true, boolean: false, element: false, tells: '', ignores: false });
      }
    });
    const rows = this.declaredProps(file, names);
    const all = new Set(rows.map((r) => r.name));
    for (const { name, local, type, fallback, bindable } of rows) {
      const shape = type?.type ?? null;
      props.set(name, {
        react: publicName(name),
        markup: type !== null && isSnippetType(type, this.files),
        boolean: shape ? isBooleanType(shape) : t.isBooleanLiteral(fallback),
        element: bindable && filled.has(local),
        tells: tellsOf(name, all),
        ignores: isVoidFunction(shape),
      });
    }
    return { props, asks: this.asks(root.fragment, file) };
  }

  /** The props a component names, with their types: from `$props()`, or from its `export let`. `setup`: its script, as it is being read. */
  declaredProps(file: string, names = this.namesOf(file), setup: readonly t.Statement[] = this.files.setup(file)): { name: string; local: string; type: Typed | null; optional: boolean; fallback: t.Expression | null; bindable: boolean; node: t.Node }[] {
    const out: ReturnType<Project['declaredProps']> = [];
    // `export { className as class }`
    const exported = new Map<string, string>();
    for (const s of setup) if (t.isExportNamedDeclaration(s) && !s.source) for (const x of s.specifiers) if (t.isExportSpecifier(x)) exported.set(x.local.name, t.isIdentifier(x.exported) ? x.exported.name : x.exported.value);
    for (const s of setup) {
      const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (!t.isVariableDeclaration(inner)) continue;
      for (const d of inner.declarations) {
        const init = d.init ? unwrap(d.init) : null;
        if (t.isCallExpression(init) && names.rune(init.callee) === '$props') {
          const written = propsTypeOf(d, init);
          const members = written ? membersOfType({ type: written, file }, this.files).members : new Map();
          if (t.isObjectPattern(d.id)) {
            for (const p of d.id.properties) {
              const key = t.isObjectProperty(p) ? keyOf(p) : null;
              if (!t.isObjectProperty(p) || key === null) continue;
              const local = t.isAssignmentPattern(p.value) ? p.value.left : p.value;
              const right = t.isAssignmentPattern(p.value) ? unwrap(p.value.right) : null;
              const bindable = t.isCallExpression(right) && names.rune(right.callee) === '$bindable';
              const fallback = bindable ? ((right.arguments[0] as t.Expression | undefined) ?? null) : right;
              const member = members.get(key);
              out.push({ name: key, local: t.isIdentifier(local) ? local.name : key, type: member?.type ?? null, optional: member ? member.optional || right !== null : true, fallback, bindable, node: p });
              members.delete(key);
            }
          }
          for (const m of members.values()) out.push({ name: m.name, local: '', type: m.type, optional: m.optional, fallback: null, bindable: false, node: m.node });
        } else if ((t.isExportNamedDeclaration(s) || exported.has(t.isIdentifier(d.id) ? d.id.name : '')) && inner.kind === 'let' && t.isIdentifier(d.id)) {
          const type = t.isTSTypeAnnotation(d.id.typeAnnotation) ? { type: d.id.typeAnnotation.typeAnnotation, file } : null;
          out.push({ name: exported.get(d.id.name) ?? d.id.name, local: d.id.name, type, optional: d.init !== null && d.init !== undefined, fallback: d.init ?? null, bindable: true, node: d });
        }
      }
    }
    return out;
  }

  /** What the elements outside every block of a component are told by Morph's motion helpers about how they come and go. */
  private asks(fragment: Fragment, file: string): Asked {
    const asked: Asked = { needed: false, skip: false, wait: false, starts: false };
    for (const n of fragment.nodes) {
      if (!isTag(n) || n.type !== 'RegularElement') continue;
      const helper = (a: { name: string }): string | undefined => this.ownName(file, a.name)?.name;
      const plays = (name: string): boolean => n.attributes.some((a) => a.type === 'TransitionDirective' && helper(a) === name);
      const given = n.attributes.flatMap((a) => (a.type === 'UseDirective' && helper(a) === 'motionAction' && a.expression?.type === 'ObjectExpression' ? a.expression.properties : []));
      const told = new Map(given.flatMap((p) => (p.type === 'Property' && p.key.type === 'Identifier' ? [[p.key.name, p.value.type === 'Literal' ? p.value.value : undefined] as const] : [])));
      const [enters, skips] = [plays('motionEnter'), told.get('skipInitial') === true];
      asked.needed ||= enters || plays('motionExit');
      asked.skip ||= enters && skips;
      asked.wait ||= told.get('waitForExit') === true;
      asked.starts ||= told.has('initial') && told.get('initial') !== false && !skips;
      const inside = this.asks(n.fragment, file);
      for (const key of ['needed', 'skip', 'wait', 'starts'] as const) asked[key] ||= inside[key];
    }
    return asked;
  }

  /** The name a component goes by in other files. */
  nameOf(file: string): string {
    return componentName(file);
  }
}

/** The prop that tells a parent with `bind:value` of a new value: `onValueChange`, or another name when the component has that one for itself. */
export function tellsOf(name: string, all: ReadonlySet<string>): string {
  const usual = bindProp(name);
  const word = usual.slice(2, -'Change'.length);
  return [usual, `set${word}`, `on${word}Bound`].find((one) => !all.has(one)) ?? usual;
}

export function propsTypeOf(d: t.VariableDeclarator, call: t.CallExpression): t.TSType | null {
  const annotation = 'typeAnnotation' in d.id && t.isTSTypeAnnotation(d.id.typeAnnotation) ? d.id.typeAnnotation.typeAnnotation : null;
  const given = call.typeParameters ?? (call as { typeArguments?: t.TSTypeParameterInstantiation | null }).typeArguments;
  return annotation ?? (t.isTSTypeParameterInstantiation(given) ? (given.params[0] ?? null) : null);
}

/** `Snippet`, `Snippet<[Row]>`, possibly missing. */
export function isSnippetType({ type, file }: Typed, files: Files): boolean {
  if (t.isTSUnionType(type)) return type.types.some((x) => isSnippetType({ type: x, file }, files)) && type.types.every((x) => t.isTSUndefinedKeyword(x) || t.isTSNullKeyword(x) || isSnippetType({ type: x, file }, files));
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName)) return false;
  const found = typeNamed(type.typeName.name, file, files);
  if (found && 'node' in found) return t.isTSTypeAliasDeclaration(found.node) && isSnippetType({ type: found.node.typeAnnotation, file: found.file }, files);
  return found !== null && found.from === 'svelte' && found.imported === 'Snippet';
}

function isBooleanType(type: t.TSType): boolean {
  if (t.isTSUnionType(type)) return type.types.some(isBooleanType);
  return t.isTSBooleanKeyword(type) || (t.isTSLiteralType(type) && t.isBooleanLiteral(type.literal));
}

function isGetter({ type }: Typed, _files: Files): boolean {
  return isValueGetter(type) && !isElementType(resultType(type)!);
}

function nameOfNode(node: t.Node): string | null {
  return 'id' in node && t.isIdentifier(node.id as t.Node | null) ? (node.id as t.Identifier).name : null;
}

function describe(g: Gives): string {
  return g.is === 'members' ? JSON.stringify([g.list, [...g.members].sort()]) : g.is;
}

function visitTags(fragment: Fragment, visit: (el: Extract<Fragment['nodes'][number], { attributes: unknown[] }>) => void): void {
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(walk);
    if ('type' in value && typeof value.type === 'string' && isTag(value as { type: string })) visit(value as never);
    for (const [key, inner] of Object.entries(value)) if (['nodes', 'fragment', 'consequent', 'alternate', 'body', 'fallback', 'pending', 'then', 'catch'].includes(key)) walk(inner);
  };
  walk(fragment);
}

