import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeConversion } from '../plan.js';
import { behind } from './behind.js';
import { call, object } from './build.js';
import { isAlwaysTag } from './dynamic.js';
import { attributeName, attributeOf, bare, hasSpread, valueOfAttribute, viewOf, type FileView, type SourceElement } from './file.js';
import { dataName, elementKinds, elementOf, kindOfTag, memberName, objectOf } from './nodes.js';
import { foundBy } from './found.js';
import { asksForControl } from './inside.js';
import { ownAttribute } from './own.js';
import { useOfMember } from './refs.js';
import { HOLE, isAsking, partsOf, selectorsOf } from './selectors.js';
import { isStatement } from './words.js';

/**
 * What code asks the page: `closest('button')`, `querySelector('[data-id="4"]')`, `document.getElementById(id)`, `getAttribute('data-id')`, and what it
 * does with the answer: `click()`. A phone's elements know neither tag nor class nor attribute, so the elements that can
 * be meant remember theirs (native-runtime/element-known.tsx) and the questions go to those. An element nobody asks for
 * stays as it is.
 */

type Ask = 'closest' | 'matches' | 'query' | 'queryAll' | 'byId' | 'atPoint' | 'readAttribute' | 'has' | 'readData' | 'isDisabled' | 'writeAttribute' | 'removeAttribute' | 'toggleAttribute' | 'writeData' | 'click' | 'isTouched' | 'readStyle';

interface Question {
  ask: Ask;
  /** the attribute, or the selector */
  about: t.Expression | null;
  value: t.Expression | null;
}

interface Questions {
  /** by the node that asks, those that can be answered */
  asked: ReadonlyMap<t.Node, Question>;
  /** what nothing on a phone can be: `matches(':hover')` */
  never: ReadonlySet<t.Node>;
  /** the elements that have to remember what they are, with the attributes they are asked for */
  elements: ReadonlyMap<t.Node, readonly t.JSXAttribute[]>;
  /** elements that are handed to a component, which takes them over */
  handed: ReadonlySet<t.Node>;
  /** writes of an attribute that neither a style nor code looks at */
  idle: ReadonlySet<t.Node>;
  /** the elements that code finds by their parent (`ul > li`), where the parent is in another component */
  orphans: ReadonlySet<t.Node>;
  /** elements whose own handlers ask whether a finger is on them: `event.currentTarget.matches(':hover')` */
  touched: ReadonlySet<t.Node>;
  /** the attributes that some question asks for */
  attributes: ReadonlySet<string>;
}

const READS = /^(?:getAttribute|hasAttribute|setAttribute|removeAttribute|toggleAttribute)$/;
const MEMBERS = /^(?:closest|matches|webkitMatchesSelector|querySelector|querySelectorAll|getElementById|elementFromPoint|getAttribute|hasAttribute|setAttribute|removeAttribute|toggleAttribute|dataset|classList|disabled|click|style)$/;

/** `className` as `class`, `tabIndex` as `tabindex`. */
const domName = (name: string): string => (name === 'className' ? 'class' : name === 'htmlFor' ? 'for' : name.toLowerCase());

const known = new WeakMap<NativeConversion, Questions>();

export function questionsOf(conversion: NativeConversion): Questions {
  let questions = known.get(conversion);
  if (!questions) known.set(conversion, (questions = new Search(conversion).run()));
  return questions;
}

/** Whether a style looks at an attribute: `[data-open]` in CSS, `data-[open]:…` in a class. */
export function isStyled({ css, rules, files }: NativeConversion, attribute: string): boolean {
  const short = attribute.replace(/^data-/, '');
  const inSheet = new RegExp(`\\[\\s*${attribute}(?![\\w-])`);
  const inClass = new RegExp(`(?:data|has|not|group|peer|in)-\\[[^\\]]*(?<![\\w-])(?:data-)?${short}(?![\\w-])|(?:^|[\\s:"'\`-])data-${short}(?:/\\w+)?:|\\[[^\\]\\s]*\\[${attribute}(?![\\w-])`, 'm');
  return css.some(({ code }) => inSheet.test(code)) || rules.some((rule) => inSheet.test(rule)) || [...files.values()].some(({ code }) => code.includes(short) && inClass.test(code));
}

