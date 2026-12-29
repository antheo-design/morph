import * as t from '@babel/types';
import { unwrap } from './scope.js';

/** Calls of the language and the browser whose behaviour is known. Any other call may run whatever it can get hold of, and give another answer each time. */

const words = (text: string): Set<string> => new Set(text.split(' '));

/** Methods that call what they are given before they come back. */
export const RUNS_NOW = words('map filter some every find findIndex findLast findLastIndex flatMap forEach reduce reduceRight sort toSorted from replace replaceAll');

/** Methods that give an answer and change nothing. Those that change what they are called on are safe on something made on the spot. */
export const ASKS = words(
  'map filter some every find findIndex findLast findLastIndex flatMap flat reduce reduceRight slice concat includes indexOf lastIndexOf join at entries keys values has get toSorted toReversed toSpliced with ' +
    'trim trimStart trimEnd toLowerCase toUpperCase toLocaleLowerCase toLocaleUpperCase startsWith endsWith padStart padEnd repeat replace replaceAll split substring charAt charCodeAt codePointAt normalize localeCompare ' +
    'match matchAll test toFixed toPrecision toString toISOString getTime getFullYear getMonth getDate getDay getHours getMinutes getSeconds valueOf format union intersection difference',
);
export const CHANGES = words('push pop shift unshift splice sort reverse fill add set delete clear');
export const FUNCTIONS = words('String Number Boolean parseInt parseFloat isNaN isFinite structuredClone encodeURIComponent decodeURIComponent');
export const LIBRARIES = words('Math Object Array JSON Number String');

/** Timers and promises call what they are given once this code is over, once. Nobody asks for the same function again. */
const LATER_ONCE = /^(then|catch|finally|setTimeout|requestAnimationFrame|queueMicrotask|requestIdleCallback|setInterval|\$afterView|nextTick)$/;
/** Observers and connections of the browser: they call when something happens, never while other code runs. */
const LATER_MADE = /^(\w+Observer|Worker|WebSocket|EventSource|MediaRecorder)$/;

/** Functions of the browser that call nothing back at once. */
const BROWSER = words('clearTimeout clearInterval cancelAnimationFrame cancelIdleCallback fetch matchMedia getComputedStyle getSelection alert confirm prompt atob btoa reportError');
const OBJECTS = words('console performance Intl crypto localStorage sessionStorage navigator history CSS URL Date Promise Symbol Reflect');
export const MADE = words('Set Map WeakMap WeakSet Date Array RegExp URL URLSearchParams Error TypeError AbortController FormData Blob File Image Audio FileReader Path2D Intl');
/** Of events, elements and what else the page is made of. `set`, `add`, `delete` and `get` are not here: a store has these too, and calls whoever listens. */
const OF_THE_PAGE = words(
  'preventDefault stopPropagation stopImmediatePropagation composedPath getBoundingClientRect getClientRects closest matches querySelector querySelectorAll getElementById contains getAttribute setAttribute removeAttribute toggleAttribute hasAttribute ' +
    'setPointerCapture releasePointerCapture hasPointerCapture addEventListener removeEventListener observe unobserve disconnect scrollTo scrollBy scrollIntoView getContext append appendChild prepend before after insertBefore removeChild ' +
    'setProperty getPropertyValue removeProperty setSelectionRange setCustomValidity checkValidity animate cancel getItem setItem abort',
);
const OF_LISTS = words('push pop shift unshift splice reverse fill');

/** Whether a call keeps what it is given for a moment that is not part of this one. */
export function callsLater(call: t.CallExpression | t.OptionalCallExpression | t.NewExpression): boolean {
  const name = nameOf(call.callee);
  return name !== null && (t.isNewExpression(call) ? LATER_MADE.test(name) : LATER_ONCE.test(name));
}

/** Whether such a function is asked for once and is gone after it. */
export const waitsOnce = (callee: t.Node): boolean => LATER_ONCE.test(nameOf(callee) ?? '');

/** Whether a call of this runs nothing of the component by itself: what it is given may still be run (`RUNS_NOW`). */
export function isHarmless(callee: t.Node): boolean {
  const c = unwrap(callee);
  if (t.isIdentifier(c)) return FUNCTIONS.has(c.name) || BROWSER.has(c.name) || MADE.has(c.name) || LATER_ONCE.test(c.name) || LATER_MADE.test(c.name) || c.name.startsWith('$');
  if ((!t.isMemberExpression(c) && !t.isOptionalMemberExpression(c)) || c.computed || !t.isIdentifier(c.property)) return false;
  const { name } = c.property;
  if (t.isIdentifier(c.object) && (LIBRARIES.has(c.object.name) || OBJECTS.has(c.object.name))) return true;
  return OF_THE_PAGE.has(name) || OF_LISTS.has(name) || LATER_ONCE.test(name) || (ASKS.has(name) && name !== 'get' && name !== 'has');
}

function nameOf(callee: t.Node): string | null {
  const c = unwrap(callee);
  if (t.isIdentifier(c)) return c.name;
  return (t.isMemberExpression(c) || t.isOptionalMemberExpression(c)) && !c.computed && t.isIdentifier(c.property) ? c.property.name : null;
}
