import type { FormSource } from '../../../src/form/types.js';
import { CannotPlay } from './code.js';
import { classes } from './world.js';

/**
 * What each framework puts on the page for an attribute, written from its documentation and nothing in `src/proof`, so a
 * mistake there is not repeated here. `null` is an attribute that is not there.
 */
const BOOLEAN = new Set('allowfullscreen async autofocus autoplay checked controls default defer disabled formnovalidate hidden inert loop multiple muted nomodule novalidate open playsinline readonly required reversed selected'.split(' '));
/** React writes these with the words true and false, as it does `aria-` and `data-` */
const WORDS = new Set(['contenteditable', 'draggable', 'spellcheck']);
const NO_UNIT = new Set('animation-iteration-count aspect-ratio column-count columns fill-opacity flex flex-grow flex-shrink font-weight grid-area grid-column grid-row line-clamp line-height opacity order orphans scale stroke-opacity stroke-width tab-size widows z-index zoom'.split(' '));

export function shownAttribute(source: FormSource, name: string, value: unknown): string | null {
  if (typeof value === 'symbol' || typeof value === 'function') throw new CannotPlay(`a ${typeof value} as the attribute ${name}`);
  if (name === 'style') return shownStyle(source, value);
  if (name === 'class') {
    const text = source === 'react' ? (value == null || typeof value === 'boolean' ? '' : String(value)) : source === 'angular' ? angularClasses(value) : classes(value);
    // the page looks at which classes there are, not at their order
    return [...new Set(text.split(/\s+/).filter(Boolean))].sort().join(' ') || null;
  }
  if (value === null || value === undefined) return null;
  if (BOOLEAN.has(name)) return (source === 'react' ? !!value : !!value || value === '') ? '' : null;
  if (source === 'react' && typeof value === 'boolean' && !/^(aria|data)-/.test(name) && !WORDS.has(name)) return name === 'download' && value ? '' : null;
  return String(value);
}

/** Angular turns each name of a list into text, whatever it is, and leaves out one with a space (classKeyValueArraySet). */
function angularClasses(value: unknown): string {
  if (typeof value !== 'object' || value === null) return String(value ?? '');
  const names = Array.isArray(value) ? value.map(String) : Object.entries(value).filter(([, on]) => on).map(([k]) => k);
  return names.filter((n) => !n.includes(' ')).join(' ');
}

function shownStyle(source: FormSource, value: unknown): string | null {
  const all = new Map<string, string>();
  const put = (v: unknown): void => {
    if (typeof v === 'string') {
      for (const part of v.split(';')) {
        const at = part.indexOf(':');
        if (at > 0 && part.slice(at + 1).trim()) all.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
      }
    } else if (Array.isArray(v)) v.forEach(put);
    else if (typeof v === 'object' && v !== null) {
      for (const [k, x] of Object.entries(v)) {
        const css = k.startsWith('--') ? k : k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
        if (x === null || x === undefined || typeof x === 'boolean' || x === '') continue;
        const bare = typeof x === 'number' && x !== 0 && !css.startsWith('--') && !NO_UNIT.has(css);
        if (bare && source !== 'react') continue; // no such CSS value: the browser leaves it out
        all.set(css, bare ? `${x}px` : String(x).trim().replace(/^0px$/, '0'));
      }
    }
  };
  put(value);
  return [...all].map(([k, v]) => `${k}: ${v}`).join('; ') || null;
}
