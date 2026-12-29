import { CssSelector, TmplAstElement } from '@angular/compiler';
import * as t from '@babel/types';
import { keyOf } from '../../form/live/tree.js';
import { unwrap } from '../../form/scope.js';
import type { Expressions } from './expressions.js';
import type { Lines } from './nodes.js';
import { parseTemplateAt, textOf, type AngularClass } from './parse.js';

/**
 * The element Angular puts around every component. In the form it is one of two things. With `display: contents` as all its
 * decorator says of it, it has no box, and the component is what its template draws: the form leaves the element out and
 * says so. With anything else it is an element of the page like any other, the root of the component, with what the
 * decorator puts on it.
 */
export function isBoxless({ meta }: Pick<AngularClass, 'meta'>): boolean {
  const host = meta.get('host');
  const [only, more] = t.isObjectExpression(host) ? host.properties : [];
  return !more && t.isObjectProperty(only) && keyOf(only) === 'style' && t.isExpression(only.value) && /^\s*display:\s*contents;?\s*$/.test(textOf(unwrap(only.value)) ?? '');
}

/** What a selector finds: one tag, and the attributes that have to stand on it. */
export function selected(selector: string | null): { tag: string; attributes: string[] } | null {
  if (selector === null) return { tag: 'ng-component', attributes: [] };
  const [only, more] = CssSelector.parse(selector);
  if (!only || more || !only.element || only.classNames.length || only.notSelectors.length) return null;
  return { tag: only.element, attributes: only.attrs.filter((_, i) => i % 2 === 0) };
}

/**
 * What `host` of the decorator puts on that element, as Angular reads a tag: `{ class: 'box', '(click)': 'open()' }` is
 * `<x class="box" (click)="open()">`. The tag is written over the object, so that each piece keeps its place in the file.
 * Null where the object holds something that is no plain text.
 */
export function hostElement(lines: Lines, object: t.ObjectExpression | null, at: t.Node, expressions: Expressions): TmplAstElement | null {
  const from = object ? object.start! - TAG.length + 1 : at.start!;
  const to = object ? object.end! : from + TAG.length + 1;
  const text = [...' '.repeat(to - from)];
  const write = (at: number, piece: string): void => [...piece].forEach((c, i) => (text[at - from + i] = c));
  write(from, TAG);
  for (const p of object?.properties ?? []) {
    const key = t.isObjectProperty(p) ? keyOf(p) : null;
    if (!t.isObjectProperty(p) || key === null || !t.isExpression(p.value)) return null;
    const value = unwrap(p.value);
    if (textOf(value) === null) return null;
    const inner = lines.code.slice(value.start! + 1, value.end! - 1);
    const quote = ['"', "'"].find((q) => !inner.replace(/\\[\s\S]/g, '').includes(q));
    if (!quote) return null;
    write(p.key.start! + (t.isStringLiteral(p.key) ? 1 : 0), key);
    write(value.start! - 1, '=');
    write(value.start!, quote + inner + quote);
  }
  write(to - 1, '>');
  const { template, errors } = parseTemplateAt(lines, { start: from, end: to, escaped: true }, false, expressions, lines.code.slice(0, from) + text.join(''));
  const [made] = template.nodes;
  return !errors.length && made instanceof TmplAstElement ? made : null;
}

/** An element without an end, so that nothing has to close it. */
const TAG = '<br ';
