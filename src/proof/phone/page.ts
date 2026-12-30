import * as t from '@babel/types';
import type { FormAttr, FormComponent, FormEvent, FormNode, FormUnit } from '../../form/types.js';
import { BLOCKS } from '../edges.js';
import { knownPackage } from '../libraries.js';
import { ROLES } from './parts.js';
import { alwaysStops, eachMarkup, functionOf, inside, pressesReach, withoutPointerCare } from './press.js';
import { besideParts, heard, keepsTag, type LeftOut, part, reduceComponent, withoutHover, withoutSpaces } from './reduce.js';

/** The page's own objects an app listens on; on a phone one source of events stands for them. */
export const SOURCES: ReadonlySet<string> = new Set(['window', 'document', 'globalThis']);

/** What only says how a component looks, whichever side writes it. */
export const isLook = (prop: string): boolean => /^(class|style)$|(^c|C)lassName$|[a-z]Style$/.test(prop);
/** The same for an icon, and what it is to a screen reader that never meets it. */
const LOOKS_OF_ICON: ReadonlySet<string> = new Set(['size', 'color', 'width', 'height', 'fill', 'stroke', 'strokeWidth', 'absoluteStrokeWidth', 'aria-hidden', 'focusable']);

/** A component written by another file or a package, without what only says how it looks. */
export function withoutLook(node: Extract<FormNode, { kind: 'component' }>, icon: boolean, more?: ReadonlySet<string>): FormNode {
  const isOnlyLook = (name: string): boolean => isLook(name) || (icon && LOOKS_OF_ICON.has(name)) || !!more?.has(name);
  if (!node.props.some((p) => isOnlyLook(p.name))) return node;
  const place = [0];
  for (const p of node.props) place.push(place.at(-1)! + (isOnlyLook(p.name) ? 0 : 1));
  const moved = <T extends { after?: number }>(e: T): T => (e.after === undefined ? e : { ...e, after: place[e.after] ?? 0 });
  return { ...node, props: node.props.filter((p) => !isOnlyLook(p.name)), events: node.events.map(moved), slots: node.slots.map(moved), ...(node.motion ? { motion: { props: node.motion.props.map(moved) } } : {}) };
}

/** The tags of a drawing. */
export const DRAWN = /^(svg|g|path|circle|ellipse|line|polyline|polygon|rect|text|tspan|defs|linearGradient|radialGradient|stop|clipPath|mask|use|symbol|image|pattern|marker|foreignObject|textPath|filter|fe[A-Z]\w*)$/;

/** A React file as a phone could show it. */
export function pageSide(unit: FormUnit, left: LeftOut): FormUnit {
  const icon = (name: string): boolean => {
    const i = unit.imports.find((x) => x.local === name.split('.')[0]);
    return i !== undefined && knownPackage(i.from, i.imported)?.family === 'lucide';
  };
  const change = (node: FormNode): FormNode => {
    if (node.kind === 'component') return withoutLook(node, icon(node.name) || node.picks !== null);
    if (node.kind === 'portal') return { kind: 'group', children: node.children, at: node.at };
    if (node.kind !== 'element') return node;
    if (node.tag === 'br') return { kind: 'text', value: '\n', at: node.at };
    if (DRAWN.test(node.tag)) return drawing(node, left);
    const hasAddress = node.attrs.some((a) => a.name === 'href');
    const role = node.tag === 'a' || node.tag === 'area' ? (hasAddress ? 'link' : null) : (ROLES[node.tag] ?? null);
    const { attrs, events } = withPlaces(node.attrs, node.events, (a) => attribute(a, left));
    const written = attrs.findLast((a) => a.name === 'role')?.value ?? role;
    const live = LIVE[t.isStringLiteral(written as t.Node) ? (written as t.StringLiteral).value : String(written)];
    if (live && !attrs.some((a) => a.name === 'aria-live')) attrs.push({ name: 'aria-live', value: t.stringLiteral(live), at: node.at });
    return part({ ...node, tag: keepsTag(node.tag), role, attrs, events }, left);
  };
  for (const c of unit.components) {
    pressed(c, left);
    labelled(c);
    named(c);
    lines(c);
    besideBoxes(c, left);
  }
  return { ...unit, imports: unit.imports.filter((i) => !/\.(?:css|scss|sass|less)$/.test(i.from)), components: unit.components.map((c) => besideParts(reduceComponent(c, change))) };
}

