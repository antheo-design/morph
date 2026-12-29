import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeOf, valueOfAttribute, viewOf } from '../../elements/file.js';
import { movesByState } from '../../libraries/takes.js';
import { componentFunction } from '../../elements/shows.js';
import { besideIn, groupOf, hasPartStates, heldIn, insideIn, isTold, placeOf, markIn, useIn } from '../cascade/match.js';
import { isValue } from '../read/conditions.js';
import type { ElementPlan, NativeContext } from '../../plan.js';
import { isPressed } from '../native/content.js';
import { isSame, type LookElement, type LookFile } from '../read/tree.js';
import type { Question } from '../world.js';
import { startOf, type VarPlace } from '../around.js';
import type { Site, StyleBook } from './sheet.js';
import { pascal } from './sheet.js';
import { askGroup, seekHeld } from './groups.js';
import { askContainers, containersFor, isAmong } from './containers.js';
import { lookOf } from '../engine.js';

/** The function a component's markup is in, through the callbacks inside it. Null for markup outside of any. */
export function componentAround(path: NodePath): NodePath<t.Function> | null {
  let found: NodePath<t.Function> | null = null;
  for (let at = path.parentPath; at; at = at.parentPath) if (at.isFunction() && isRendered(at)) found ??= at;
  return found;
}

/** The same, or the `render` of a class, where no hook can be used. */
export function ownerOf(path: NodePath): t.Function | null {
  const fn = componentAround(path);
  if (fn) return fn.node;
  for (let at = path.parentPath; at; at = at.parentPath) if (at.isClassMethod() && t.isClass(at.parentPath?.parent) && componentFunction(at.parentPath.parent) === at.node) return at.node;
  return null;
}

/** Whether React calls the function while it renders, so that hooks can be used in it. */
function isRendered(path: NodePath<t.Function>): boolean {
  const { node, parent } = path;
  const name = (t.isFunctionDeclaration(node) || t.isFunctionExpression(node)) && node.id ? node.id.name : t.isVariableDeclarator(parent) && t.isIdentifier(parent.id) ? parent.id.name : null;
  if (name !== null) return /^(?:[A-Z]|use[A-Z])/.test(name);
  if (t.isExportDefaultDeclaration(parent)) return true;
  if (t.isObjectProperty(parent) && parent.value === node) return isDrawnFromTable(path);
  if (!t.isCallExpression(parent)) return false;
  const callee = t.isMemberExpression(parent.callee) ? parent.callee.property : parent.callee;
  return t.isIdentifier(callee) && /^(?:forwardRef|memo|observer)$/.test(callee.name);
}

/**
 * `const Icons = { gitHub: (props) => <svg {...props} /> }`: a table of components, drawn as `<Icons.gitHub />` or
 * `<Icon />` and never called. One with a small letter may as well be a table of functions, so every use has to say that
 * it is drawn: `const Icon = icons[name]`.
 */
function isDrawnFromTable(path: NodePath<t.Function>): boolean {
  const made = path.findParent((p) => !p.isObjectProperty() && !p.isObjectExpression() && !p.isTSAsExpression() && !p.isTSSatisfiesExpression());
  if (!made?.isVariableDeclarator() || !t.isIdentifier(made.node.id) || !made.parentPath.parentPath) return false;
  const isTop = made.parentPath.parentPath.isProgram() || made.parentPath.parentPath.isExportNamedDeclaration();
  const uses = made.scope.getBinding(made.node.id.name)?.referencePaths ?? [];
  const isNamedSo = /^[A-Z]/.test(made.node.id.name);
  if (!isNamedSo && (made.parentPath.parentPath.isExportNamedDeclaration() || !uses.length)) return false;
  return isTop && uses.every((use) => {
    let at: NodePath | null = use;
    while (at.parentPath?.isMemberExpression() && at.key === 'object') at = at.parentPath;
    if (!isNamedSo) return isDrawn(use, at);
    return !(at !== use && at.key === 'callee' && at.parentPath?.isCallExpression());
  });
}

/** Whether a use of a table takes a component out of it to draw it, or asks only for its type or its names. */
function isDrawn(use: NodePath, taken: NodePath): boolean {
  if (use.parentPath?.isTSTypeQuery() || use.isJSXIdentifier()) return true;
  if (taken === use) return !!use.parentPath?.isBinaryExpression({ operator: 'in' }) || (!!use.parentPath?.isCallExpression() && /^Object\.keys$/.test(`${use.parentPath.get('callee').toString()}`));
  let at: NodePath = taken;
  while (at.parentPath && (at.parentPath.isLogicalExpression() || at.parentPath.isTSAsExpression() || at.parentPath.isTSNonNullExpression() || (at.parentPath.isConditionalExpression() && at.key !== 'test'))) at = at.parentPath;
  return !!at.parentPath?.isVariableDeclarator() && at.key === 'init' && t.isIdentifier(at.parentPath.node.id) && /^[A-Z]/.test(at.parentPath.node.id.name);
}

/** `ld-frame` of `.ld-frame[data-paused]`, `surface` of `[data-surface="paper"]`. */
/** Of props that are written out, the one that is asked for: `{ onClick: …, 'data-state': state }`. The rest is only right where it stands, as what is heard there is translated there. */
function onlyNamed(props: t.Expression, name: string): t.Expression {
  if (t.isParenthesizedExpression(props)) return { ...props, expression: onlyNamed(props.expression, name) };
  if (t.isConditionalExpression(props)) return { ...props, consequent: onlyNamed(props.consequent, name), alternate: onlyNamed(props.alternate, name) };
  if (t.isLogicalExpression(props)) return { ...props, right: onlyNamed(props.right, name) };
  if (!t.isObjectExpression(props)) return props;
  return { ...props, properties: props.properties.filter((one) => t.isSpreadElement(one) || one.computed || (t.isStringLiteral(one.key) ? one.key.value : t.isIdentifier(one.key) ? one.key.name : name) === name) };
}

