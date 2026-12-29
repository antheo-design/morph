import type { Around } from './sheet.js';
import { splitOutside } from './selector.js';
import { parseValue } from './value.js';
import { only, quantity, sum } from './quantity.js';
import { all, any, not, type Formula, type Side } from '../world.js';

/** Media, container and supports queries as formulas. What a phone never is (a printer, a mouse) is decided at once. */

/** Lengths in a query are in the browser's own font size, whatever the page sets. */
const MEASURES = { em: sum('px', 16), rem: 16 };

export function formulaOf({ kind, query }: Around): Formula {
  if (kind === 'supports') return supports(query);
  if (kind === 'media') return any(...splitOutside(query, ',').map((q) => condition(q, null)));
  // `@container sidebar (width >= 20rem)`
  const [, name = '', rest = ''] = /^([\w-]+(?=\s*\())?\s*([\s\S]*)$/.exec(query.replace(/^(?:not|and|or)\b/, ' $&')) ?? [];
  return condition(rest || query, name && !/^(?:not|and|or|style|scroll-state)$/.test(name) ? name : '');
}

/**
 * What nothing here does on a phone, so that the fallback of the author holds: animations that follow the scroll, places
 * tied to another element, the browser's own list of a select; and the two tests that find old engines by what they are.
 */
const MISSING = /^(?:(?:animation|scroll|view)-timeline|animation-range|timeline-scope|anchor-name|position-(?:anchor|area|try)|view-transition-name|-webkit-hyphens|-moz-orient)\b|:\s*base-select\b/i;

/** `@supports`: a value a rule asks for is taken as one that is known, unless it is among those. */
function supports(text: string): boolean {
  const query = text.trim();
  const or = splitWord(query, 'or');
  if (or.length > 1) return or.some(supports);
  const and = splitWord(query, 'and');
  if (and.length > 1) return and.every(supports);
  const negated = /^not\b\s*([\s\S]+)$/i.exec(query);
  if (negated) return !supports(negated[1] ?? '');
  if (query.startsWith('(') && wholeBracket(query)) return supports(query.slice(1, -1));
  return !MISSING.test(query);
}

/** One query. `container` names the box it asks about; null is the window. */
function condition(text: string, container: string | null): Formula {
  let query = text.trim();
  while (/^\(/.test(query) && wholeBracket(query) && /^\(\s*(?:\(|not\b)/.test(query)) query = query.slice(1, -1).trim();
  const or = splitWord(query, 'or');
  if (or.length > 1) return any(...or.map((q) => condition(q, container)));
  const and = splitWord(query, 'and');
  if (and.length > 1) return all(...and.map((q) => condition(q, container)));
  const negated = /^not\s+([\s\S]+)$/i.exec(query);
  if (negated) return not(condition(negated[1] ?? '', container));
  const media = /^(?:only\s+)?(\w+)$/i.exec(query);
  if (media) return /^(?:all|screen)$/i.test(media[1] ?? '');
  if (query.startsWith('(') && wholeBracket(query)) return feature(query.slice(1, -1).trim(), container);
  return false;
}

/** Whether the bracket that opens the text also ends it. */
function wholeBracket(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) === '(') depth++;
    else if (text.charAt(i) === ')' && --depth === 0) return i === text.length - 1;
  }
  return false;
}

/** Splits at a word outside brackets. */
function splitWord(text: string, at: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && text.slice(i, i + at.length + 2).toLowerCase() === ` ${at} `) {
      out.push(text.slice(start, i).trim());
      start = i + at.length + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

function feature(text: string, container: string | null): Formula {
  const [, name = '', value] = /^([\w-]+)\s*(?::\s*([\s\S]+))?$/.exec(text) ?? [];
  const range = value === undefined ? ranged(text, container) : null;
  if (range !== null) return range;
  const says = value?.trim().toLowerCase();
  const limit = /^(min|max)-(?:device-)?(width|height|inline-size|block-size)$/.exec(name);
  if (limit && value !== undefined) {
    const points = length(value);
    if (points === null) return false;
    const side = sideOf(limit[2] ?? '');
    // `max-width: 767px` includes 767
    return limit[1] === 'min' ? least(side, points, container) : not(least(side, points + 0.02, container));
  }
  switch (name) {
    case 'prefers-color-scheme':
      return says === 'dark' ? { kind: 'dark', key: 'dark' } : says === 'light' ? not({ kind: 'dark', key: 'dark' }) : true;
    case 'prefers-reduced-motion':
      return says === 'no-preference' ? not({ kind: 'still', key: 'still' }) : { kind: 'still', key: 'still' };
    case 'orientation':
      return says === 'portrait' ? { kind: 'portrait', key: 'portrait' } : not({ kind: 'portrait', key: 'portrait' });
    case 'hover':
    case 'any-hover':
      return says === 'none';
    case 'pointer':
    case 'any-pointer':
      return says === undefined || says === 'coarse';
    case 'scripting':
      return says === 'enabled' || says === undefined;
    case 'color':
      return true;
    // every phone is sharper than one dot for a point
    case 'min-resolution':
    case '-webkit-min-device-pixel-ratio':
    case 'min-device-pixel-ratio':
      return true;
    default:
      return false;
  }
}

/** `width >= 40rem`, `40rem <= width < 64rem` */
function ranged(text: string, container: string | null): Formula | null {
  const pieces = text.split(/\s*(<=|>=|<|>|=)\s*/);
  const at = pieces.findIndex((p) => /^(?:width|height|inline-size|block-size|aspect-ratio)$/.test(p.trim()));
  if (at === -1 || pieces.length < 3) return null;
  const side = sideOf(pieces[at]?.trim() ?? '');
  const limit = (operator: string | undefined, value: string | undefined, turned: boolean): Formula => {
    if (operator === undefined || value === undefined) return true;
    const points = length(value);
    if (points === null) return false;
    const means = turned ? ({ '<': '>', '<=': '>=', '>': '<', '>=': '<=', '=': '=' }[operator] ?? '=') : operator;
    if (means === '>=') return least(side, points, container);
    if (means === '<') return not(least(side, points, container));
    if (means === '>') return least(side, points + 0.02, container);
    if (means === '<=') return not(least(side, points + 0.02, container));
    return all(least(side, points, container), not(least(side, points + 0.02, container)));
  };
  return all(limit(pieces[at - 1], pieces[at - 2], true), limit(pieces[at + 1], pieces[at + 2], false));
}

const sideOf = (name: string): Side => (/height|block/.test(name) ? 'height' : 'width');
const least = (side: Side, points: number, of: string | null): Formula => (points <= 0 ? true : { kind: 'least', key: `${side} ${points} ${of ?? ''}${of === null ? '' : '@'}`, side, points, of });
const length = (value: string): number | null => only(quantity(parseValue(value)[0], MEASURES), 'px');