/** The attributes that code of the conversion asks for, by name or in a selector. */
export function namesAsked(conversion: NativeConversion): ReadonlySet<string> {
  const names = new Set<string>();
  for (const { code } of conversion.files.values()) {
    for (const [, name = ''] of code.matchAll(/(?<!delete\s[^;]*)\.dataset\??\.(\w+)(?!\w|\s*=[^=])/g)) names.add(dataName(name));
    for (const [, name = ''] of code.matchAll(/['"`]([\w-]+)['"`]\s+in\s[^;]*?\.dataset\b/g)) names.add(dataName(name));
    for (const [, name = ''] of code.matchAll(/\.(?:get|has)Attribute\(\s*['"`]([\w-]+)/g)) names.add(name.toLowerCase());
    for (const [selector] of code.matchAll(/\.(?:closest|matches|querySelector(?:All)?)(?:<[^>]*>)?\([^)]*\)/g)) for (const [, name = ''] of selector.matchAll(/\[\s*([\w-]+)/g)) names.add(name.toLowerCase());
  }
  return names;
}

class Search {
  private readonly views: readonly FileView[];
  private readonly asked = new Map<t.Node, Question>();
  private readonly never = new Set<t.Node>();
  private readonly touched = new Set<t.Node>();
  private readonly tags = new Set<string>();
  private readonly classes = new Set<string>();
  private readonly attributes = new Set<string>();
  /** elements that code presses or writes to */
  private readonly used = new Set<t.Node>();
  private readonly selectors = new Set<t.Node>();
  /** variables of a style that code reads back, by the element that has them */
  private readonly styles = new Map<t.Node, Map<string, t.Expression>>();
  /** the attributes that are written, by the node that writes */
  private readonly written = new Map<t.Node, { attribute: string; elements: readonly t.Node[] }>();
  /** what code writes to shapes of an SVG goes to the shape itself (shapes.ts), so that no question knows of it */
  private readonly drawn = new Set<string>();
  private readonly shapeReads = new Map<t.Node, string>();
  private asksParents = false;

  constructor(private readonly conversion: NativeConversion) {
    this.views = [...conversion.files.values()].filter((file) => /\.(?:closest|matches|webkitMatchesSelector|querySelector(?:All)?|getElementById|elementFromPoint|\w+Attribute|dataset|disabled|click|rows|tHead|tFoot|tBodies|cells)\b/.test(file.code)).map(viewOf);
  }

  run(): Questions {
    for (const view of this.views) this.file(view);
    for (const [node, attribute] of this.shapeReads) if (this.drawn.has(attribute)) this.asked.delete(node);
    const elements = new Map<t.Node, readonly t.JSXAttribute[]>();
    const handed = new Set<t.Node>();
    const orphans = new Set<t.Node>();
    const idle = new Set<t.Node>();
    for (const [node, { attribute, elements: to }] of this.written) {
      if (this.attributes.has(attribute)) for (const element of to) this.used.add(element);
      else {
        idle.add(node);
        this.asked.delete(node);
      }
    }
    if (this.asked.size) {
      const carriers = this.carriers();
      for (const file of this.conversion.files.values()) {
        const view = viewOf(file);
        for (const element of view.elements) {
          const given = element.tag === null && !isAlwaysTag(view, element) ? null : this.meant(element, carriers);
          if (!given) continue;
          if (isHanded(view, element)) {
            handed.add(element.node);
            continue;
          }
          elements.set(element.node, given);
          if (!this.asksParents) continue;
          // the nearest known element around it has to be its parent
          const parent = view.parentOf(element);
          if (parent?.tag) elements.set(parent.node, this.given(parent.node));
          else orphans.add(element.node);
        }
      }
    }
    return { asked: this.asked, never: this.never, elements, handed, idle, orphans, touched: this.touched, attributes: this.attributes };
  }

  private file(view: FileView): void {
    view.program.traverse({
      'MemberExpression|OptionalMemberExpression': (path: NodePath): void => {
        const { node } = path;
        const name = memberName(node);
        if (!name || !MEMBERS.test(name) || (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !t.isExpression(node.object)) return;
        if (name === 'style') return this.styleRead(view, path, node.object);
        if (name === 'getElementById' || name === 'elementFromPoint') {
          const { how, whole } = useOfMember(path);
          if (how !== 'call' || !t.isIdentifier(node.object, { name: 'document' }) || path.scope.hasBinding('document', true)) return;
          return name === 'getElementById' ? this.byId(whole) : this.atPoint(view, whole);
        }
        const kinds = elementKinds(view, node.object, path, name === 'matches' ? 'closest' : name);
        if (!kinds) return;
        const { how, whole } = useOfMember(path);
        // what a handler reads of its own element stands beside it, and a card knows a press on a control inside it
        if (ownAttribute(view, path) || (how === 'call' && asksForControl(view, whole))) return;
        if (name === 'dataset') this.data(view, path, node.object);
        else if (name === 'classList') this.wears(path);
        else if (name === 'disabled') {
          if (how !== 'read') return;
          this.attributes.add('disabled');
          this.asked.set(whole.node, { ask: 'isDisabled', about: null, value: null });
        } else if (how !== 'call') return;
        else if (isAsking(name)) this.selector(view, whole, name);
        else if (name === 'click') this.press(view, whole, node.object, kinds);
        else if (READS.test(name)) this.attribute(view, whole, node.object, name, kinds.some((kind) => kind.startsWith('SVG')));
      },
    });
  }

  private selector(view: FileView, whole: NodePath, name: string): void {
    const selectors = selectorsOf(view, whole);
    const parts = selectors?.map(partsOf);
    if (!selectors?.length || !parts?.every((one) => one !== null)) return;
    if (parts.every((one) => one.never)) {
      const own = name === 'matches' && selectors.every((one) => one === ':hover') ? touchedAround(whole) : null;
      if (!own) return void this.never.add(whole.node);
      this.touched.add(own);
      return void this.asked.set(whole.node, { ask: 'isTouched', about: null, value: null });
    }
    for (const one of parts) {
      for (const tag of one.tags) this.tags.add(tag);
      for (const c of one.classes) this.classes.add(c);
      for (const a of one.attributes) this.attributes.add(a);
      this.asksParents ||= one.parents;
    }
    const [about] = (whole.node as t.CallExpression).arguments;
    if (!t.isExpression(about)) return;
    this.selectors.add(about);
    this.asked.set(whole.node, { ask: name === 'querySelector' ? 'query' : name === 'querySelectorAll' ? 'queryAll' : name === 'closest' ? 'closest' : 'matches', about, value: null });
  }

  /** `el.classList.contains('row')` asks what `el.matches('.row')` does. */
  private wears(holder: NodePath): void {
    const { parentPath } = holder;
    if (!parentPath || holder.key !== 'object' || memberName(parentPath.node) !== 'contains') return;
    const { how, whole } = useOfMember(parentPath);
    const [given] = how === 'call' ? (whole.node as t.CallExpression).arguments : [];
    const name = t.isExpression(given) ? bare(given) : null;
    if (!t.isStringLiteral(name) || !/^-?[_a-z][\w-]*$/i.test(name.value)) return;
    this.classes.add(name.value);
    this.asked.set(whole.node, { ask: 'matches', about: t.stringLiteral(`.${name.value}`), value: null });
  }

  /** `document.getElementById(id)`: what has an id in these files. One that only the page around the app has is not asked for. */
  private byId(whole: NodePath): void {
    const [about] = (whole.node as t.CallExpression).arguments;
    if (!t.isExpression(about)) return;
    const wanted = bare(about);
    const hasIt = (element: SourceElement): boolean => {
      const id = attributeOf(element.node, 'id');
      const given = id ? bare(valueOfAttribute(id)) : null;
      return !!given && (!t.isStringLiteral(wanted) || !t.isStringLiteral(given) || given.value === wanted.value);
    };
    const elements = [...this.conversion.files.values()].flatMap((file) => viewOf(file).elements);
    // a component hands the id on with the rest of what it is given
    if (!elements.some((e) => (e.tag === null ? hasIt(e) && elements.some((one) => one.tag !== null && hasSpread(one.node)) : hasIt(e)))) return;
    this.attributes.add('id');
    this.asked.set(whole.node, { ask: 'byId', about, value: null });
  }

  /** `document.elementFromPoint(x, y)?.closest('[data-day]')`: of the elements that are looked for, the one the finger is on. By itself it is any element, and those nobody looks for remember nothing. */
  private atPoint(view: FileView, whole: NodePath): void {
    const [x, y] = (whole.node as t.CallExpression).arguments;
    let up = whole.parentPath;
    while (up?.isTSAsExpression() || up?.isTSNonNullExpression() || up?.isParenthesizedExpression()) up = up.parentPath;
    if (!t.isExpression(x) || !t.isExpression(y) || !up || !/^(?:closest|matches)$/.test(memberName(up.node) ?? '')) return;
    this.asked.set(whole.node, { ask: 'atPoint', about: x, value: y });
    view.ctx.report('native-node', 'info', 'Where two of the elements this looks for lie over each other, the one further down in the markup is found.', whole.node);
  }

  private press(view: FileView, whole: NodePath, of: t.Expression, kinds: readonly string[]): void {
    const holds = behind(view, of, whole);
    const own = elementOf(view, of, whole);
    // a button or a field with a ref of its own has a click() already
    if (!holds.asked && kinds.every((kind) => /^HTML(?:Button|Input|TextArea|Select)Element$/.test(kind))) return;
    if (!holds.complete && !own) return;
    for (const element of holds.elements) this.used.add(element.node);
    for (const element of view.elements) if (own && element.node.openingElement.start === own.start) this.used.add(element.node);
    this.asked.set(whole.node, { ask: 'click', about: null, value: null });
  }

  private attribute(view: FileView, whole: NodePath, of: t.Expression, name: string, isShape: boolean): void {
    const [about, value] = (whole.node as t.CallExpression).arguments;
    const attribute = t.isExpression(about) && t.isStringLiteral(bare(about)) ? (bare(about) as t.StringLiteral).value.toLowerCase() : null;
    if (attribute === null || !t.isExpression(about) || attribute === 'style') return;
    if (name === 'getAttribute' || name === 'hasAttribute') {
      this.attributes.add(attribute);
      if (isShape) this.shapeReads.set(whole.node, attribute);
      return void this.asked.set(whole.node, { ask: name === 'getAttribute' ? 'readAttribute' : 'has', about, value: null });
    }
    if (isShape) this.drawn.add(attribute);
    if (!this.canWrite(view, whole, of, attribute) || (name === 'setAttribute' && !t.isExpression(value))) return;
    if (name !== 'toggleAttribute' && !isStatement(whole)) return;
    this.asked.set(whole.node, { ask: name === 'setAttribute' ? 'writeAttribute' : name === 'removeAttribute' ? 'removeAttribute' : 'toggleAttribute', about, value: t.isExpression(value) ? value : null });
  }

  /** `el.dataset.id`, `el.dataset.open = 'yes'`, `delete el.dataset.open` */
  private data(view: FileView, holder: NodePath, of: t.Expression): void {
    const { parentPath } = holder;
    const name = parentPath && holder.key === 'object' ? memberName(parentPath.node) : null;
    if (!parentPath || name === null) return;
    const { how, whole } = useOfMember(parentPath);
    if (how === 'call') return;
    if (how === 'read') {
      this.attributes.add(dataName(name));
      return void this.asked.set(whole.node, { ask: 'readData', about: t.stringLiteral(name), value: null });
    }
    if (!isStatement(whole) || !this.canWrite(view, whole, of, dataName(name))) return;
    if (whole.isUnaryExpression()) this.asked.set(whole.node, { ask: 'removeAttribute', about: t.stringLiteral(dataName(name)), value: null });
    else if (whole.isAssignmentExpression({ operator: '=' })) this.asked.set(whole.node, { ask: 'writeData', about: t.stringLiteral(name), value: whole.node.right });
  }

  /** `el.style.getPropertyValue('--shown')` of an element whose component gives it the variable, and which no code writes. */
  private styleRead(view: FileView, holder: NodePath, of: t.Expression): void {
    const { parentPath } = holder;
    if (!parentPath || holder.key !== 'object' || memberName(parentPath.node) !== 'getPropertyValue') return;
    const { how, whole } = useOfMember(parentPath);
    const [about] = how === 'call' ? (whole.node as t.CallExpression).arguments : [];
    const name = t.isExpression(about) ? bare(about) : null;
    if (!t.isStringLiteral(name) || !name.value.startsWith('--')) return;
    if ([...this.conversion.files.values()].some(({ code }) => new RegExp(`setProperty\\(\\s*['"\`]${name.value}['"\`]`).test(code))) return;
    const holds = behind(view, of, whole);
    const asked = holds.questions.map((one) => foundBy(view, one));
    if (!holds.complete || !asked.every((one) => one !== null)) return;
    const elements = [...new Set([...holds.elements, ...asked.flat()])];
    const given = elements.map((element) => saidInStyle(element.node, name.value));
    if (!elements.length || !given.every((one) => one !== null)) return;
    for (const [i, { node }] of elements.entries()) {
      const value = given[i];
      if (value) this.styles.set(node, (this.styles.get(node) ?? new Map<string, t.Expression>()).set(name.value, value));
      this.used.add(node);
    }
    this.asked.set(whole.node, { ask: 'readStyle', about: t.stringLiteral(name.value), value: null });
  }

  /** Whether an attribute is only read back by code: one that a style looks at has to change what is on the screen. */
  private canWrite(view: FileView, whole: NodePath, of: t.Expression, attribute: string): boolean {
    if (!/^data-|^tabindex$/.test(attribute) || isStyled(this.conversion, attribute)) return false;
    const holds = behind(view, of, whole);
    const own = elementOf(view, of, whole);
    if (!holds.complete && !own) return false;
    this.written.set(whole.node, { attribute, elements: [...holds.elements, ...view.elements.filter((e) => own && e.node.openingElement.start === own.start)].map((e) => e.node) });
    return true;
  }

  /** Where the class names that are asked for stand besides the elements themselves: they can reach one that takes its classes from there. */
  private carriers(): { classes: boolean; attributes: boolean } {
    let classes = false;
    let attributes = false;
    if (!this.classes.size && !this.attributes.size) return { classes, attributes };
    for (const file of this.conversion.files.values()) {
      const view = viewOf(file);
      view.program.traverse({
        'StringLiteral|TemplateElement': (path: NodePath): void => {
          const { node } = path;
          const text = t.isStringLiteral(node) ? node.value : t.isTemplateElement(node) ? (node.value.cooked ?? '') : '';
          if (path.findParent((p) => this.selectors.has(p.node)) || this.selectors.has(node)) return;
          if (path.key === 'key' && path.parentPath?.isObjectProperty()) attributes ||= this.attributes.has(text.toLowerCase());
          if (classes || ![...this.classes].some((c) => hasClass(text, c))) return;
          const at = path.findParent((p) => p.isJSXAttribute());
          const element = at?.isJSXAttribute() && /^class(?:Name)?$/.test(attributeName(at.node)) ? view.element(at.parentPath.parent) : null;
          if (!element || element.tag === null) classes = true;
        },
        JSXAttribute: (path) => {
          if (view.element(path.parentPath.parent)?.tag === null && attributeName(path.node) !== 'className') attributes ||= this.attributes.has(domName(attributeName(path.node)));
        },
      });
    }
    return { classes, attributes };
  }

  /** What an element has to remember, when a question can mean it. */
  private meant({ node, tag }: SourceElement, carriers: { classes: boolean; attributes: boolean }): t.JSXAttribute[] | null {
    const given = this.given(node);
    const named = given.some((a) => domName(attributeName(a)) !== 'class');
    const classes = given.find((a) => domName(attributeName(a)) === 'class');
    const isOne = this.used.has(node) || this.tags.has(tag ?? '') || named || (!!classes && this.canHave(classes, carriers.classes)) || (hasSpread(node) && (carriers.attributes || carriers.classes));
    return isOne ? given : null;
  }

  /** Its attributes that some question asks for. */
  private given(node: t.JSXElement): t.JSXAttribute[] {
    const styles = [...(this.styles.get(node) ?? [])].map(([name, value]) => t.jsxAttribute(t.jsxIdentifier(`style:${name}`), t.jsxExpressionContainer(t.cloneNode(value))));
    return [...styles, ...node.openingElement.attributes.filter((a): a is t.JSXAttribute => {
      if (!t.isJSXAttribute(a)) return false;
      const name = domName(attributeName(a));
      return name === 'class' ? this.classes.size > 0 : this.attributes.has(name);
    })];
  }

  private canHave(classes: t.JSXAttribute, elsewhere: boolean): boolean {
    let can = false;
    t.traverseFast(valueOfAttribute(classes), (n) => {
      const text = t.isStringLiteral(n) ? n.value : t.isTemplateElement(n) ? (n.value.cooked ?? '') : null;
      if (text !== null) can ||= [...this.classes].some((c) => hasClass(text, c));
      else if (elsewhere && (t.isIdentifier(n) || t.isMemberExpression(n))) can = true;
    });
    return can;
  }
}

/** What a `style` says for a name, or could: the last word on it is a spread's when that comes after. Null when it says nothing. */
function saidInStyle(node: t.JSXElement, name: string): t.Expression | null {
  const attribute = attributeOf(node, 'style');
  const style = attribute ? bare(valueOfAttribute(attribute)) : null;
  if (!t.isObjectExpression(style)) return null;
  for (const [i, p] of [...style.properties].entries()) {
    if (!t.isObjectProperty(p) || p.computed || !t.isStringLiteral(p.key, { value: name }) || !t.isExpression(p.value)) continue;
    const later = style.properties.slice(i + 1).filter((one) => t.isSpreadElement(one));
    if (!later.length) return p.value;
    const all = t.objectExpression([t.objectProperty(t.stringLiteral(name), t.cloneNode(p.value)), ...later.map((one) => t.cloneNode(one))]);
    return t.memberExpression(t.tsAsExpression(all, t.tsAnyKeyword()), t.stringLiteral(name), true);
  }
  return null;
}

/** Whether a text of class names has one, which may have a part that is only known when it runs. */
function hasClass(text: string, name: string): boolean {
  if (!name.includes(HOLE)) return text.split(/\s+/).includes(name);
  const [start = ''] = name.split(HOLE);
  return start === '' || text.includes(start);
}

/** Elements that the component around them reads or takes over: a part put around them would come between. */
function isHanded(view: FileView, { path, tag }: SourceElement): boolean {
  if (/^(?:option|optgroup|stop|linearGradient|radialGradient|defs|clipPath|mask|pattern|filter)$/.test(tag ?? '')) return true;
  let at: NodePath | null = path.parentPath;
  while (at && (at.isJSXExpressionContainer() || at.isConditionalExpression() || at.isLogicalExpression() || at.isParenthesizedExpression())) at = at.parentPath;
  if (at?.isCallExpression()) return memberName(at.node.callee) === 'cloneElement' || t.isIdentifier(at.node.callee, { name: 'cloneElement' });
  const isGiven = !!at?.isJSXAttribute() || (!!at?.isJSXElement() && !!attributeOf(at.node, 'asChild'));
  const around = at?.isJSXAttribute() ? at.parentPath.parent : at?.node;
  const component = around ? view.element(around) : null;
  if (!isGiven || !component || component.tag !== null) return false;
  // the output's own parts put what they add on the element inside (lib-part.tsx)
  const isOurs = !!view.ctx.elements.get(component.node.openingElement.start ?? -1)?.host || !view.packageOf(component.name.split('.')[0] ?? '', component.scope);
  return !isOurs;
}

/** The element whose handler asks its own element for `:hover`, when it is told of fingers that come and go: a finger is on it in between. */
function touchedAround(path: NodePath): t.JSXElement | null {
  const { node } = path;
  const of = t.isCallExpression(node) || t.isOptionalCallExpression(node) ? objectOf(node.callee) : null;
  if (!of || memberName(of) !== 'currentTarget') return null;
  const handler = path.findParent((p) => p.isJSXAttribute());
  const element = handler?.parentPath?.parent;
  if (!t.isJSXElement(element)) return null;
  return [/^on(?:Mouse|Pointer)(?:Enter|Over)$/, /^on(?:Mouse|Pointer)(?:Leave|Out)$/].every((way) => element.openingElement.attributes.some((a) => t.isJSXAttribute(a) && way.test(attributeName(a)))) ? element : null;
}

/** A phone shows no focus ring, so nothing is lost with `:focus-visible`. A finger enters and leaves, though: `:hover` is asked in earnest. */
function sayNever(view: FileView, node: t.Node): void {
  const text = view.ctx.code.slice(node.start ?? 0, node.end ?? 0);
  if (/:focus-visible/.test(text) && !/:hover/.test(text)) return;
  view.ctx.report('native-hover', 'warning', 'A phone has no hover: `:hover` is never so here, not even while a finger is on the element and its enter handler has run. Keep what the enter and leave handlers say in a ref, and ask that.', node);
}

/** What `{...props}` can say of the attributes that are asked for: `{ onFocus: …, id }` says its `id`, and its handlers are nothing to remember. */
function spreadOf(value: t.Expression, conversion: NativeConversion): t.SpreadElement[] {
  const asked = questionsOf(conversion).attributes;
  const left = (one: t.Expression): t.Expression | null => {
    const node = bare(one);
    if (t.isConditionalExpression(node)) {
      const [yes, no] = [left(node.consequent), left(node.alternate)];
      return yes || no ? t.conditionalExpression(t.cloneNode(node.test), yes ?? t.objectExpression([]), no ?? t.objectExpression([])) : null;
    }
    if (t.isLogicalExpression(node, { operator: '&&' })) {
      const right = left(node.right);
      return right && t.logicalExpression('&&', t.cloneNode(node.left), right);
    }
    if (!t.isObjectExpression(node)) return t.cloneNode(node);
    const properties = node.properties.flatMap((p): t.ObjectExpression['properties'] => {
      if (t.isSpreadElement(p)) return spreadOf(p.argument, conversion);
      const key = p.computed ? null : t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
      return key === null || asked.has(domName(key)) || domName(key) === 'class' ? [t.cloneNode(p)] : [];
    });
    return properties.length ? t.objectExpression(properties) : null;
  };
  const kept = left(value);
  return kept ? [t.spreadElement(kept)] : [];
}

/** Takes over the questions of a file that can be answered, and has the elements they mean remember what they are. */
export function takeQuestions(view: FileView): void {
  const { ctx } = view;
  const { asked, never, elements, handed, idle, orphans } = questionsOf(ctx.conversion);
  for (const write of ctx.writes) {
    if (write.takenBy !== null) continue;
    if (never.has(write.node)) sayNever(view, write.node);
    if (never.has(write.node) || write.name === 'isContentEditable') write.takenBy = 'elements';
    else if (idle.has(write.node)) {
      ctx.report('native-node', 'info', `${write.name ? `The attribute ${write.name}` : 'This attribute'} is not written: no style and no code of these files looks at it.`, write.node);
      write.takenBy = 'elements';
    }
    else if (asked.has(write.node)) {
      // `el.querySelector('li')?.click()` is one question, which is answered when both halves are
      const inside = questionsIn(write.node);
      const none = inside.find((n) => never.has(n));
      if (none) {
        sayNever(view, none);
        write.takenBy = 'elements';
      }
      else if (inside.every((n) => asked.has(n))) write.takenBy = 'known';
    }
  }
  for (const element of view.elements) {
    if (handed.has(element.node)) {
      ctx.report('native-node', 'error', `Code that looks for this <${element.tag}> does not find it on a phone, as the component around it takes it over: give it a ref.`, element.node);
      continue;
    }
    const given = elements.get(element.node);
    if (!given) continue;
    if (orphans.has(element.node)) ctx.report('native-node', 'info', 'Code finds elements by their parent (`ul > li`). The parent of this one is in another component: any element around it that fits counts for it.', element.node);
    // in the order they stand in: the last one counts
    const attributes = element.node.openingElement.attributes.flatMap((a): (t.SpreadElement | [string, t.Expression])[] =>
      t.isJSXSpreadAttribute(a) ? spreadOf(a.argument, view.ctx.conversion) : given.includes(a) ? [[attributeName(a), t.cloneNode(valueOfAttribute(a))]] : []);
    const { attributes: written } = element.node.openingElement;
    // what its style says, which is no attribute of its own
    for (const a of given) if (!written.includes(a)) attributes.push([attributeName(a), t.cloneNode(valueOfAttribute(a))]);
    const props = new Map<string, t.Expression>([['tag', element.tag === null ? t.identifier(element.name) : t.stringLiteral(element.tag)]]);
    if (attributes.length) props.set('attributes', object(attributes));
    ctx.plan(element.node).wraps.push({ by: 'elements', name: 'Known', from: 'helper:element-known', props });
  }
}

/** The questions as calls of the helper: `closest(event.target, 'button')`. */
export function applyQuestions(view: FileView): void {
  const { ctx } = view;
  const { asked } = questionsOf(ctx.conversion);
  const isTaken = new Set<t.Node>(ctx.writes.filter((w) => w.takenBy === 'known').map((w) => w.node));
  const isLeft = new Set<t.Node>(ctx.writes.filter((w) => w.takenBy !== 'known').map((w) => w.node));
  for (const { node, takenBy } of ctx.writes) if (takenBy !== null && takenBy !== 'elements') for (const inner of questionsIn(node)) isTaken.add(inner);
  if (!asked.size) return;
  const isTyped = /\.tsx?$/.test(ctx.file);
  view.program.traverse({
    exit(path) {
      const question = asked.get(path.node);
      // a press is one of a button's own too, which is no question of the list
      if (!question || (!isTaken.has(path.node) && (!/^(?:click|byId|atPoint|isTouched)$/.test(question.ask) || isLeft.has(path.node)))) return;
      const of = elementAsked(path.node);
      if (!of) return;
      const name = (piece: string): string => ctx.helper(piece === 'isTouched' ? 'element-pointer' : 'element-known', piece);
      const { ask, about, value } = question;
      if (ask === 'byId' || ask === 'atPoint') path.replaceWith(call(name(ask), about, value));
      else if (ask === 'has') path.replaceWith(t.binaryExpression('!==', call(name('readAttribute'), of, about), t.nullLiteral()));
      else if (ask === 'removeAttribute') path.replaceWith(call(name('writeAttribute'), of, about, t.nullLiteral()));
      else {
        const made = call(name(ask), of, about, value);
        if (isTyped && /^(?:closest|query|queryAll)$/.test(ask)) made.typeParameters = typeAsked(path.node, about);
        path.replaceWith(made);
      }
      path.skip();
    },
  });
}

/** The element a question is for, as it stands in the tree by now: `el.closest('li')` of `el.closest('li').dataset.id`. */
function elementAsked(node: t.Node): t.Expression | null {
  if (t.isCallExpression(node) || t.isOptionalCallExpression(node)) {
    const of = objectOf(node.callee);
    return of && /^(?:classList|style)$/.test(memberName(of) ?? '') ? objectOf(of) : of;
  }
  const member = t.isAssignmentExpression(node) ? node.left : t.isUnaryExpression(node) ? node.argument : node;
  const holder = objectOf(member);
  return holder && memberName(holder) === 'dataset' ? objectOf(holder) : holder;
}

/** The questions whose answer another one is asked of: `el.closest('li')` in `el.closest('li').dataset.id`. */
export function questionsIn(node: t.Node): t.Node[] {
  const within: t.Node[] = [];
  let at: t.Node | null = t.isAssignmentExpression(node) ? node.left : t.isUnaryExpression(node) ? node.argument : node;
  for (at = under(at); at; at = under(at)) {
    const name = t.isCallExpression(at) || t.isOptionalCallExpression(at) ? memberName(at.callee) : null;
    if (name !== null && MEMBERS.test(name)) within.push(at);
  }
  return within;
}

/** What a member or a call is one of: `a.b` of `a.b.c` and of `a.b()`. */
const under = (node: t.Node): t.Node | null => (t.isCallExpression(node) || t.isOptionalCallExpression(node) ? objectOf(node.callee) : objectOf(node));

/** The type of the element that is looked for: `querySelector<HTMLInputElement>(…)`, `querySelector('input')`. */
function typeAsked(node: t.Node, selector: t.Expression | null): t.TSTypeParameterInstantiation | null {
  const given = t.isCallExpression(node) || t.isOptionalCallExpression(node) ? node.typeParameters : null;
  if (t.isTSTypeParameterInstantiation(given)) return t.cloneNode(given);
  const kind = t.isStringLiteral(selector) ? kindOfTag(selector.value) : 'HTMLElement';
  return kind === 'HTMLElement' ? null : t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(kind))]);
}