/** The same for `(ride ? ride(i) : { onClick: …, 'data-state': 'now' })['data-state']`, wherever it stands in a question. */
function onlyAsked<T extends t.Expression>(code: T): T {
  t.traverseFast(code, (node) => {
    if (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) return;
    const { object, property, computed } = node;
    const name = computed ? (t.isStringLiteral(property) ? property.value : null) : t.isIdentifier(property) ? property.name : null;
    if (name !== null && t.isExpression(object) && !t.isIdentifier(object)) node.object = onlyNamed(object, name);
  });
  return code;
}

const wordIn = (mark: string): string => (/\.([\w-]+)/.exec(mark) ?? /\[(?:data-|style.*?--)?([\w-]+)/.exec(mark) ?? /([\w-]+)/.exec(mark))?.[1] ?? '';

/** Where a value is asked for: in the `style` of the element itself, or in something inside it. */
export type Spot = 'style' | 'inside';

/** States a host hands to a `style` that is a function. */
export type OwnStates = Pick<ReadonlySet<string>, 'has'>;

type Hook = 'dark' | 'still' | 'width' | 'height' | 'look' | 'around' | 'vars' | 'contain';

interface Hooks {
  fn: t.Function;
  names: Map<Hook, string>;
}

interface Shared {
  name: string;
  setter: string;
  owner: LookElement;
  state: string;
  fn: t.Function | null;
}

/**
 * How the code of a component asks what a style depends on: the hooks it needs at its top, and small states that elements
 * tell each other what the phone knows of them (`focus-within`, `peer-checked`).
 */
export class Asking {
  private readonly hooks = new Map<t.Function, Hooks>();
  /** what a hook gives has one name in all components of the file */
  private readonly hookNames = new Map<Hook, string>();
  private readonly shared = new Map<string, Shared>();
  /** elements that look on the screen where they stand, by the name of what tells it */
  private readonly places = new Map<LookElement, { name: string; fn: t.Function | null; counts: boolean; kinds: Set<string> }>();
  /** what elements outside of any component ask, by the element */
  private readonly outside = new Map<t.JSXElement, Set<Hook>>();
  /** groups around a component that its styles ask, by their name */
  private readonly groups = new Map<t.Function, Map<string, string>>();
  /** elements that are handed over and ask what they stand in, by the name of what tells them */
  private readonly heres = new Map<LookElement, string>();
  /** elements that ask for the style of the text right around them, by the name of what tells them */
  private readonly arounds = new Map<LookElement, string>();
  /** parts of a library whose whole state is held, for the components in them */
  private readonly wholes = new Map<LookElement, { name: string; setter: string; fn: t.Function }>();
  /** elements that ask whether something in them fits, by what is told so (see write/groups.ts) */
  readonly holders: { element: LookElement; name: string; setter: string }[] = [];
  /** elements whose code has its variables from a scope around them, or around their children (see write/vars.ts) */
  readonly scopes = new Set<VarPlace>();
  /** what was asked where nobody can answer, by the class or selector that asks */
  readonly unanswered = new Map<LookElement, Set<string>>();

  constructor(
    private readonly ctx: NativeContext,
    private readonly file: LookFile,
    private readonly book: StyleBook,
    private readonly ownStates: (element: LookElement) => OwnStates | null,
    /** the name of the hook that reads class strings, imported when it is asked for */
    private readonly classHook: () => string,
  ) {}

  /** Whether the answer can be had in the code of an element. */
  can(question: Question, element: LookElement, spot: Spot): boolean {
    if (question.kind === 'least' && question.of !== null) return !!element.source && containersFor(lookOf(this.ctx.conversion), element, question).length > 0;
    if (question.kind === 'test' && question.within) return !!element.source?.path.findParent((p) => p.node === question.within);
    if (question.kind !== 'state') return true;
    if (markIn(question.state) !== null) return !!element.source;
    if (groupOf(question.state)) return !!element.source && !!componentAround(element.source.path);
    if (useIn(question.state)) return this.canAskPlace(question.of as LookElement, element, useIn(question.state)?.isHanded ?? false);
    if (spot === 'style' && isSame(question.of as LookElement, element) && this.ownStates(element)?.has(question.state)) return true;
    return this.canShare(question.of as LookElement, question.state, element);
  }

  /** Whether what stands around an element that is `of` the same component, or around the one that asks, can be asked there. */
  private canAskPlace(of: LookElement, reader: LookElement, isHanded: boolean): boolean {
    const [around, own] = [of.source?.path, reader.source?.path];
    if (!around || !own) return false;
    if (isHanded) return !!own.findParent((p) => p.node === around.node) || own.node === around.node;
    const fn = componentAround(own);
    return !!fn && componentAround(around)?.node === fn.node;
  }

  /** The name of what tells an element that is handed over what it stands in. */
  private hereOf(element: LookElement): string {
    let name = this.heres.get(element);
    if (!name) this.heres.set(element, (name = this.book.free('here')));
    return name;
  }

  /** The name of the text style around an element, handed to it where it stands. */
  private aroundOf(element: LookElement): string {
    let name = this.arounds.get(element);
    if (!name) this.arounds.set(element, (name = this.book.free('around')));
    return name;
  }

  /** Puts what tells them around the elements that ask where they stand; after the scopes for groups, which are inside it. */
  writeHeres(): void {
    for (const [{ source, start }, name] of this.heres) {
      if (!source) continue;
      handTo(source.node, this.ctx.elements.get(start), this.ctx.helper('look-group', 'AskHere'), t.identifier(name));
    }
    for (const [{ source, start }, name] of this.arounds) if (source) handTo(source.node, this.ctx.elements.get(start), this.ctx.helper('text-scope', 'AskText'), t.identifier(name));
  }

  /** Puts what holds them around the elements of a list whose states or places are asked: every entry has its own. */
  writeHelds(): void {
    for (const [owner, { name, counts, kinds }] of this.places) {
      if (!owner.source || !this.isListed(owner)) continue;
      const kind = [...kinds].map((one) => t.stringLiteral(one));
      handTo(owner.source.node, this.ctx.elements.get(owner.start), this.ctx.helper('look-place', 'AtPlace'), t.identifier(name), [...(counts ? [t.jsxAttribute(t.jsxIdentifier('counts'))] : []), ...(kind.length ? [t.jsxAttribute(t.jsxIdentifier('kinds'), t.jsxExpressionContainer(t.arrayExpression(kind)))] : [])]);
    }
    for (const { name, setter, owner } of this.shared.values()) if (owner.source && this.isListed(owner)) handTo(owner.source.node, this.ctx.elements.get(owner.start), this.ctx.helper('look-held', 'Held'), t.arrayPattern([t.identifier(name), t.identifier(setter)]));
  }

  /** Whether an element is written by a function inside its component, once for each entry of a list, or stands outside of any: in a class, in a constant. */
  private isListed({ source }: LookElement): boolean {
    const fn = source && componentAround(source.path)?.node;
    return !!source && (!fn || source.path.getFunctionParent()?.node !== fn);
  }

  /** Whether a state of one element can be held by the component both are in; by itself where there are many, for what stands in it. */
  private canShare(owner: LookElement, state: string, reader: LookElement): boolean {
    const [own, other] = [owner.source?.path, reader.source?.path];
    if (!own || !other) return false;
    const fn = componentAround(own);
    if (this.isListed(owner) ? own.node !== other.node && !other.findParent((p) => p.node === own.node) : componentAround(other)?.node !== fn?.node) return false;
    if (this.isListed(owner) && isTold(owner, state) && !this.canStandAround(owner)) return false;
    return this.tellers(owner, state).length > 0;
  }

  /** Whether something may stand around a part of a library: not where what holds it looks for the part itself among its children. */
  private canStandAround({ source, tag, start }: LookElement): boolean {
    if (!source || tag === 'summary' || this.ctx.elements.get(start)?.host?.from === 'helper:sdk-parts') return false;
    const { node } = source.path.parentPath ?? {};
    return !(t.isJSXElement(node) && attributeOf(node, 'asChild'));
  }

  /** The elements whose events say when a state comes and goes. */
  private tellers(owner: LookElement, state: string): LookElement[] {
    if (heldIn(state) !== null) return [owner];
    if (placeOf(state) || besideIn(state) || insideIn(state)) return this.hasNode(owner) ? [owner] : [];
    // a part of a library says all it is in to one handler
    if (isTold(owner, state)) return [owner];
    const isField = (e: LookElement): boolean => /^(?:input|textarea)$/.test(e.tag ?? '') || !!e.file?.outside?.isField(e);
    if (state === 'focused') return isField(owner) ? [owner] : [];
    if (state === 'pressed') return isPressed(owner) || this.isTouched(owner) || this.isPressedPart(owner) ? [owner] : [];
    if (state === 'checked') return owner.tag === 'input' ? [owner] : [];
    if (state === 'indeterminate') return this.ctx.elements.get(owner.start)?.host?.name === 'Checkbox' ? [owner] : [];
    if (state !== 'focus-within') return [];
    const found: LookElement[] = [];
    const look = (around: LookElement): void => {
      for (const { element, loop } of this.file.childrenOf(around)) {
        if (!element || loop) continue;
        for (const drawn of this.file.drawnAs(element)) {
          if (isField(drawn)) found.push(drawn);
          else if (drawn !== element) look(drawn);
        }
        look(element);
      }
    };
    if (isField(owner)) return [owner];
    look(owner);
    return found;
  }

  /** Whether an element is a part of a library that is pressed: a button, a link, an item of a menu. */
  private isPressedPart(element: LookElement): boolean {
    const part = hasPartStates(element) ? this.ctx.elements.get(element.start)?.host?.part : undefined;
    return part !== undefined && (/^(?:a|button)$/.test(element.drawn ?? '') || /(?:Item|SubTrigger)$/.test(part));
  }

  /** Whether a finger on it is told by the touches of the view itself: `:active` holds for any box, not only for what does something. */
  private isTouched(element: LookElement): boolean {
    const host = this.ctx.elements.get(element.start)?.host;
    return !isPressed(element) && element.tag !== null && ((host?.from === 'react-native' && host.name === 'View') || (host?.from === 'helper:element-box' && host.name === 'Box'));
  }

  /** Whether an element tells its own style what state it is in, as a `Pressable` does. */
  holds(element: LookElement, state: string): boolean {
    return this.ownStates(element)?.has(state) ?? false;
  }

  /** Whether its ref gives a node of the screen, with others beside it: a view, and no shape of a drawing. */
  private hasNode(element: LookElement): boolean {
    const host = this.ctx.elements.get(element.start)?.host;
    if (hasPartStates(element)) return !element.source || !attributeOf(element.source.node, 'asChild');
    // `<Comp ref={…}>` of a tag that is picked when it runs hands the ref to whatever that is
    if (host?.from === 'helper:element-any') return !!element.source;
    return element.tag !== null && !!host && (host.from !== 'react-native-svg' || host.name === 'Svg');
  }

  private placeFor(owner: LookElement, fn: t.Function | null): { name: string; counts: boolean; kinds: Set<string> } {
    let held = this.places.get(owner);
    if (!held) this.places.set(owner, (held = { name: this.book.free('place'), fn, counts: false, kinds: new Set() }));
    this.ctx.placed.add(held.name);
    return held;
  }

  /** What `usePlace` is told: whether it has to count, and what the element is to those after it. */
  private placeArguments({ counts, kinds }: { counts: boolean; kinds: ReadonlySet<string> }): t.Expression[] {
    return counts || kinds.size ? [t.booleanLiteral(counts), ...[...kinds].map((kind) => t.stringLiteral(kind))] : [];
  }

  /** `place.last`, `place.before % 2 === 0`: where an element stands, from the hook that looks. */
  private placed(owner: LookElement, { from, step, offset }: NonNullable<ReturnType<typeof placeOf>>, fn: t.Function | null): t.Expression {
    const held = this.placeFor(owner, fn);
    const of = (what: string): t.Expression => t.memberExpression(t.identifier(held.name), t.identifier(what));
    if (step === 0 && offset === 1) return of(from === 'start' ? 'first' : 'last');
    held.counts = true;
    // `n` others stand before it: n + 1 = step * k + offset
    const [others, start] = [of(from === 'start' ? 'before' : 'after'), offset - 1];
    if (step === 0) return t.binaryExpression('===', others, t.numericLiteral(Math.max(0, start)));
    if (Math.abs(step) === 1) return t.binaryExpression(step > 0 ? '>=' : '<=', others, t.numericLiteral(Math.max(0, start)));
    const inStep = t.binaryExpression('===', t.binaryExpression('%', others, t.numericLiteral(step)), t.numericLiteral(((start % step) + step) % step));
    return start >= step ? t.logicalExpression('&&', t.binaryExpression('>=', t.cloneNode(others), t.numericLiteral(start)), inStep) : inStep;
  }

  site(element: LookElement, spot: Spot, used?: Map<string, string>): Site {
    const fn = (element.source && componentAround(element.source.path)?.node) ?? null;
    const site = this.siteIn(fn, (question) => (this.can(question, element, spot) ? this.answer(question, element, spot, fn, used) : null), element);
    return fn ? site : { ...site, window: (side) => this.fromPhone(element, side) };
  }

  /** `dark`, `width`: from a hook of the component, or handed to the markup by a `<Now>` around it where there is none. */
  private fromPhone(element: LookElement, what: Hook): t.Identifier {
    const node = element.source?.node;
    if (node) this.outside.set(node, (this.outside.get(node) ?? new Set()).add(what));
    return t.identifier(this.nameOf(what));
  }

  /** The same for a place in the source where no element is. Outside of a component nothing tells it that something changed. */
  siteAt(path: NodePath): Site & { can: (question: Question) => boolean } {
    const fn = componentAround(path)?.node ?? null;
    const can = ({ kind }: Question): boolean => /^(?:test|equals|ios|rtl)$/.test(kind) || (fn !== null && kind !== 'state');
    return { ...this.siteIn(fn, (question) => (can(question) ? this.answer(question, null, 'inside', fn) : null)), can };
  }

  private siteIn(fn: t.Function | null, ask: Site['ask'], element: LookElement | null = null): Site {
    return {
      ask,
      window: (side) => (fn ? t.identifier(this.hook(fn, side)) : t.memberExpression(t.callExpression(t.memberExpression(t.identifier(this.ctx.use('react-native', 'Dimensions')), t.identifier('get')), [t.stringLiteral('window')]), t.identifier(side))),
      colour: (here = false) => {
        const name = here ? (element?.source ? this.aroundOf(element) : null) : fn && this.hook(fn, 'around');
        return name ? t.memberExpression(t.identifier(name), t.identifier('color')) : null;
      },
      vars: (place) => {
        if (place === 'top') return fn && t.identifier(this.hook(fn, 'vars'));
        // one that is written above what it stands in (`dots.push(<i />)`, `const icon = <svg />`) asks for them by itself
        this.scopes.add(element?.source && !isWrittenIn(element.source.path, startOf(place), place.startsWith('in:')) ? `around:${element.start}` : place);
        return t.identifier(this.nameOf('vars'));
      },
    };
  }

  private answer(question: Question, element: LookElement | null, spot: Spot, fn: t.Function | null, used?: Map<string, string>): t.Expression {
    const native = (name: string): t.Identifier => t.identifier(this.ctx.use('react-native', name));
    const window: Site['window'] = !fn && element ? (side) => this.fromPhone(element, side) : this.siteIn(fn, () => null).window;
    switch (question.kind) {
      case 'test':
        if (question.said?.name === 'class') return t.callExpression(t.identifier(this.ctx.helper('look-said', 'wears')), [t.stringLiteral(question.said.value ?? ''), t.cloneNode(question.code)]);
        if (question.said?.name === 'tag') return t.callExpression(t.identifier(this.ctx.helper('look-inside', 'holdsTag')), [t.cloneNode(question.code), t.arrayExpression([t.stringLiteral(question.said.value ?? '')])]);
        if (question.said && t.isArrayExpression(question.code)) {
          const { name, value } = question.said;
          const given = t.cloneNode(question.code).elements.filter((one) => t.isExpression(one)).map((one) => onlyNamed(one, name));
          // a variable of CSS that a style sets, and not an attribute among the props
          if (name.startsWith('--')) return t.callExpression(t.identifier(this.ctx.helper('look-said', 'sets')), [t.stringLiteral(name), ...given]);
          return t.callExpression(t.identifier(this.ctx.helper('look-said', 'said')), [t.stringLiteral(name), value === null ? t.nullLiteral() : t.stringLiteral(value), ...given]);
        }
        return onlyAsked(t.cloneNode(question.code));
      case 'equals':
        return onlyAsked(isValue(question.subject, question.value));
      case 'least':
        if (question.of !== null && element) return this.contained(question, question.of, element, fn);
        return t.binaryExpression('>=', window(question.side), t.numericLiteral(question.points));
      case 'portrait':
        return t.binaryExpression('>=', window('height'), window('width'));
      case 'dark':
        if (!fn && element) return this.fromPhone(element, 'dark');
        return fn ? t.identifier(this.hook(fn, 'dark')) : t.binaryExpression('===', t.callExpression(t.memberExpression(native('Appearance'), t.identifier('getColorScheme')), []), t.stringLiteral('dark'));
      case 'still':
        if (!fn && element) return this.fromPhone(element, 'still');
        return fn ? t.identifier(this.hook(fn, 'still')) : t.booleanLiteral(false);
      case 'rtl':
        return t.memberExpression(native('I18nManager'), t.identifier('isRTL'));
      case 'ios':
        return t.binaryExpression('===', t.memberExpression(native('Platform'), t.identifier('OS')), t.stringLiteral('ios'));
      case 'state': {
        const { state } = question;
        const place = placeOf(state);
        if (place) return this.placed(question.of as LookElement, place, fn);
        const beside = besideIn(state);
        if (beside) {
          const { name, kinds } = this.placeFor(question.of as LookElement, fn);
          kinds.add(beside.kind);
          return t.callExpression(t.memberExpression(t.identifier(name), t.identifier('follows')), [t.stringLiteral(beside.kind), ...(beside.near ? [] : [t.booleanLiteral(true)])]);
        }
        const tag = insideIn(state);
        if (tag) {
          const { name, kinds } = this.placeFor(question.of as LookElement, fn);
          kinds.add(`> ${tag}`);
          return t.callExpression(t.memberExpression(t.identifier(name), t.identifier('holds')), [t.stringLiteral(tag)]);
        }
        const around = groupOf(state);
        if (around) return this.fromGroup(around, fn);
        const mark = markIn(state);
        if (mark !== null && !fn && element) {
          askGroup(this.ctx.conversion, mark);
          return t.callExpression(t.identifier(this.hereOf(element)), [t.stringLiteral(mark), t.booleanLiteral(true)]);
        }
        if (mark !== null) return t.callExpression(t.memberExpression(this.groupNamed(mark, fn), t.identifier('fits')), []);
        const use = useIn(state);
        if (use?.isHanded) {
          askGroup(this.ctx.conversion, use.name);
          return t.callExpression(t.identifier(this.hereOf(question.of as LookElement)), [t.stringLiteral(use.name)]);
        }
        if (use) return t.callExpression(t.memberExpression(this.groupNamed(use.name, fn), t.identifier('fitsHere')), []);
        const isOwn = spot === 'style' && element !== null && isSame(question.of as LookElement, element) && this.ownStates(element)?.has(state);
        // a part that moves has to know it is closing in the moment it closes: held by the component it would come one draw later
        if (isOwn && (!this.shared.has(question.key) || movesByState(element.source?.node, this.ctx.elements.get(element.start)?.host))) {
          // a name of the component must not be hidden by the one the host hands over
          const name = used?.get(state) ?? (this.book.has(state) ? `is${pascal(state)}` : state);
          used?.set(state, name);
          return t.identifier(name);
        }
        if (heldIn(state) !== null) seekHeld(this.ctx.conversion, state);
        return t.identifier(this.share(question.of as LookElement, question.state, question.key, fn));
      }
    }
  }

  /** `holds(vars, 'width', 420, 'card')`: whether the box around an element is that large. */
  private contained(question: Extract<Question, { kind: 'least' }>, name: string, element: LookElement, fn: t.Function | null): t.Expression {
    const look = lookOf(this.ctx.conversion);
    const containers = containersFor(look, element, question);
    askContainers(look, containers);
    const vars = this.siteIn(fn, () => null, element).vars(!fn || isAmong(containers, element) ? `around:${element.start}` : 'top') ?? t.identifier('undefined');
    return t.callExpression(t.identifier(this.ctx.helper('look-contain', 'holds')), [vars, t.stringLiteral(question.side), t.numericLiteral(question.points), ...(name ? [t.stringLiteral(name)] : [])]);
  }

  /** `item.has('data-size', 'sm')`: what an element around the component is. */
  private fromGroup({ group, name, value }: NonNullable<ReturnType<typeof groupOf>>, fn: t.Function | null): t.Expression {
    return t.callExpression(t.memberExpression(this.groupNamed(group, fn), t.identifier('has')), [t.stringLiteral(name), ...(value === null ? [] : [t.stringLiteral(value)])]);
  }

  /** The name of what tells a component of the elements around it that have a class, or fit a part of a selector. */
  private groupNamed(group: string, fn: t.Function | null): t.Identifier {
    if (!fn) throw new Error('a group is asked by a component');
    askGroup(this.ctx.conversion, group);
    let own = this.groups.get(fn);
    if (!own) this.groups.set(fn, (own = new Map()));
    let local = own.get(group);
    if (!local) own.set(group, (local = this.book.free(`${t.toIdentifier(/^group(?:\/|$)/.test(group) ? group.slice('group/'.length) : wordIn(group)) || 'group'}Around`)));
    return t.identifier(local);
  }

  /** The name of all that a part of a library is in, held by the component it stands in; null where none can hold it. */
  whole(part: LookElement): string | null {
    const known = this.wholes.get(part);
    if (known) return known.name;
    const own = part.source?.path;
    const fn = own ? componentAround(own) : null;
    if (!fn || own?.getFunctionParent()?.node !== fn.node) return null;
    const name = this.book.free('partState');
    this.wholes.set(part, { name, setter: this.book.free(`set${pascal(name)}`), fn: fn.node });
    return name;
  }

  /** The name of what reads class strings where an element stands; null outside of a component, where no hook can run. */
  look(element: LookElement): string | null {
    const fn = element.source ? componentAround(element.source.path) : null;
    if (!fn) this.cannotAsk(element, 'native-class', 'This markup is in no component, so classes that are only known when it runs are not looked up, and give it no style: make it a component.');
    return fn && this.hook(fn.node, 'look');
  }

  private readonly told = new Set<string>();

  private cannotAsk({ source, start }: LookElement, code: string, message: string): void {
    if (source && !this.told.has(`${code} ${start}`)) this.ctx.report(code, 'warning', message, source.node.openingElement);
    this.told.add(`${code} ${start}`);
  }

  /** The name of what a hook gives, which its component then calls at its top. */
  private hook(fn: t.Function, what: Hook): string {
    let hooks = this.hooks.get(fn);
    if (!hooks) this.hooks.set(fn, (hooks = { fn, names: new Map() }));
    const name = this.nameOf(what);
    hooks.names.set(what, name);
    return name;
  }

  /** The name of what a hook gives, the same in the whole file. A scope hands variables over by the name of theirs. */
  nameOf(what: Hook): string {
    let name = this.hookNames.get(what);
    if (!name) this.hookNames.set(what, (name = this.book.free(what === 'still' ? 'reduceMotion' : what)));
    return name;
  }

  private share(owner: LookElement, state: string, key: string, fn: t.Function | null): string {
    const known = this.shared.get(key);
    if (known) return known.name;
    const plain = state === 'focus-within' ? 'focused' : heldIn(state) !== null ? `holds${pascal(t.toIdentifier(wordIn(state)))}` : state;
    const name = this.book.free(plain);
    this.shared.set(key, { name, setter: this.book.free(`set${pascal(name)}`), owner, state, fn });
    if (fn && isTold(owner, state)) this.ctx.told.add(name);
    return name;
  }

  /** `memo` around the components that start there, by their code or by their name, becomes the one whose rows look where they stand. */
  private keepPlaces(starts: ReadonlySet<number>): void {
    const { body } = this.ctx.ast.program;
    const react = body.filter((s): s is t.ImportDeclaration => t.isImportDeclaration(s) && s.source.value === 'react').flatMap((s) => s.specifiers);
    const nameOf = (s: t.ImportSpecifier): string => (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value);
    const isMemo = (callee: t.Node): boolean =>
      t.isIdentifier(callee)
        ? react.some((s) => t.isImportSpecifier(s) && nameOf(s) === 'memo' && s.local.name === callee.name)
        : t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property, { name: 'memo' }) && t.isIdentifier(callee.object) && react.some((s) => !t.isImportSpecifier(s) && s.local.name === (callee.object as t.Identifier).name);
    const isAsking = (node: t.Node | null | undefined): boolean =>
      t.isFunction(node) ? starts.has(node.start ?? -1) : t.isCallExpression(node) ? isAsking(node.arguments[0]) : t.isTSAsExpression(node) ? isAsking(node.expression) : false;
    const names = new Set<string>();
    t.traverseFast(this.ctx.ast, (node) => {
      if (t.isFunctionDeclaration(node) && node.id && isAsking(node)) names.add(node.id.name);
      else if (t.isVariableDeclarator(node) && t.isIdentifier(node.id) && isAsking(node.init)) names.add(node.id.name);
    });
    t.traverseFast(this.ctx.ast, (node) => {
      if (!t.isCallExpression(node) || !isMemo(node.callee)) return;
      const [given] = node.arguments;
      if (t.isIdentifier(given) ? names.has(given.name) : isAsking(given)) node.callee = t.identifier(this.ctx.helper('look-place', 'memoPlaced'));
    });
  }

  /**
   * Writes the hooks at the top of the components, before what other passes put there, which may read them, and tells
   * the shared states from the events of their elements.
   */
  finish(): void {
    if (this.outside.size) this.askOutside();
    const { component } = this.ctx.prelude;
    const constant = (id: t.LVal, init: t.Expression): t.Statement => t.variableDeclaration('const', [t.variableDeclarator(id, init)]);
    const made = new Map<number, t.Statement[]>();
    const at = (fn: t.Function): t.Statement[] => {
      const start = fn.start ?? -1;
      let list = made.get(start);
      if (!list) made.set(start, (list = []));
      return list;
    };
    for (const { fn, names } of this.hooks.values()) {
      const list = at(fn);
      const [dark, still, look] = [names.get('dark'), names.get('still'), names.get('look')];
      if (dark) list.push(constant(t.identifier(dark), t.binaryExpression('===', t.callExpression(t.identifier(this.ctx.use('react-native', 'useColorScheme')), []), t.stringLiteral('dark'))));
      if (still) list.push(constant(t.identifier(still), t.callExpression(t.identifier(this.ctx.use('react-native-reanimated', 'useReducedMotion')), [])));
      const sides = (['width', 'height'] as const).flatMap((side) => {
        const name = names.get(side);
        return name ? [t.objectProperty(t.identifier(side), t.identifier(name), false, name === side)] : [];
      });
      if (sides.length) list.push(constant(t.objectPattern(sides), t.callExpression(t.identifier(this.ctx.use('react-native', 'useWindowDimensions')), [])));
      const around = names.get('around');
      if (around) list.push(constant(t.identifier(around), t.callExpression(t.identifier(this.ctx.helper('text-scope', 'useTextStyle')), [])));
      const vars = names.get('vars');
      if (vars) list.push(constant(t.identifier(vars), t.callExpression(t.identifier(this.ctx.helper('look-vars', 'useVars')), [])));
      if (look) list.push(constant(t.identifier(look), t.callExpression(t.identifier(this.classHook()), [])));
    }
    for (const [owner, { name, fn, counts, kinds }] of this.places) {
      if (!owner.source) continue;
      if (fn && !this.isListed(owner)) at(fn).push(constant(t.identifier(name), t.callExpression(t.identifier(this.ctx.helper('look-place', 'usePlace')), this.placeArguments({ counts, kinds }))));
      this.takeRef(owner.source.node, t.memberExpression(t.identifier(name), t.identifier('ref')), owner.source.tag === 'svg');
      if ([...kinds].some((kind) => kind.startsWith('> '))) this.lookThrough(owner.source.node);
    }
    const asking = [...this.places].filter(([owner]) => !this.isListed(owner)).map(([, { fn }]) => fn?.start ?? -1);
    if (asking.length) this.keepPlaces(new Set(asking));
    for (const [fn, names] of this.groups) for (const [group, name] of names) at(fn).push(constant(t.identifier(name), t.callExpression(t.identifier(this.ctx.helper('look-group', 'useGroup')), [t.stringLiteral(group)])));
    const parts = new Map<LookElement, { state: string | null; setter: string }[]>();
    for (const [part, { name, setter, fn }] of this.wholes) {
      at(fn).push(constant(t.arrayPattern([t.identifier(name), t.identifier(setter)]), t.callExpression(t.identifier(this.ctx.use('react', 'useState')), [t.identifier(this.ctx.helper('lib-state', 'IDLE'))])));
      parts.set(part, [{ state: null, setter }]);
    }
    for (const { name, setter, owner, state, fn } of this.shared.values()) {
      if (fn && !this.isListed(owner)) {
        const first = t.callExpression(t.identifier(this.ctx.use('react', 'useState')), [this.ctx.told.has(name) ? t.nullLiteral() : t.booleanLiteral(false)]);
        if (this.ctx.told.has(name) && /\.tsx?$/.test(this.ctx.file)) first.typeParameters = t.tsTypeParameterInstantiation([t.tsUnionType([t.tsBooleanKeyword(), t.tsNullKeyword()])]);
        at(fn).push(constant(t.arrayPattern([t.identifier(name), t.identifier(setter)]), first));
      }
      const set = (value: t.Expression): t.CallExpression => t.callExpression(t.identifier(setter), [value]);
      for (const teller of this.tellers(owner, state)) {
        if (!teller.source) continue;
        const { node } = teller.source;
        if (heldIn(state) !== null) {
          this.holders.push({ element: owner, name: state, setter });
          continue;
        }
        if (isTold(teller, state)) {
          parts.set(teller, [...(parts.get(teller) ?? []), { state, setter }]);
          continue;
        }
        const mayHold = (name: string) => (spread: t.Expression): boolean => this.ctx.oracle.mayHoldProperty(this.ctx.file, spread.loc, name) !== false;
        // the control says so itself, whoever holds its value (native-runtime/form-choice)
        if (state === 'checked' || state === 'indeterminate') node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(state === 'checked' ? 'onChecked' : 'onIndeterminate'), t.jsxExpressionContainer(t.identifier(setter))));
        else {
          // a list that starts to scroll takes the touch away
          const [comes, ...goes] = state !== 'pressed' ? ['onFocus', 'onBlur'] : this.isTouched(teller) ? ['onTouchStart', 'onTouchEnd', 'onTouchCancel'] : ['onPressIn', 'onPressOut'];
          tell(node, comes ?? '', () => set(t.booleanLiteral(true)), mayHold(comes ?? ''));
          for (const event of goes) tell(node, event, () => set(t.booleanLiteral(false)), mayHold(event));
        }
      }
    }
    for (const [{ source }, told] of parts) {
      const from = (state: string | null): t.Expression => (state === null ? t.identifier('part') : t.memberExpression(t.identifier('part'), t.identifier(state)));
      const sets = told.map(({ state, setter }) => t.callExpression(t.identifier(setter), [from(state)]));
      const body = sets.length === 1 ? (sets[0] as t.Expression) : t.blockStatement(sets.map((set) => t.expressionStatement(set)));
      source?.node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('onState'), t.jsxExpressionContainer(t.arrowFunctionExpression([t.identifier('part')], body))));
    }
    for (const [start, list] of made) component.set(start, [...list, ...(component.get(start) ?? [])]);
  }

  /** Puts a `<Now>` around markup outside of components (and a `<Calm>` for what moves), once around the outermost element, which hands it what it asks. */
  private askOutside(): void {
    const askedIn = (root: t.Node): Hook[] => {
      const found = new Set<Hook>();
      t.traverseFast(root, (node) => {
        if (t.isJSXElement(node)) for (const what of this.outside.get(node) ?? []) found.add(what);
      });
      return [...found].sort();
    };
    const wrap = (path: NodePath<t.JSXElement> | NodePath<t.JSXFragment>): void => {
      const { node } = path;
      path.skip();
      const names = askedIn(node);
      if (!names.length) return;
      const phone = names.filter((what) => what !== 'still');
      const isCalm = phone.length < names.length;
      const around = (helper: string, handed: t.Identifier | t.ObjectPattern, inside: t.JSXElement | t.JSXFragment, given: t.JSXAttribute[]): t.JSXElement => {
        const name = t.jsxIdentifier(helper);
        return t.jsxElement(t.jsxOpeningElement(name, given), t.jsxClosingElement(t.cloneNode(name)), [t.jsxExpressionContainer(t.arrowFunctionExpression([handed], inside))]);
      };
      // in a list React looks for the key on the outermost element
      const key = t.isJSXElement(node) ? attributeOf(node, 'key') : undefined;
      if (key && t.isJSXElement(node)) node.openingElement.attributes = node.openingElement.attributes.filter((a) => a !== key);
      const outer = key ? [key] : [];
      const calm = isCalm ? around(this.ctx.helper('look-calm', 'Calm'), t.identifier(this.nameOf('still')), node, phone.length ? [] : outer) : node;
      const handed = t.objectPattern(phone.map((what) => t.objectProperty(t.identifier(what), t.identifier(this.nameOf(what)), false, this.nameOf(what) === what)));
      path.replaceWith(phone.length ? around(this.ctx.helper('look-now', 'Now'), handed, calm, outer) : calm);
      path.skip();
    };
    viewOf(this.ctx).program.traverse({ JSXElement: wrap, JSXFragment: wrap });
  }

  /** A Grid that was put into an element to lay out what stands in it is none of the author's: who asks what stands there looks through it. */
  private lookThrough(node: t.JSXElement): void {
    for (const child of node.children) {
      const name = t.isJSXElement(child) && t.isJSXIdentifier(child.openingElement.name) ? child.openingElement.name.name : '';
      if (!t.isJSXElement(child) || !/^Grid\d*$/.test(name) || name !== this.ctx.helper('look-grid', 'Grid') || attributeOf(child, 'ref')) continue;
      child.openingElement.attributes.unshift(t.jsxAttribute(t.jsxIdentifier('ref'), t.jsxExpressionContainer(t.identifier(this.ctx.helper('look-cell', 'cell')))));
    }
  }

  /** Gives the node of an element to `place.ref`, which hands it on to the ref it has: written, given by a spread, or taken by a helper. */
  private takeRef(node: t.JSXElement, take: t.Expression, isDrawing = false): void {
    const { attributes } = node.openingElement;
    const through = (other?: t.Expression): t.Expression => {
      if (!isDrawing) return t.callExpression(take, other ? [other] : []);
      // a drawing gives an object of its own, of which `svgView` takes the view; it stands around a written ref already
      const view = this.ctx.helper('element-svg', 'svgView');
      const isTaken = t.isCallExpression(other) && t.isIdentifier(other.callee, { name: view }) && t.isExpression(other.arguments[0]);
      const own = isTaken ? (other.arguments[0] as t.Expression) : other;
      return t.callExpression(t.identifier(view), [t.callExpression(take, own ? [own] : [])]);
    };
    for (let i = attributes.length - 1; i >= 0; i--) {
      const attribute = attributes[i];
      if (t.isJSXAttribute(attribute)) {
        if (!t.isJSXIdentifier(attribute.name, { name: 'ref' })) continue;
        attribute.value = t.jsxExpressionContainer(through(valueOfAttribute(attribute)));
        return;
      }
      const given = attribute?.argument;
      // `{...pressArea(open, ref)}` takes the node to hear the presses inside it
      if (t.isCallExpression(given) && t.isIdentifier(given.callee) && /^pressArea\d*$/.test(given.callee.name)) {
        given.arguments[1] = through(t.isExpression(given.arguments[1]) ? given.arguments[1] : undefined);
        return;
      }
      if (t.isIdentifier(given) && this.ctx.oracle.mayHoldProperty(this.ctx.file, given.loc, 'ref')) {
        attributes.push(t.jsxAttribute(t.jsxIdentifier('ref'), t.jsxExpressionContainer(through(t.memberExpression(t.cloneNode(given), t.identifier('ref'))))));
        return;
      }
    }
    attributes.push(t.jsxAttribute(t.jsxIdentifier('ref'), t.jsxExpressionContainer(through())));
  }
}

