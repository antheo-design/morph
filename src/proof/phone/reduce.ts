import * as t from '@babel/types';
import type { At, FormAttr, FormComponent, FormEvent, FormMotion, FormNode } from '../../form/types.js';
import { asMarkup } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { walkCode, walkNode } from '../../form/walk.js';
import { eachMarkup, inside } from './press.js';
import { DRAGGED_OVER, FIELD_PROPS, FINGER, HOVER, HOVER_MOTION, KEPT_TAGS, KEYS, PART_PROPS, SPOKEN } from './parts.js';

/** What was left out of the comparison, by what it is: each becomes a sentence of the report. */
export interface LeftOut {
  /** attributes of the page that a phone has no word for */
  attributes: Set<string>;
  hover: boolean;
  /** keys on parts that are no text field */
  keys: boolean;
  /** files dragged in from outside */
  drop: boolean;
  /** the phone's files have elements that are dragged, so what is dropped on another one is compared */
  drags: boolean;
  /** `data-…` and variables of the style that code writes to an element */
  written: Set<string>;
  /** `setPointerCapture`: a finger stays with the part it went down on by itself */
  capture: boolean;
  /** drawings whose paint comes from a class on the page */
  paint: boolean;
  /** a space beside a box, which a phone has as a gap of their line */
  spaces: boolean;
  /** the page's file asks whether there is a window, for a server */
  server: boolean;
  /** components that run as the page's own code in a web view */
  web: Set<string>;
  /** packages that parts of Morph stand in for */
  libraries: Set<string>;
}

export const nothingLeft = (): LeftOut => ({ attributes: new Set(), written: new Set(), hover: false, keys: false, drop: false, drags: false, capture: false, paint: false, spaces: false, server: false, web: new Set(), libraries: new Set() });

export type ElementNode = Extract<FormNode, { kind: 'element' }>;
export type ComponentNode = Extract<FormNode, { kind: 'component' }>;

/** An element of either side before it is known whether it means anything. */
export interface Rough {
  /** a tag that stays, or null for a box */
  tag: string | null;
  role: t.Expression | string | null;
  attrs: FormAttr[];
  events: FormEvent[];
  ref: t.Expression | null;
  motion: FormMotion | null;
  children: FormNode[];
  at: At;
}

/** Every part that is no field, no picture and no component goes by this name, and is told apart by its role. */
export const PART = 'part';

/**
 * One element as both sides can say it. A box that has no role a phone speaks, no state, no handler, no ref and no
 * animation says nothing: its content stands in its place.
 */
export function part(rough: Rough, left: LeftOut): FormNode {
  const { tag, at, children } = rough;
  const field = tag !== null;
  const attrs: FormAttr[] = [];
  /** by the place an attribute had, the place it has now, so that an event keeps its place among the spreads */
  const place: number[] = [];
  let role = rough.role;
  for (const a of rough.attrs) {
    place.push(attrs.length);
    if (a.name === 'role') role = t.isStringLiteral(a.value as t.Node) ? (a.value as t.StringLiteral).value : a.value === true ? null : a.value;
    else if (a.name === '...' || a.name.startsWith('$') || PART_PROPS.has(a.name) || (field && FIELD_PROPS.has(a.name)) || (left.drags && a.name === 'draggable')) attrs.push(isOff(a) ? { ...a, value: t.identifier('undefined') } : FLAGS.has(a.name) && a.value !== true ? { ...a, value: flag(a.value) } : a);
    else left.attributes.add(a.name);
  }
  place.push(attrs.length);
  if (typeof role === 'string' && !field && !SPOKEN.has(role)) {
    // a role the tag has by itself was never written, so nothing is lost with it
    if (rough.attrs.some((a) => a.name === 'role')) left.attributes.add(`role="${role}"`);
  } else if (role !== null && !field) {
    attrs.unshift({ name: 'role', value: typeof role === 'string' ? t.stringLiteral(role) : role, at });
    place.forEach((n, i) => (place[i] = n + 1));
  }
  const events = heard(rough.events, field, left).map((e) => ({ ...e, after: place[e.after ?? 0] ?? 0 }));
  const motion = withoutHover(rough.motion, left);
  const says = attrs.some((a) => !a.name.startsWith('$') && !t.isIdentifier(a.value as t.Node, { name: 'undefined' }));
  // a box with nothing in it is seen for itself: a dot, a line, the filled part of a bar
  if (!field && !says && !events.length && !rough.ref && !motion && children.length) return { kind: 'group', children, at };
  return { kind: 'element', tag: tag ?? PART, attrs, events, ref: rough.ref, motion, children, at };
}

/** The events that happen on a phone, by the one name each has there. */
export function heard(events: readonly FormEvent[], field: boolean, left: LeftOut): FormEvent[] {
  return events.flatMap((e): FormEvent[] => {
    const why = HOVER.has(e.name) ? 'hover' : !field && KEYS.has(e.name) ? 'keys' : !left.drags && DRAGGED_OVER.has(e.name) ? 'drop' : null;
    if (why) left[why] = true;
    return why ? [] : [{ ...e, name: FINGER[e.name] ?? e.name, passive: false }];
  });
}

/** What a screen reader says only when it is on: "false" and nothing are one thing to it. `aria-checked="false"` is said, so that one stays. */
const FLAGS: ReadonlySet<string> = new Set(['aria-disabled', 'aria-busy']);