/** Roles whose changes are read out without being asked (WAI-ARIA 1.2, 6.6): a phone has to be told so. */
const LIVE: Readonly<Record<string, string>> = { status: 'polite', log: 'polite', alert: 'assertive' };

/** Changes each attribute into none, one or several, and keeps every event at its place among them. */
export function withPlaces(attrs: readonly FormAttr[], events: readonly FormEvent[], change: (a: FormAttr) => FormAttr[]): { attrs: FormAttr[]; events: FormEvent[] } {
  const made: FormAttr[] = [];
  const place: number[] = [];
  for (const a of attrs) {
    place.push(made.length);
    made.push(...change(a));
  }
  place.push(made.length);
  return { attrs: made, events: events.map((e) => ({ ...e, after: place[e.after ?? 0] ?? 0 })) };
}

/** The attribute that says a field has its name from a label, on the page's side; `NAMED` on the phone's, that it has one. */
export const LABELLED = '$labelled';
export const NAMED = '$named';

/** `<label htmlFor="mail">Mail</label>` and a field inside a label: on a page that is the name a screen reader says. */
function labelled(own: FormComponent): void {
  const fors = new Set<string>();
  const of = (n: Extract<FormNode, { kind: 'element' }>, name: string): t.Node | null => {
    const v = n.attrs.find((a) => a.name === name)?.value;
    return v && v !== true ? v : null;
  };
  eachMarkup(own, (n) => {
    const to = n.kind === 'element' && n.tag === 'label' ? of(n, 'for') : null;
    if (to) fors.add(keyOf(to));
  });
  const go = (n: FormNode, inLabel: boolean): void => {
    if (n.kind === 'element' && FIELDS.has(n.tag) && !(t.isStringLiteral(of(n, 'type')) && /^(hidden|submit|button|reset|image)$/.test((of(n, 'type') as t.StringLiteral).value))) {
      const id = of(n, 'id');
      if (inLabel || (id && fors.has(keyOf(id)))) n.attrs.push({ name: LABELLED, value: true, at: n.at });
    }
    for (const list of inside(n)) for (const x of list) go(x, inLabel || (n.kind === 'element' && n.tag === 'label'));
  };
  go(own.view, false);
}

/**
 * `aria-labelledby={id}` gives a part the words of another one as its name. A phone has the words themselves, so where
 * the other part stands in the same component they are put in its place.
 */
function named(own: FormComponent): void {
  const texts = new Map<string, t.Expression>();
  const id = (v: t.Node): string => (t.isStringLiteral(v) ? JSON.stringify(v.value) : keyOf(v));
  eachMarkup(own, (n) => {
    const at = n.kind === 'element' ? n.attrs.find((a) => a.name === 'id')?.value : null;
    const words = at && at !== true && n.kind === 'element' ? wordsOf(n.children) : null;
    if (at && at !== true && words) texts.set(id(at), words);
  });
  eachMarkup(own, (n) => {
    if (n.kind !== 'element' || FIELDS.has(n.tag)) return;
    for (const a of n.attrs) {
      const words = a.name === 'aria-labelledby' && a.value !== true ? texts.get(id(a.value)) : null;
      // where both are written a browser takes this one
      if (!words) continue;
      n.attrs = n.attrs.map((x) => (x.name === 'aria-label' ? { ...x, name: 'aria-description' } : x === a ? { ...x, name: 'aria-label', value: words } : x));
    }
  });
}