/** What has to stand in a part that hands a name down: the element with all that stands around it, which gives its child a ref or a style, or asks for the name itself. */
export const holderOf = (element: t.JSXElement, plan: ElementPlan | undefined): t.JSXElement => plan?.around?.[0] ?? element;

/** `<AskHere>{(here) => <Icon />}</AskHere>`: puts a component around an element that hands it something. The element moves into a node of its own, so that whoever holds this one holds the outermost. */
function handTo(element: t.JSXElement, plan: ElementPlan | undefined, component: string, taken: t.Identifier | t.ArrayPattern, given: t.JSXAttribute[] = []): void {
  const node = holderOf(element, plan);
  const inner = t.jsxElement(node.openingElement, node.closingElement, node.children);
  const key = inner.openingElement.attributes.find((a) => t.isJSXAttribute(a) && a.name.name === 'key');
  if (key) inner.openingElement.attributes = inner.openingElement.attributes.filter((a) => a !== key);
  const name = (): t.JSXIdentifier => t.jsxIdentifier(component);
  Object.assign(node, t.jsxElement(t.jsxOpeningElement(name(), key ? [key, ...given] : given), t.jsxClosingElement(name()), [t.jsxExpressionContainer(t.arrowFunctionExpression([taken], inner))]), { start: node.start, end: node.end, loc: node.loc });
}