/** The value of such a flag with every way of saying no written as nothing, on each side of a condition. */
function flag(value: t.Expression): t.Expression {
  const nothing = (): t.Expression => ({ ...t.identifier('undefined'), loc: value.loc });
  if (t.isStringLiteral(value)) return value.value === 'false' ? nothing() : value;
  if (t.isBooleanLiteral(value)) return value.value ? { ...t.stringLiteral('true'), loc: value.loc } : nothing();
  if (t.isConditionalExpression(value)) return { ...value, consequent: flag(value.consequent), alternate: flag(value.alternate) };
  // `busy || undefined`
  if (t.isLogicalExpression(value) && value.operator !== '&&' && (t.isIdentifier(value.right, { name: 'undefined' }) || t.isNullLiteral(value.right))) return flag(value.left);
  if (t.isTemplateLiteral(value) || t.isNullLiteral(value) || t.isIdentifier(value, { name: 'undefined' })) return value;
  return t.conditionalExpression(t.logicalExpression('&&', value, t.binaryExpression('!==', copy(value), t.stringLiteral('false'))), t.stringLiteral('true'), nothing());
}

/** `aria-hidden={false}`, `disabled={false}`: the same as not saying it. */
const isOff = (a: FormAttr): boolean => (a.name === 'aria-hidden' || a.name === 'disabled' || a.name === 'draggable') && (t.isBooleanLiteral(a.value as t.Node, { value: false }) || t.isStringLiteral(a.value as t.Node, { value: 'false' }));

export function withoutHover(motion: FormMotion | null, left: LeftOut): FormMotion | null {
  if (!motion) return null;
  const props = motion.props.filter((p) => !HOVER_MOTION.has(p.name));
  left.hover ||= props.length < motion.props.length;
  return props.length ? { props } : null;
}

/**
 * Puts another node in the place of each node of a view, from the inside out. A box that says nothing has its content
 * put among its neighbours, so that two files with other boxes around the same content come to the same list.
 */
export function eachNode(node: FormNode, change: (n: FormNode) => FormNode): FormNode {
  const list = (nodes: FormNode[]): FormNode[] =>
    nodes.flatMap((n) => {
      const made = eachNode(n, change);
      return made.kind === 'group' && !made.locals?.length ? made.children : [made];
    });
  const inner = ((): FormNode => {
    switch (node.kind) {
      case 'when':
        return { ...node, branches: node.branches.map((b) => ({ ...b, children: list(b.children) })) };
      case 'component':
        return { ...node, slots: node.slots.map((s) => ({ ...s, children: list(s.children) })) };
      case 'slot':
        return { ...node, fallback: list(node.fallback) };
      default:
        return 'children' in node ? { ...node, children: list(node.children) } : node;
    }
  })();
  return change(inner);
}

/** Markup that code holds (`$markup`) is reduced like the rest of the view. */
export function reduceComponent(own: FormComponent, change: (n: FormNode) => FormNode): FormComponent {
  const made: FormComponent = { ...copy({ ...own, names: undefined }), names: new Map(own.names) };
  const inCode = {
    enter(n: t.Node): void {
      const nodes = asMarkup(n);
      if (nodes) n.extra = { ...n.extra, markup: nodes.map((m) => eachNode(m, change)) };
    },
  };
  for (const s of made.steps) for (const value of Object.values(s)) for (const code of Array.isArray(value) ? value : [value]) if (code && typeof code === 'object' && 'type' in code) walkCode(code as t.Node, inCode);
  walkNode(made.view, inCode);
  made.view = eachNode(made.view, change);
  return made;
}

export const keepsTag = (tag: string): string | null => (KEPT_TAGS.has(tag) ? tag : null);

/** Takes the white space beside each box out of a list, and says whether there was any. */
export function withoutSpaces(list: FormNode[], isBox: (n: FormNode | undefined, side: 'start' | 'end') => boolean, [first, last]: readonly [RegExp, RegExp] = [/^[ \t\n\r]+/, /[ \t\n\r]+$/]): boolean {
  let found = false;
  const kept = list.flatMap((n, i): FormNode[] => {
    if (n.kind !== 'text') return [n];
    let { value } = n;
    if (isBox(list[i - 1], 'end')) value = value.replace(first, '');
    if (isBox(list[i + 1], 'start')) value = value.replace(last, '');
    found ||= value !== n.value;
    return value ? [{ ...n, value }] : [];
  });
  list.splice(0, list.length, ...kept);
  return found;
}

/**
 * The same for either side once it is reduced: words beside a button or a field, which stand in a Text of their own on a phone.
 * A line break that is left by now is one that shows.
 */
export function besideParts(own: FormComponent): FormComponent {
  const isPart = (n: FormNode | undefined): boolean => n?.kind === 'element' && (n.tag === PART ? n.attrs.some((a) => a.name === 'role' && t.isStringLiteral(a.value as t.Node, { value: 'button' })) : KEPT_TAGS.has(n.tag));
  eachMarkup(own, (n) => {
    if (n.kind === 'element' && n.tag === 'textarea') return;
    const isEnd = isPart(n) && n.kind === 'element' && n.tag === PART;
    for (const list of inside(n)) withoutSpaces(list, (one) => (one ? isPart(one) : isEnd), [/^[ \t]+/, /[ \t]+$/]);
  });
  return own;
}
