import * as t from '@babel/types';
import { parseValue, type Part } from '../css/value.js';
import type { Look } from '../engine.js';
import { BOX, DEFAULTS, type NativeProperty } from '../native/box.js';
import { isOfElement, lossOf, saysNothing } from '../native/lost.js';
import type { Loss } from '../native/reading.js';
import { sourcesOf } from '../native/sources.js';
import { TEXT, TEXT_DEFAULTS } from '../native/text.js';
import type { InlineItem } from '../read/inline.js';
import type { LookElement } from '../read/tree.js';

/*
 * A style that goes to an element nobody can see from where it is written: what a component of the project is given, and
 * what a function returns.
 */

const ANYWAY: Readonly<Record<string, string>> = { ...DEFAULTS, ...TEXT_DEFAULTS };

/**
 * Each property as far as the style says it, for it wins over what the element says that gets it. What a phone does
 * anyway is said too, but only where the source writes it: `padding: 0` takes the padding of a card away.
 */
export const HANDED: ReadonlyMap<string, NativeProperty> = new Map([...BOX, ...TEXT].map(([name, property]): [string, NativeProperty] => {
  const isDirection = name === 'flexDirection';
  const sources = isDirection ? [...sourcesOf(name), 'display'] : sourcesOf(name);
  return [
    name,
    (r) => {
      // `display: block` over a row puts things under each other
      const value = property(r) ?? (isDirection && /^(?:block|inline-block|flow-root|list-item)$/.test(r.word('display')) ? 'column' : undefined);
      if (!r.at.inline || value === undefined) return undefined;
      return JSON.stringify(value) !== ANYWAY[name] || sources.some((css) => r.winner(css)?.applied.origin === 'inline') ? value : undefined;
    },
  ];
}));

/** What of a style can be handed on, and why the rest cannot. `isOurs`: a component of the project may get it, whose elements hand variables of CSS on (see vars.ts). */
export function handedOn(items: readonly InlineItem[], isOurs = true): { inline: InlineItem[]; losses: Loss[]; assumed: ReadonlySet<string> } {
  const losses: Loss[] = [];
  const sets = items.filter((item) => item.kind === 'set');
  const hasSize = sets.some(({ name, value }) => (name === 'font-size' || name === 'font') && !value.some(usesEm));
  const inline = items.filter((item) => {
    if (item.kind !== 'set') return true;
    const { name, value } = item;
    const lose = (why: string): false => {
      if (!losses.some((l) => l.written === name && l.why === why)) losses.push({ property: name, written: name, why, severity: 'warning', line: item.node.loc?.start.line ?? 0 });
      return false;
    };
    if (name.startsWith('--')) return isOurs ? false : lose('a variable of CSS does not reach a component of a package on a phone: hand the value over as a prop of its own');
    const isSize = name === 'font-size' || name === 'font';
    if (value.some(usesEm) && (isSize || !hasSize)) return lose('it is a share of the size of the text it is put on, which cannot be seen from here: write it in px or rem, or say fontSize beside it');
    if (name === 'line-height' && !hasSize && value.some((part) => part.type === 'number' && (part.unit === '' || part.unit === '%') && part.value !== 0)) return lose('it is a share of the size of the text it is put on, which cannot be seen from here: write it in px or rem, or say fontSize beside it');
    return true;
  });
  const { more, assumed } = assumptions(inline);
  return { inline: [...more, ...inline], losses, assumed };
}

const PLACE = /^(?:top|right|bottom|left|inset.*)$/;

/**
 * What the element is taken to say itself, because the style makes no sense without it: `top` counts only on a box that
 * is placed, and the width of a border only with its style. What is assumed is not written.
 */
function assumptions(inline: readonly InlineItem[]): { more: InlineItem[]; assumed: ReadonlySet<string> } {
  const said = new Set(inline.flatMap((item) => (item.kind === 'set' ? [item.name] : [])));
  const has = (name: RegExp): boolean => [...said].some((one) => name.test(one));
  const more: InlineItem[] = [];
  const assumed = new Set<string>();
  const assume = (css: string, value: string, native: string): void => {
    more.push({ kind: 'set', name: css, value: parseValue(value), when: true, node: t.stringLiteral(value) });
    assumed.add(native);
  };
  // a share and points together (`calc(75% + 4px)`) are for a box that is out of the flow: its margins move nothing else
  const isSum = inline.some((item) => item.kind === 'set' && PLACE.test(item.name) && item.value.some((part) => part.type === 'call' && usesShare(part)));
  if (has(PLACE) && !said.has('position')) assume('position', isSum ? 'absolute' : 'relative', 'position');
  if (has(/^border-(?:.+-)?width$/) && !has(/^border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?$|^border-.*style$/)) assume('border-style', 'solid', 'borderStyle');
  return { more, assumed };
}

const usesShare = (part: Part): boolean => ((part.type === 'number' || part.type === 'code') && part.unit === '%') || (part.type === 'call' && part.args.some(usesShare));
const usesEm = (part: Part): boolean => (part.type === 'number' ? /^(?:em|ch|ex)$/.test(part.unit) : part.type === 'call' && part.args.some(usesEm));

/** What a phone has no style for, and what only the element itself can be told. */
export function notHandedOn(look: Look, element: LookElement): Loss[] {
  const said = new Set<string>();
  return [...look.cascade.properties(element)].flatMap((property): Loss[] => {
    const own = look.cascade.applied(element, property).filter(({ origin, value }) => origin === 'inline' && !saysNothing(property, value));
    const [first] = own;
    if (!first) return [];
    const at = { property, written: first.written, line: first.line };
    const lost = lossOf(property);
    if (lost) return [{ ...at, ...lost }];
    // `transition` is five properties and one thing to know
    if (!isOfElement(property, first.value) || said.has(at.written)) return [];
    said.add(at.written);
    return [{ ...at, property: at.written, severity: 'warning', why: 'on a phone it is no style that can be handed on: write it on the element itself' }];
  });
}