/** Has a handler do one thing more, before what it does already: its own, or one that comes with `{...props}`. */
function tell(node: t.JSXElement, name: string, act: () => t.Expression, mayHold: (spread: t.Expression) => boolean): void {
  const { attributes } = node.openingElement;
  const own = attributeOf(node, name);
  const spread = attributes.findLast((a): a is t.JSXSpreadAttribute => t.isJSXSpreadAttribute(a) && t.isIdentifier(a.argument) && mayHold(a.argument));
  const given = spread && t.memberExpression(t.cloneNode(spread.argument), t.identifier(name));
  const written = own ? valueOfAttribute(own) : null;
  // of the two the later one is the one that runs
  const handler = own && written && spread && attributes.indexOf(spread) > attributes.indexOf(own) ? t.logicalExpression('??', given as t.Expression, written) : (written ?? given);
  if (own) attributes.splice(attributes.indexOf(own), 1);
  const first = t.expressionStatement(act());
  const event = (): t.Identifier => t.identifier('event');
  let value: t.Expression;
  if (!handler) value = t.arrowFunctionExpression([], first.expression);
  else if (t.isArrowFunctionExpression(handler) || t.isFunctionExpression(handler)) {
    // a function that is written here does it as its first line
    const body = t.isBlockStatement(handler.body) ? handler.body : t.blockStatement([t.expressionStatement(handler.body)]);
    body.body.unshift(first);
    handler.body = body;
    if (t.isArrowFunctionExpression(handler)) handler.expression = false;
    value = handler;
  } else value = t.arrowFunctionExpression([event()], t.blockStatement([first, t.expressionStatement(t.optionalCallExpression(handler, [event()], true))]));
  attributes.push(t.jsxAttribute(t.jsxIdentifier(name), t.jsxExpressionContainer(value)));
}

/** Whether code is written in the element that starts at a place, or is that element. */
/** Whether something is written inside the element that starts there, or among its children. */
function isWrittenIn(path: NodePath, start: number, isChild: boolean): boolean {
  let within: NodePath | null = null;
  for (let at: NodePath | null = path; at; within = at, at = at.parentPath) {
    // `label={<b />}`: what is in an attribute is not in the scope around the children
    if (at.isJSXElement() && at.node.start === start) return !isChild || within === null || within.listKey === 'children';
  }
  return false;
}
