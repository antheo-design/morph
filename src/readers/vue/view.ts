import type { AttributeNode, DirectiveNode, ElementNode, InterpolationNode, TemplateChildNode, TextNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { copy } from '../../form/rename.js';
import type { FormNode, FormStep } from '../../form/types.js';
import { placeIn, type Code, type Rewriting } from './code.js';
import { elementNode } from './element.js';
import { openList } from './lists.js';
import { NODE, TAG, type Markup } from './markup.js';
import { anew } from '../../form/live/branches.js';
import type { Meaning } from '../../form/live/meaning.js';
import type { Exposed } from './reach.js';
import type { Report } from './report.js';
import type { OwnHelpers } from './own-uses.js';
import { only, type Shape, type Shapes } from '../../form/live/shapes.js';
import { componentNode, slotNode } from './component-node.js';
import { keepFirst } from './still.js';
import { id, standsAt, wrappersOf } from '../../form/live/tree.js';
import { unwrap } from '../../form/scope.js';

/** What a tag in a template stands for. */
export type Tag =
  /** `file`: the `.vue` file it is, when that was handed in */
  | { is: 'component'; name: string; file: string | null; from: string | null; imported: string }
  /** an element an animation library draws: `<motion.div>` */
  | { is: 'motion'; tag: string }
  | { is: 'presence' }
  /** draws its content and nothing else */
  | { is: 'content' }
  /** a value of the component that holds a component */
  | { is: 'value'; name: string; picks: t.Expression }
  /** a component of Vue's own: Teleport, Transition, KeepAlive, Suspense. `name` is Vue's name for it. */
  | { is: 'vue'; name: string }
  | { is: 'unknown' };

/** What the view needs to know of the component it belongs to. */
export interface Owner {
  report: Report;
  /** the text of the whole file */
  source: string;
  markup: Markup;
  code: Code;
  shapes: Shapes;
  /** the names the form of this component uses */
  taken: ReadonlySet<string>;
  tag(name: string): Tag;
  /** the name of the gathered attributes; asking for it says that the component uses them */
  attrs(): string;
  /** the same name without asking for it; null while nothing uses them */
  readonly attrsName: string | null;
  /** whether the gathered attributes can hold this one (`class`, `style`, `onClick`), or it is a prop of its own */
  attrsMayHold(name: string): boolean;
  /** the prop a slot is, said once for each place that shows it */
  slot(name: string, args: string[], at: AttributeNode | DirectiveNode | ElementNode): string;
  /** whether the component gives values to its own slot somewhere, so that it is called wherever it is shown */
  givesValues(slot: string): boolean;
  /** the prop a slot of this name is, for a slot given to a component drawn by a call */
  slotName(slot: string): string;
  /** the ref an element with `ref="name"` fills; null when nothing in the script reads it */
  ref(name: string, inList: boolean, at: AttributeNode): t.Expression | null;
  /** what an element with `:ref="menu.trigger"` fills, a ref kept in an object; null when the code gives no ref */
  refIn(node: t.Expression, around: Around, at: DirectiveNode): t.Expression | null;
  /** whether a name of the component can change while it is on the page */
  changes(name: string): boolean;
  /** what the form calls a component of Vue's own; asking puts its import in the form */
  ofVue(name: string): string;
  /** adds a step the view needs (a value kept from the first render) */
  step(step: FormStep): void;
  /** reads something inside which a name made by the reader stands, so that no local in there takes the same one */
  holding<T>(name: string, read: () => T): T;
  /** a name nothing in the component uses yet */
  fresh(base: string): string;
  /** a key for one branch of a condition, which nothing else has */
  branchKey(): string;
  /** what the component of a `.vue` file takes, when the file is there */
  child(file: string): ChildFacts | null;
  /** whether a directive is Morph's own for the layout and drag of Framer Motion */
  isMotion(directive: string): boolean;
  /** what a directive of Morph's own says of a form field, in React's word for it; null for any other directive */
  ofField(directive: string): 'controlled' | 'defaultValue' | 'defaultChecked' | null;
  /** Morph's own functions in the file */
  own: OwnHelpers;
}

export interface ChildFacts {
  /** by the names they have in the Vue file; `textIsOn`: an empty text is `true` for it; `ignores`: a function whose result the component does not look at */
  props: ReadonlyMap<string, { boolean: boolean; textIsOn: boolean; ignores: boolean }>;
  /** whether a type of a package declares more of them, whose names are not known here */
  open: boolean;
  /** by the names they have in the Vue file, with whether the component gives values to one */
  slots: ReadonlyMap<string, boolean>;
  exposed: Exposed | null;
}

/** What is declared around a point of the template. */
export interface Around {
  locals: ReadonlyMap<string, Meaning>;
  /** kinds of the locals, by their names in the form */
  shapes: ReadonlyMap<string, Shape>;
  /** inside a `v-for`, or under a condition: a value cannot be kept for the whole component there */
  inList: boolean;
}

export const TOP: Around = { locals: new Map(), shapes: new Map(), inList: false };

export type El = ElementNode;
type Prop = AttributeNode | DirectiveNode;

export const isElement = (n: TemplateChildNode): n is El => n.type === (NODE.element as number);
export const isText = (n: TemplateChildNode): n is TextNode => n.type === (NODE.text as number);
const isComment = (n: TemplateChildNode): boolean => n.type === (NODE.comment as number);
const isBlank = (n: TemplateChildNode): boolean => isText(n) && !n.content.trim();
export const isDirective = (p: Prop): p is DirectiveNode => p.type === (NODE.directive as number);

export function directive(el: El, name: string): DirectiveNode | null {
  return el.props.find((p): p is DirectiveNode => isDirective(p) && p.name === name) ?? null;
}

/** An attribute by name, written plainly or bound with a fixed name (`key="a"`, `:key="a"`). */
export function attribute(el: El, name: string): Prop | null {
  return el.props.find((p) => (isDirective(p) ? p.name === 'bind' && p.arg !== undefined && 'isStatic' in p.arg && p.arg.isStatic && p.arg.content === name : p.name === name)) ?? null;
}

export function how(around: Around, more: Partial<Rewriting> = {}): Rewriting {
  return { world: 'template', locals: around.locals, ...more };
}

/** The code of a directive or `{{ }}` as the form writes it; null when it has none or did not parse. */
export function expressionOf(node: DirectiveNode | InterpolationNode, around: Around, o: Owner): t.Expression | null {
  const written = o.markup.written(node);
  return written?.is === 'expression' ? o.code.rewrite(copy(written.node), how(around)) : null;
}

/** The value of an attribute written either way. */
export function valueOf(p: Prop, around: Around, o: Owner): t.Expression | null {
  o.report.took(p);
  if (isDirective(p)) return expressionOf(p, around, o);
  return t.stringLiteral(p.value?.content ?? '');
}

/** Reads a list of sibling nodes. Chains of `v-if`, `v-else-if` and `v-else` become one node. */
export function viewOf(nodes: TemplateChildNode[], around: Around, o: Owner): FormNode[] {
  const out: FormNode[] = [];
  let i = 0;
  while (i < nodes.length) {
    const n = nodes[i]!;
    i++;
    if (isComment(n)) {
      commentSpace(nodes, i - 1, o);
      continue;
    }
    if (isText(n)) {
      const last = out.at(-1);
      // two texts meet where a comment stood: in a built page they are one, with one space between them
      if (last?.kind === 'text') {
        o.report.took(n);
        last.value = `${last.value}${n.content}`.replace(/[\t\r\n\f ]+/g, ' ');
      } else out.push({ kind: 'text', value: n.content, at: o.report.at(n) });
      continue;
    }
    if (n.type === (NODE.interpolation as number)) {
      out.push(...shown(n as InterpolationNode, around, o));
      continue;
    }
    if (!isElement(n)) continue;
    const condition = directive(n, 'if');
    if (!condition) {
      const stray = directive(n, 'else') ?? directive(n, 'else-if');
      if (stray) o.report.loseAll('vue-else-alone', 'This v-else has no v-if right before it, which Vue does not compile.', stray);
      else out.push(...elementView(n, around, o));
      continue;
    }
    const branches: Extract<FormNode, { kind: 'when' }>['branches'] = [];
    // branches with keys of their own are told apart by these, and Vue keeps what has the same one
    const keyed = new Set<FormNode>();
    let el: El = n;
    let test: DirectiveNode | null = condition;
    for (;;) {
      if (test) o.report.took(test);
      const inner = { ...around, inList: true };
      branches.push({ test: test && test.name !== 'else' ? (expressionOf(test, around, o) ?? t.booleanLiteral(false)) : null, children: elementView(el, inner, o) });
      if (hasKey(el)) branches.at(-1)!.children.forEach((x) => keyed.add(x));
      if (test?.name === 'else') break;
      // Vue looks past comments and blank text for the next branch, and drops them when it finds one
      let j = i;
      while (j < nodes.length && (isComment(nodes[j]!) || isBlank(nodes[j]!))) j++;
      const next = nodes[j];
      test = next && isElement(next) ? (directive(next, 'else-if') ?? directive(next, 'else')) : null;
      if (!test) break;
      nodes.slice(i, j).forEach((skipped) => o.report.took(skipped));
      el = next as El;
      i = j + 1;
    }
    out.push({ kind: 'when', branches: anew(branches, () => o.branchKey(), (x) => keyed.has(x)), at: o.report.at(n) });
  }
  return out;
}

/** Whether a branch has a key of its own: on its element, or on the one element a `<template>` stands around. */
function hasKey(el: El): boolean {
  if (attribute(el, 'key')) return true;
  const inner = el.tagType === (TAG.template as number) ? el.children.filter((c) => !isComment(c) && !isBlank(c)) : [];
  return inner.length === 1 && isElement(inner[0]!) && attribute(inner[0], 'key') !== null;
}

/**
 * Between two elements on one line a comment decides whether there is a space: Vue keeps comments while developing and
 * drops the space beside them, and has neither comment nor rule in a built page.
 */
function commentSpace(nodes: TemplateChildNode[], index: number, o: Owner): void {
  let from = index;
  while (from > 0 && isComment(nodes[from - 1]!)) from--;
  if (from !== index) return;
  let to = index;
  while (to + 1 < nodes.length && isComment(nodes[to + 1]!)) to++;
  const before = nodes[from - 1];
  const after = nodes[to + 1];
  if (!before || !after || !isElement(before) || !isElement(after)) return;
  const between = o.source.slice(before.loc.end.offset, after.loc.start.offset).replace(/<!--[^]*?-->/g, '');
  if (between && !between.includes('\n')) o.report.lose('vue-comment-space', 'Whether a space is shown here depends on the comment: Vue keeps the space in a built page and drops it while developing. Put the comment on a line of its own.', nodes[index]!);
}

/** `{{ value }}`. A string or a number shows alike everywhere; for anything else the form names Vue's own rule. */
function shown(n: InterpolationNode, around: Around, o: Owner): FormNode[] {
  const written = o.markup.written(n);
  if (written?.is !== 'expression') return [];
  const [asText] = o.own.given(written.node, 'slotText') ?? [];
  const text = asText && o.code.meaning(asText, how(around));
  if (text?.is === 'slot') {
    o.own.tookCall(written.node);
    o.code.tookChain(asText!);
    o.code.read(text, asText!);
    return [{ kind: 'slot', name: text.prop, args: [], fallback: [], at: o.report.at(n) }];
  }
  const meant = o.code.meaning(written.node, how(around));
  // a ref inside a plain object is not seen through, but what is shown is still its value
  const value = meant?.is === 'ref' ? o.code.read(placeIn(meant), written.node)! : o.code.rewrite(copy(written.node), how(around));
  if (meant?.is === 'ref') o.code.tookChain(written.node);
  return [textValue(value, around, o, n)];
}

export function textValue(value: t.Expression, around: Around, o: Owner, at: Parameters<Report['at']>[0]): FormNode {
  const bare = unwrap(value);
  if (t.isStringLiteral(bare)) {
    // `{{ ' ' }}`, `{{ 'Save' }}`: a text written as code
    o.report.took(...wrappersOf(value), bare);
    return { kind: 'text', value: bare.value, at: o.report.at(at) };
  }
  const plain = only(o.shapes.of(value, around.shapes), 'string', 'number', 'nothing');
  return { kind: 'value', expr: plain ? value : standsAt(neutral('text', value), value), at: o.report.at(at) };
}

/** One element with the directives that stand around it: the list first, then what keeps it, then its key. */
function elementView(el: El, around: Around, o: Owner): FormNode[] {
  const list = directive(el, 'for');
  if (list) return listView(el, list, around, o);
  return keyedView(el, around, o, attribute(el, 'key'));
}

function keyedView(el: El, around: Around, o: Owner, key: Prop | null): FormNode[] {
  const nodes = kept(el, around, o);
  if (!key) return nodes;
  const value = valueOf(key, around, o);
  return value ? [{ kind: 'keyed', key: value, children: nodes, at: o.report.at(key) }] : nodes;
}

/** `v-once` and `v-memo`: markup that does not follow the state it reads. */
function kept(el: El, around: Around, o: Owner): FormNode[] {
  const once = directive(el, 'once');
  const memo = directive(el, 'memo');
  const nodes = plainView(el, around, o);
  if (once) {
    o.report.took(once);
    return keepFirst(nodes, null, around, once, o);
  }
  if (memo) {
    o.report.took(memo);
    const deps = expressionOf(memo, around, o);
    return keepFirst(nodes, deps, around, memo, o);
  }
  return nodes;
}

function plainView(el: El, around: Around, o: Owner): FormNode[] {
  switch (el.tagType) {
    case TAG.template as number: {
      // `<template v-if>`, `<template v-for>`: no element of its own
      o.report.took(el);
      for (const p of el.props) {
        const structural = isDirective(p) ? ['if', 'else-if', 'else', 'for', 'once', 'memo'].includes(p.name) || p === attribute(el, 'key') : p.name === 'key';
        if (!structural) o.report.loseAll('vue-template-attribute', 'Vue ignores this on a <template> that only groups; take it away or put it on an element.', p);
      }
      return viewOf(el.children, around, o);
    }
    case TAG.slot as number:
      return [slotNode(el, around, o)];
    case TAG.component as number:
      return componentNode(el, around, o);
    default:
      return [elementNode(el, el.tag, false, around, o)];
  }
}

function listView(el: El, list: DirectiveNode, around: Around, o: Owner): FormNode[] {
  o.report.took(list);
  const written = o.markup.written(list);
  if (written?.is !== 'for') return [];
  const { from, item, index, inner } = openList(written, around, o, list);
  const key = attribute(el, 'key');
  const children = kept(el, inner, o);
  // rows without a key are told apart by their place, also when what stands in one has a key of its own: that one is only
  // compared with what stood in the same place. A form without a key would say that the row goes by the key inside it.
  const place = !key && children.some(goesByKey) ? (index ?? o.fresh('index')) : null;
  return [{ kind: 'each', list: from, item, index: place ?? index, key: key ? valueOf(key, inner, o) : place === null ? null : id(place), locals: [], children, at: o.report.at(el) }];
}

/** Whether a row shows something that has a key, with nothing of its own around it. */
function goesByKey(n: FormNode): boolean {
  if (n.kind === 'keyed') return true;
  if (n.kind === 'group') return n.children.some(goesByKey);
  return n.kind === 'when' && n.branches.some((b) => b.children.some(goesByKey));
}
