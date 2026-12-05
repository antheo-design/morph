import * as t from '@babel/types';

/** React's camelCase DOM and SVG attribute names, as the attributes the browser actually gets. */
const ATTRIBUTE_NAMES: Record<string, string> = {
  className: 'class', htmlFor: 'for', tabIndex: 'tabindex', readOnly: 'readonly', autoComplete: 'autocomplete', autoFocus: 'autofocus',
  maxLength: 'maxlength', minLength: 'minlength', spellCheck: 'spellcheck', contentEditable: 'contenteditable', crossOrigin: 'crossorigin',
  srcSet: 'srcset', encType: 'enctype', formAction: 'formaction', noValidate: 'novalidate', colSpan: 'colspan', rowSpan: 'rowspan',
  cellPadding: 'cellpadding', cellSpacing: 'cellspacing', frameBorder: 'frameborder', allowFullScreen: 'allowfullscreen',
  playsInline: 'playsinline', autoPlay: 'autoplay', defaultValue: 'value', defaultChecked: 'checked', inputMode: 'inputmode',
  enterKeyHint: 'enterkeyhint', accessKey: 'accesskey', dateTime: 'datetime', useMap: 'usemap', charSet: 'charset',
  acceptCharset: 'accept-charset', httpEquiv: 'http-equiv', referrerPolicy: 'referrerpolicy', fetchPriority: 'fetchpriority',
  // SVG presentation attributes React writes in camelCase
  strokeWidth: 'stroke-width', strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin', strokeDasharray: 'stroke-dasharray',
  strokeDashoffset: 'stroke-dashoffset', strokeMiterlimit: 'stroke-miterlimit', strokeOpacity: 'stroke-opacity', fillOpacity: 'fill-opacity',
  fillRule: 'fill-rule', clipRule: 'clip-rule', clipPath: 'clip-path', stopColor: 'stop-color', stopOpacity: 'stop-opacity',
  floodColor: 'flood-color', floodOpacity: 'flood-opacity', lightingColor: 'lighting-color', colorInterpolation: 'color-interpolation',
  colorInterpolationFilters: 'color-interpolation-filters', fontFamily: 'font-family', fontSize: 'font-size', fontWeight: 'font-weight',
  fontStyle: 'font-style', textAnchor: 'text-anchor', textDecoration: 'text-decoration', dominantBaseline: 'dominant-baseline',
  alignmentBaseline: 'alignment-baseline', baselineShift: 'baseline-shift', letterSpacing: 'letter-spacing', wordSpacing: 'word-spacing',
  markerEnd: 'marker-end', markerMid: 'marker-mid', markerStart: 'marker-start', paintOrder: 'paint-order', shapeRendering: 'shape-rendering',
  textRendering: 'text-rendering', vectorEffect: 'vector-effect', pointerEvents: 'pointer-events', imageRendering: 'image-rendering',
  xlinkHref: 'xlink:href', xmlnsXlink: 'xmlns:xlink', xmlSpace: 'xml:space', xmlLang: 'xml:lang', colorProfile: 'color-profile',
  enableBackground: 'enable-background', glyphOrientationVertical: 'glyph-orientation-vertical', writingMode: 'writing-mode',
  unicodeBidi: 'unicode-bidi', transformOrigin: 'transform-origin',
};

/** The React names domAttributeName maps (for targets that rename the keys of a spread object at run time). */
export const REACT_ATTRIBUTE_NAMES: readonly string[] = Object.keys(ATTRIBUTE_NAMES);

export function domAttributeName(react: string): string {
  return ATTRIBUTE_NAMES[react] ?? react;
}

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number', 'range', 'color', 'date', 'time', 'datetime-local', 'month', 'week']);

/**
 * The DOM event a React handler listens to. React's onChange on text inputs fires on every keystroke (the DOM `input`
 * event); on checkboxes, radios and selects it is the DOM `change` event.
 */
export function domEventName(react: string, tag: string, attributes: (t.JSXAttribute | t.JSXSpreadAttribute)[]): string {
  const bare = react.slice(2);
  if (bare === 'DoubleClick') return 'dblclick';
  if (bare === 'Change' && (tag === 'textarea' || tag === 'input')) {
    if (tag === 'textarea') return 'input';
    const typeAttr = attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'type' }));
    const type = typeAttr && t.isStringLiteral(typeAttr.value) ? typeAttr.value.value : '';
    return TEXT_INPUT_TYPES.has(type) ? 'input' : 'change';
  }
  return bare.toLowerCase();
}

/** Standard DOM event props, which Svelte 5 spells in lower case (`onclick`). */
export function isDomEventProp(name: string): boolean {
  return /^on[A-Z]/.test(name) && DOM_EVENTS.has(name.slice(2).toLowerCase());
}

const DOM_EVENTS = new Set([
  'click', 'dblclick', 'doubleclick', 'mousedown', 'mouseup', 'mousemove', 'mouseenter', 'mouseleave', 'mouseover', 'mouseout', 'contextmenu',
  'pointerdown', 'pointerup', 'pointermove', 'pointerenter', 'pointerleave', 'pointerover', 'pointerout', 'pointercancel',
  'gotpointercapture', 'lostpointercapture', 'keydown', 'keyup', 'keypress', 'focus', 'blur', 'focusin', 'focusout', 'input', 'change',
  'submit', 'reset', 'invalid', 'select', 'wheel', 'scroll', 'touchstart', 'touchend', 'touchmove', 'touchcancel', 'dragstart', 'drag',
  'dragend', 'dragenter', 'dragleave', 'dragover', 'drop', 'copy', 'cut', 'paste', 'load', 'error', 'animationstart', 'animationend',
  'animationiteration', 'transitionend', 'transitionstart', 'transitionrun', 'transitioncancel', 'play', 'pause', 'ended', 'timeupdate',
  'volumechange', 'loadeddata', 'loadedmetadata', 'canplay', 'compositionstart', 'compositionend', 'compositionupdate', 'beforeinput', 'toggle',
]);
