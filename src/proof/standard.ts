/**
 * What the language and the browser say their own functions do: tables, no code. A name is here only when its behaviour
 * is fixed by a standard (ECMAScript, DOM, HTML); everything else is unknown code to the runner.
 */

// The bits of kinds.ts, written out: kinds.ts reads these tables, so they cannot import it back
const U = 1, NUL = 2, BOOL = 4, NUM = 8, STR = 16, OBJ = 32, BIG = 128, ANY = 255;

const table = (rows: [number, string][]): Map<string, number> => new Map(rows.flatMap(([gives, names]) => names.split(' ').map((n) => [n, gives] as const)));

/**
 * Methods of strings, numbers, arrays, dates, sets and maps that change nothing, with what they give. A name shared by
 * arrays and strings (`slice`, `includes`) gives what either would.
 */
export const METHOD_RESULTS = table([
  [OBJ, 'map filter concat flat flatMap toSorted toReversed toSpliced entries keys values split matchAll with'],
  [STR | OBJ, 'slice'],
  [BOOL, 'includes some every startsWith endsWith has hasOwnProperty isPrototypeOf test'],
  [NUM, 'indexOf lastIndexOf findIndex findLastIndex localeCompare search charCodeAt getTime getFullYear getMonth getDate getDay getHours getMinutes getSeconds getMilliseconds getTimezoneOffset getUTCFullYear getUTCMonth getUTCDate getUTCDay getUTCHours getUTCMinutes getUTCSeconds'],
  [STR, 'join trim trimStart trimEnd toLowerCase toUpperCase toLocaleLowerCase toLocaleUpperCase replace replaceAll padStart padEnd repeat charAt substring substr normalize toFixed toPrecision toExponential toString toLocaleString toISOString toDateString toTimeString toLocaleDateString toLocaleTimeString toJSON'],
  [NUM | U, 'codePointAt'],
  [OBJ | NUL, 'match'],
  [ANY, 'find findLast reduce reduceRight at get valueOf'],
]);

/** Of those, the ones an object with its own meaning for the name could give (`api.get`, `store.find`): read as data only. */
export const DATA_ONLY_METHODS = new Set('get has find filter map entries keys values with test search match replace concat reduce at some every normalize valueOf toString toJSON'.split(' '));

/** Methods that call a function they are given, at once, once per item. */
export const CALLBACK_METHODS = new Set('map filter flatMap find findIndex findLast findLastIndex some every reduce reduceRight toSorted replace replaceAll forEach sort'.split(' '));

/** Methods that give a new list nobody else holds. */
export const FRESH = new Set('map filter slice concat flat flatMap split toSorted toReversed toSpliced with'.split(' '));

/** Methods that look for the very object they are given, not for one like it. */
export const ASKS_WHICH = new Set('includes indexOf lastIndexOf has get delete'.split(' '));

/** Methods that change the list, set or map they are called on. */
export const CHANGING_METHODS = new Set('push pop shift unshift splice sort reverse fill copyWithin add delete set clear'.split(' '));

/** Functions that depend on their arguments only, with what they give. */
export const FUNCTION_RESULTS = table([
  [NUM, 'Math.abs Math.ceil Math.floor Math.round Math.trunc Math.max Math.min Math.sign Math.sqrt Math.cbrt Math.pow Math.exp Math.log Math.log2 Math.log10 Math.sin Math.cos Math.tan Math.asin Math.acos Math.atan Math.atan2 Math.hypot Math.fround Math.clz32 Number Number.parseInt Number.parseFloat parseInt parseFloat Date.parse Date.UTC'],
  [STR, 'String String.fromCharCode String.raw encodeURIComponent encodeURI decodeURIComponent decodeURI'],
  // the form's own words for what Vue does by itself (form/calls.ts)
  [STR, '$text'],
  [BOOL, '$composing $looseEqual'],
  [NUM | STR, '$looseNumber'],
  [OBJ, '$items $class $style $merge'],
  [BOOL, 'Boolean Number.isFinite Number.isInteger Number.isNaN Number.isSafeInteger isNaN isFinite Array.isArray Object.is'],
  [OBJ, 'Array Array.from Array.of Object.keys Object.values Object.entries Object.fromEntries'],
  [STR | U, 'JSON.stringify'],
  [BIG, 'BigInt'],
]);

/** Constructors that only build a value out of what they are given. `Date` counts when it is given a moment. */
export const VALUE_CONSTRUCTORS = new Set(['Set', 'Map', 'WeakMap', 'WeakSet', 'Array', 'Error', 'TypeError', 'RangeError', 'RegExp', 'URL', 'URLSearchParams', 'Intl.NumberFormat', 'Intl.DateTimeFormat', 'Intl.PluralRules', 'Intl.RelativeTimeFormat', 'Intl.ListFormat', 'Intl.Collator', 'DOMRect', 'DOMPoint']);

/** Methods that read the page as it is now and change nothing. */
export const READING_METHODS = new Set('getBoundingClientRect getClientRects closest matches contains querySelector querySelectorAll getElementById getElementsByClassName getElementsByTagName getAttribute hasAttribute hasPointerCapture composedPath compareDocumentPosition getPropertyValue getTotalLength getPointAtLength elementFromPoint getSelection hasFocus isDefaultPrevented isPropagationStopped'.split(' '));
export const READING_FUNCTIONS = new Set(['getComputedStyle', 'matchMedia', 'getSelection']);

/** Functions that give something else each time they are called: the clock and chance. */
export const NEW_EACH_TIME = new Set(['Date.now', 'Math.random', 'performance.now', 'crypto.randomUUID', 'crypto.getRandomValues', 'new Date']);