/** The words of an element as one value; null when something in it is no text. */
function wordsOf(children: readonly FormNode[]): t.Expression | null {
  const parts = children.map((n) => (n.kind === 'text' ? n.value : n.kind === 'value' ? n.expr : null));
  const [only] = parts;
  if (!parts.length || parts.some((p) => p === null)) return null;
  if (parts.length === 1) return typeof only === 'string' ? t.stringLiteral(only) : (only as t.Expression);
  const texts = [''];
  const codes: t.Expression[] = [];
  for (const p of parts) {
    if (typeof p === 'string') texts[texts.length - 1] += p;
    else {
      codes.push(p as t.Expression);
      texts.push('');
    }
  }
  return t.templateLiteral(texts.map((cooked, i) => t.templateElement({ raw: cooked.replace(/[\\`]|\$\{/g, '\\$&'), cooked }, i === texts.length - 1)), codes);
}

/** Two pieces of code with the same key are written the same. */
const keyOf = (v: t.Node): string => JSON.stringify(v, (k, x) => (/^(loc|start|end|extra|(leading|trailing|inner)?[cC]omments)$/.test(k) ? undefined : x));
const FIELDS: ReadonlySet<string> = new Set(['input', 'textarea', 'select']);

/** Works out which parts around a pressed one hear the press, then takes out what a phone does by itself. */
function pressed(own: FormComponent, left: LeftOut): void {
  const click = (n: FormNode): t.Expression | null => (n.kind === 'element' ? (n.events.find((e) => e.name === 'click' && !e.capture)?.handler ?? null) : null);
  const stopped = new Set<t.Node>();
  eachMarkup(own, (n) => {
    const handler = click(n);
    const fn = handler && alwaysStops(handler, own) ? functionOf(handler, own) : null;
    if (fn) stopped.add(fn);
  });
  pressesReach(own, { handler: click, hears: (n) => click(n) !== null, lets: (h) => !alwaysStops(h, own) });
  withoutPointerCare(own, stopped, left);
}

/**
 * A flex or grid container makes an item of each run of words in it, and an item does not show the white space at its
 * ends (CSS Text 3, 4.1.2). A phone's file writes such words in a Text of their own, without the space.
 */
function lines(own: FormComponent): void {
  eachMarkup(own, (n) => {
    if (n.kind !== 'element' || !laysOut(n)) return;
    n.children = ends(n.children);
  });
}

function laysOut(n: Extract<FormNode, { kind: 'element' }>): boolean {
  let found = false;
  for (const a of n.attrs) {
    if (a.value === true || (a.name !== 'class' && a.name !== 'style')) continue;
    const { name } = a;
    t.traverseFast(a.value, (x) => {
      const text = t.isStringLiteral(x) ? x.value : t.isTemplateElement(x) ? (x.value.cooked ?? '') : '';
      // `md:flex` only holds at some widths
      found ||= name === 'class' ? /(^|\s)(inline-)?(flex|grid)(\s|$)/.test(text) : /^(inline-)?(flex|grid)$/.test(text);
    });
  }
  return found;
}

/**
 * White space beside a block is not there at all (CSS Text 3, 4.1.2), and beside a button or a field it is only how far the
 * two stand apart. No phone has words outside of a Text, so its file says that with a gap, which is a look like any other.
 */
function besideBoxes(own: FormComponent, left: LeftOut): void {
  eachMarkup(own, (n) => {
    if (n.kind === 'element' && keepsSpaces(n)) return;
    // the ends of a block are ends of a line as well
    const isEnd = n.kind === 'element' && isBox(n, 'start') && !FIELDS.has(n.tag);
    for (const list of inside(n)) left.spaces = withoutSpaces(list, (one, side) => (one ? isBox(one, side) : isEnd)) || left.spaces;
  });
}

/** Whether what stands at this side of a node is a box in every case in which it shows. */
function isBox(n: FormNode | undefined, side: 'start' | 'end'): boolean {
  if (!n) return false;
  if (n.kind === 'element') return (BLOCKS.has(n.tag) && !hasClass(n, /(^|[\s:])(inline|contents)(?=\s|$)/)) || FIELDS.has(n.tag) || /^(img|video|audio|canvas|iframe|hr)$/.test(n.tag) || hasClass(n, /(^|\s)(block|inline-block|(inline-)?(flex|grid))(?=\s|$)/);
  const ways = n.kind === 'when' ? n.branches.map((b) => b.children).filter((c) => c.length) : n.kind === 'group' || n.kind === 'keyed' || n.kind === 'each' ? [n.children] : [];
  return ways.length > 0 && ways.every((way) => isBox(side === 'start' ? way[0] : way.at(-1), side));
}

/** `inline-block`, `inline-flex` and `block` make a box of any tag. */
const hasClass = (n: Extract<FormNode, { kind: 'element' }>, name: RegExp): boolean => n.attrs.some((a) => a.name === 'class' && t.isStringLiteral(a.value as t.Node) && name.test((a.value as t.StringLiteral).value));

/** Where white space is text like any other. */
function keepsSpaces(n: Extract<FormNode, { kind: 'element' }>): boolean {
  if (n.tag === 'pre' || n.tag === 'textarea') return true;
  let found = false;
  for (const a of n.attrs) if (a.value !== true && (a.name === 'class' || a.name === 'style')) t.traverseFast(a.value, (x) => void (found ||= /whitespace-(pre|break)|^(pre|pre-wrap|pre-line|break-spaces)$/.test(t.isStringLiteral(x) ? x.value : t.isTemplateElement(x) ? (x.value.cooked ?? '') : '')));
  return found;
}

const isWords = (n: FormNode | undefined): boolean => n?.kind === 'text' || n?.kind === 'value';

/** What stands in a row, each run of words without the white space at its ends. */
export function ends(children: FormNode[]): FormNode[] {
  return children.flatMap((n, i): FormNode[] => {
    if (n.kind !== 'text') {
      if (!isWords(n)) for (const list of n.kind === 'when' || n.kind === 'group' || n.kind === 'each' ? inside(n) : []) list.splice(0, list.length, ...ends(list));
      return [n];
    }
    let { value } = n;
    if (!isWords(children[i - 1])) value = value.trimStart();
    if (!isWords(children[i + 1])) value = value.trimEnd();
    return value ? [{ ...n, value }] : [];
  });
}

/** `data-late` is there for a class to ask about; what a phone shows for it is a look. */
const isMark = (attribute: string): boolean => attribute.startsWith('data-') && !attribute.startsWith('data-state');

/** `aria-current` says which one of a set is shown now. A phone has the word selected for it. */
function attribute(a: FormAttr, left: LeftOut): FormAttr[] {
  if (a.name === 'class' || a.name === 'style' || isMark(a.name)) return [];
  if (a.name === 'href') return [{ ...a, value: addressOf(a.value) }];
  // a phone has one word for what is on: a button that stays pressed is selected there
  if (a.name === 'aria-pressed') return [{ ...a, name: 'aria-selected' }];
  if (a.name !== 'aria-current') return [a];
  left.attributes.delete(a.name);
  return [{ ...a, name: 'aria-selected', value: a.value === true ? t.booleanLiteral(true) : isCurrent(a.value) }];
}

/** Any word but "false" says that it is the current one, on each side of a condition; a missing value says nothing. */
function isCurrent(value: t.Expression): t.Expression {
  if (t.isStringLiteral(value)) return t.booleanLiteral(value.value !== 'false');
  if (t.isBooleanLiteral(value) || t.isNullLiteral(value) || t.isIdentifier(value, { name: 'undefined' })) return value;
  if (t.isConditionalExpression(value)) return { ...value, consequent: isCurrent(value.consequent), alternate: isCurrent(value.alternate) };
  return t.conditionalExpression(value, t.booleanLiteral(true), t.booleanLiteral(false));
}

/** `#caf%C3%A9` is the place with the id `caf\u00e9`, however it is written. */
export function addressOf(value: FormAttr['value']): FormAttr['value'] {
  if (value === true || !t.isStringLiteral(value) || !value.value.startsWith('#')) return value;
  try {
    return { ...value, value: decodeURIComponent(value.value) };
  } catch {
    return value;
  }
}

/** Drawings are the same words on both sides; what they look like by a class is not compared. */
export function drawing(node: Extract<FormNode, { kind: 'element' }>, left: LeftOut): FormNode {
  const leaves = node.tag === 'svg' ? /^(class|style|xmlns|aria-hidden|focusable|role|width|height|color)$/ : /^(class|style|aria-hidden)$/;
  const { attrs, events } = withPlaces(node.attrs, node.events, (a) => (leaves.test(a.name) || isMark(a.name) ? [] : [a]));
  return { ...node, attrs, events: heard(events, false, left), motion: withoutHover(node.motion, left) };
}
