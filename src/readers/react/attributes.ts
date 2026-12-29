import * as t from '@babel/types';

/**
 * React's names for attributes and events, given back as HTML and DOM names. The rule is React DOM's own (its alias table
 * and setProp): a few names stand for another attribute, the rest go to setAttribute as they are, which an HTML element
 * reads without case and an SVG element with it.
 */
const ALIASES: Record<string, string> = {
  acceptCharset: 'accept-charset', className: 'class', htmlFor: 'for', httpEquiv: 'http-equiv', crossOrigin: 'crossorigin', tabIndex: 'tabindex',
  accentHeight: 'accent-height', alignmentBaseline: 'alignment-baseline', arabicForm: 'arabic-form', baselineShift: 'baseline-shift',
  capHeight: 'cap-height', clipPath: 'clip-path', clipRule: 'clip-rule', colorInterpolation: 'color-interpolation',
  colorInterpolationFilters: 'color-interpolation-filters', colorProfile: 'color-profile', colorRendering: 'color-rendering',
  dominantBaseline: 'dominant-baseline', enableBackground: 'enable-background', fillOpacity: 'fill-opacity', fillRule: 'fill-rule',
  floodColor: 'flood-color', floodOpacity: 'flood-opacity', fontFamily: 'font-family', fontSize: 'font-size', fontSizeAdjust: 'font-size-adjust',
  fontStretch: 'font-stretch', fontStyle: 'font-style', fontVariant: 'font-variant', fontWeight: 'font-weight', glyphName: 'glyph-name',
  glyphOrientationHorizontal: 'glyph-orientation-horizontal', glyphOrientationVertical: 'glyph-orientation-vertical', horizAdvX: 'horiz-adv-x',
  horizOriginX: 'horiz-origin-x', imageRendering: 'image-rendering', letterSpacing: 'letter-spacing', lightingColor: 'lighting-color',
  markerEnd: 'marker-end', markerMid: 'marker-mid', markerStart: 'marker-start', maskType: 'mask-type', overlinePosition: 'overline-position',
  overlineThickness: 'overline-thickness', paintOrder: 'paint-order', panose1: 'panose-1', pointerEvents: 'pointer-events',
  renderingIntent: 'rendering-intent', shapeRendering: 'shape-rendering', stopColor: 'stop-color', stopOpacity: 'stop-opacity',
  strikethroughPosition: 'strikethrough-position', strikethroughThickness: 'strikethrough-thickness', strokeDasharray: 'stroke-dasharray',
  strokeDashoffset: 'stroke-dashoffset', strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin', strokeMiterlimit: 'stroke-miterlimit',
  strokeOpacity: 'stroke-opacity', strokeWidth: 'stroke-width', textAnchor: 'text-anchor', textDecoration: 'text-decoration',
  textRendering: 'text-rendering', transformOrigin: 'transform-origin', underlinePosition: 'underline-position',
  underlineThickness: 'underline-thickness', unicodeBidi: 'unicode-bidi', unicodeRange: 'unicode-range', unitsPerEm: 'units-per-em',
  vAlphabetic: 'v-alphabetic', vHanging: 'v-hanging', vIdeographic: 'v-ideographic', vMathematical: 'v-mathematical',
  vectorEffect: 'vector-effect', vertAdvY: 'vert-adv-y', vertOriginX: 'vert-origin-x', vertOriginY: 'vert-origin-y', wordSpacing: 'word-spacing',
  writingMode: 'writing-mode', xmlnsXlink: 'xmlns:xlink', xHeight: 'x-height', xlinkActuate: 'xlink:actuate', xlinkArcrole: 'xlink:arcrole',
  xlinkHref: 'xlink:href', xlinkRole: 'xlink:role', xlinkShow: 'xlink:show', xlinkTitle: 'xlink:title', xlinkType: 'xlink:type',
  xmlBase: 'xml:base', xmlLang: 'xml:lang', xmlSpace: 'xml:space',
};

/** Names with a meaning of React's own that no attribute has: the first value of a field React does not control after. */
const REACT_MEANING = new Set(['defaultValue', 'defaultChecked']);

/** Said to React and its tools only; the page is the same without them. */
export const SILENT = new Set(['suppressHydrationWarning', 'suppressContentEditableWarning', '__self', '__source']);

const SVG_TAGS = new Set(
  ('svg g path circle ellipse line polyline polygon rect text tspan textPath defs symbol use marker mask pattern clipPath linearGradient radialGradient stop filter ' +
    'feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG ' +
    'feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence foreignObject image switch view ' +
    'desc metadata animate animateMotion animateTransform mpath set').split(' '),
);

export const isSvgTag = (tag: string): boolean => SVG_TAGS.has(tag);

export function attributeName(name: string, tag: string): string {
  const alias = Object.hasOwn(ALIASES, name) ? ALIASES[name] : undefined;
  if (alias) return alias;
  if (REACT_MEANING.has(name) || SVG_TAGS.has(tag) || tag.includes('-') || name.includes('-') || name.includes(':')) return name;
  return name.toLowerCase();
}

/** `onClick` on an element, `onOpenChange` on a component: a prop that holds what to do when something happens. */
export function isEventProp(name: string): boolean {
  return /^on[A-Z]/.test(name);
}

/** Events React names in its own way. */
const EVENTS: Record<string, string> = { onDoubleClick: 'dblclick', onFocus: 'focusin', onBlur: 'focusout' };
/** React listens at the root of the page and marks these three passive there, so a handler cannot stop the page scrolling. */
const PASSIVE = new Set(['touchstart', 'touchmove', 'wheel']);

/**
 * The DOM event behind a React event prop of an element.
 * - `onFocus` and `onBlur` listen to `focusin` and `focusout`: in React they also hear the elements inside.
 * - `onChange` is `input`: React calls it on every edit. A select and a file field are the exception, it waits for their
 *   `change`. A checkbox or radio sends both at the same moment.
 */
export function domEvent(name: string, tag: string, type: t.Expression | true | undefined): { name: string; capture: boolean; passive: boolean } {
  // `onGotPointerCapture` is an event of that name; its capture form is `onGotPointerCaptureCapture`
  const capture = /Capture$/.test(name) && !/^on(Got|Lost)PointerCapture$/.test(name);
  const base = capture ? name.slice(0, -'Capture'.length) : name;
  let event = Object.hasOwn(EVENTS, base) ? EVENTS[base]! : base.slice(2).toLowerCase();
  if (base === 'onChange') event = tag === 'select' || (tag === 'input' && t.isStringLiteral(type as t.Node, { value: 'file' })) ? 'change' : 'input';
  return { name: event, capture, passive: PASSIVE.has(event) };
}