/** Functions that keep the function they are given for later and never call it before they return. */
export const SCHEDULERS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask', '$afterView']);
export const SCHEDULING_METHODS = new Set('then catch finally addEventListener removeEventListener observe'.split(' '));
export const OBSERVERS = new Set(['ResizeObserver', 'IntersectionObserver', 'MutationObserver', 'PerformanceObserver']);
/** What stops a callback that a scheduler keeps. */
export const CANCELS = new Map([
  ['clearTimeout', 'setTimeout'],
  ['clearInterval', 'setInterval'],
  ['cancelAnimationFrame', 'requestAnimationFrame'],
  ['cancelIdleCallback', 'requestIdleCallback'],
]);

/** Calls a browser defines that run none of the component's code before they return and do not throw. */
export const QUIET_METHODS = new Set(
  'preventDefault stopPropagation stopImmediatePropagation persist addEventListener removeEventListener scrollTo scrollBy scroll scrollIntoView setAttribute removeAttribute toggleAttribute setProperty removeProperty disconnect unobserve takeRecords select setSelectionRange play pause setPointerCapture releasePointerCapture cancel then catch finally beginPath closePath moveTo lineTo arc clearRect fillRect strokeRect fill stroke save restore translate rotate scale setTransform resetTransform fillText strokeText getContext animate getAnimations createElement createTextNode measureText setLineDash quadraticCurveTo bezierCurveTo addColorStop createLinearGradient createRadialGradient'.split(' '),
);
export const QUIET_FUNCTIONS = new Set([...SCHEDULERS, ...CANCELS.keys(), 'console.log', 'console.warn', 'console.error', 'console.info', 'console.debug']);

/**
 * Names of browser methods that other code uses for its own functions too: `modal.close()` with what a hook gave is not
 * the `close` of a dialog. They count as the browser's only on an object that is known to be of the page.
 */
export const SHARED_WORDS = new Set(
  'animate focus blur click reset show close remove select play pause cancel disconnect observe unobserve takeRecords scrollTo scrollBy scroll save restore fill stroke translate rotate scale arc'.split(' '),
);

/** Methods of elements, events and the window that give nothing back. */
export const GIVES_NOTHING = new Set(
  'preventDefault stopPropagation stopImmediatePropagation addEventListener removeEventListener focus blur click scrollIntoView scrollTo scrollBy scroll select reset submit requestSubmit showModal show close showPopover hidePopover setAttribute removeAttribute setSelectionRange setPointerCapture releasePointerCapture pause remove append prepend before after replaceWith replaceChildren'.split(' '),
);

/** Calls that make the browser fire events before they return, so the component's own handlers for them run inside. */
export const FIRES = new Map<string, readonly string[]>([
  ['focus', ['focus', 'focusin', 'blur', 'focusout']],
  ['blur', ['blur', 'focusout']],
  ['click', ['click', 'input', 'change', 'submit', 'toggle']],
  ['requestSubmit', ['submit', 'invalid']],
  ['reset', ['reset']],
  ['reportValidity', ['invalid', 'focus', 'focusin', 'blur', 'focusout']],
  ['checkValidity', ['invalid']],
  ['showModal', ['focus', 'focusin', 'blur', 'focusout']],
  ['show', ['focus', 'focusin', 'blur', 'focusout']],
  ['close', ['focus', 'focusin', 'blur', 'focusout']],
  ['showPopover', ['beforetoggle', 'focus', 'focusin', 'blur', 'focusout']],
  ['hidePopover', ['beforetoggle', 'focus', 'focusin', 'blur', 'focusout']],
  ['remove', ['blur', 'focusout']],
]);

/** Members of an event that stay as they are for as long as the event exists. */
export const EVENT_CONSTANTS = new Set(
  'type target relatedTarget nativeEvent timeStamp isTrusted bubbles cancelable detail view key code location repeat isComposing ctrlKey shiftKey altKey metaKey getModifierState button buttons clientX clientY pageX pageY screenX screenY offsetX offsetY movementX movementY x y pointerId pointerType pressure width height tiltX tiltY isPrimary deltaX deltaY deltaZ deltaMode touches targetTouches changedTouches data inputType dataTransfer clipboardData animationName propertyName elapsedTime submitter'.split(' '),
);

/** Global objects and functions whose `window.` form is the same thing. */
export const WINDOW_NAMES = new Set([
  ...FUNCTION_RESULTS.keys(),
  ...VALUE_CONSTRUCTORS,
  ...READING_FUNCTIONS,
  ...SCHEDULERS,
  ...CANCELS.keys(),
  ...OBSERVERS,
  ...'document navigator location history localStorage sessionStorage console performance crypto fetch screen Date Math JSON Object Number Promise Symbol AbortController FormData Blob File FileReader Image Audio Event CustomEvent KeyboardEvent MouseEvent PointerEvent HTMLElement Element Node'.split(' '),
]);

/** Global objects that are the page itself: their members are the browser's, not values some code keeps there. */
export const PAGE_OBJECTS = new Set('window document navigator location history localStorage sessionStorage console performance screen document.body document.documentElement document.head navigator.clipboard'.split(' '));

/** Numbers of the window that change while a page is used. */
export const MOVING_GLOBALS = new Set('innerWidth innerHeight outerWidth outerHeight scrollX scrollY pageXOffset pageYOffset devicePixelRatio'.split(' '));

/** Globals that are always there in a browser, so reading a member of one cannot throw. */
export const ALWAYS_THERE = new Set('$events window document navigator location history localStorage sessionStorage console performance crypto screen Math JSON Object Number String Array Date Promise Symbol Intl Reflect globalThis document.body document.documentElement document.head navigator.clipboard'.split(' '));
