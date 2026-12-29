import type { Phone, StandIn } from '../phone.js';
import type { PropKind } from '../prop-kinds.js';
import type { Exports, Props } from '../react.js';
import { RenderError } from '../errors.js';
import { phoneReadsColour } from '../../colours.js';
import { coreTable, pressOf } from './core-props.js';
import { table } from './kinds.js';

/** Attributes every shape takes (react-native-svg's extractProps). `aria-hidden` as a word is what lucide's icons write. */
const COMMON = table({
  id: 'string', testID: 'string', opacity: 'number string', fill: 'any', fillOpacity: 'number string', fillRule: 'evenodd nonzero', stroke: 'any', strokeWidth: 'number string', strokeOpacity: 'number string',
  strokeDasharray: 'number string array', strokeDashoffset: 'number string', strokeLinecap: 'butt square round', strokeLinejoin: 'miter bevel round', strokeMiterlimit: 'number string', vectorEffect: 'string',
  clipPath: 'string', clipRule: 'evenodd nonzero', mask: 'string', filter: 'string', marker: 'string', markerStart: 'string', markerMid: 'string', markerEnd: 'string', color: 'colour',
  transform: 'string array object', x: 'number string array', y: 'number string array', translate: 'number string array', translateX: 'number string', translateY: 'number string', origin: 'number string array', originX: 'number string', originY: 'number string',
  scale: 'number string array', scaleX: 'number string', scaleY: 'number string', skew: 'number string array', skewX: 'number string', skewY: 'number string', rotation: 'number string', style: 'style', matrix: 'array',
  pointerEvents: 'string', onPress: 'function', onPressIn: 'function', onPressOut: 'function', onLongPress: 'function', disabled: 'boolean', delayPressIn: 'number', delayPressOut: 'number', delayLongPress: 'number', onLayout: 'function', accessible: 'boolean', accessibilityLabel: 'string', 'aria-label': 'string', role: 'string', accessibilityRole: 'string', 'aria-hidden': 'boolean true false', display: 'string',
});
const TEXT = table({ fontFamily: 'string', fontSize: 'number string', fontWeight: 'number string', fontStyle: 'string', fontVariant: 'string', textAnchor: 'start middle end', textDecoration: 'string', letterSpacing: 'number string', wordSpacing: 'number string', dx: 'number string array', dy: 'number string array', rotate: 'number string array', alignmentBaseline: 'string', baselineShift: 'number string array', textLength: 'number string', lengthAdjust: 'string', inlineSize: 'number string', fontFeatureSettings: 'string', font: 'object' });

const with_ = (...parts: ReadonlyMap<string, PropKind>[]): Map<string, PropKind> => new Map(parts.flatMap((p) => [...p]));

/** What each element takes besides the common attributes. */
const OWN: Readonly<Record<string, Record<string, string>>> = {
  Path: { d: 'string' },
  Rect: { width: 'number string', height: 'number string', rx: 'number string', ry: 'number string' },
  Circle: { cx: 'number string', cy: 'number string', r: 'number string' },
  Ellipse: { cx: 'number string', cy: 'number string', rx: 'number string', ry: 'number string' },
  Line: { x1: 'number string', y1: 'number string', x2: 'number string', y2: 'number string' },
  Polygon: { points: 'string array' },
  Polyline: { points: 'string array' },
  G: { fontFamily: 'string', fontSize: 'number string', fontWeight: 'number string', textAnchor: 'start middle end' },
  Defs: {},
  ClipPath: {},
  Mask: { width: 'number string', height: 'number string', maskUnits: 'userSpaceOnUse objectBoundingBox', maskContentUnits: 'userSpaceOnUse objectBoundingBox', maskType: 'string' },
  Pattern: { width: 'number string', height: 'number string', patternUnits: 'userSpaceOnUse objectBoundingBox', patternContentUnits: 'userSpaceOnUse objectBoundingBox', patternTransform: 'string array', viewBox: 'string', preserveAspectRatio: 'string' },
  Marker: { viewBox: 'string', preserveAspectRatio: 'string', refX: 'number string', refY: 'number string', markerUnits: 'string', markerWidth: 'number string', markerHeight: 'number string', orient: 'number string' },
  Symbol: { viewBox: 'string', preserveAspectRatio: 'string' },
  Use: { href: 'string', width: 'number string', height: 'number string' },
  Image: { href: 'any', width: 'number string', height: 'number string', preserveAspectRatio: 'string', onLoad: 'function' },
  LinearGradient: { x1: 'number string', y1: 'number string', x2: 'number string', y2: 'number string', gradientUnits: 'userSpaceOnUse objectBoundingBox', gradientTransform: 'string array' },
  RadialGradient: { cx: 'number string', cy: 'number string', r: 'number string', rx: 'number string', ry: 'number string', fx: 'number string', fy: 'number string', gradientUnits: 'userSpaceOnUse objectBoundingBox', gradientTransform: 'string array' },
  Stop: { offset: 'number string', stopColor: 'colour', stopOpacity: 'number string' },
  ForeignObject: { width: 'number string', height: 'number string' },
  Filter: { width: 'number string', height: 'number string', filterUnits: 'string', primitiveUnits: 'string' },
};
/** Filter steps share their inputs and outputs, and each has numbers of its own. */
const FILTERS = ['FeBlend', 'FeColorMatrix', 'FeComponentTransfer', 'FeComposite', 'FeConvolveMatrix', 'FeDiffuseLighting', 'FeDisplacementMap', 'FeDistantLight', 'FeDropShadow', 'FeFlood', 'FeFuncA', 'FeFuncB', 'FeFuncG', 'FeFuncR', 'FeGaussianBlur', 'FeImage', 'FeMerge', 'FeMergeNode', 'FeMorphology', 'FeOffset', 'FePointLight', 'FeSpecularLighting', 'FeSpotLight', 'FeTile', 'FeTurbulence'];
const FILTER_STEP = table({ in: 'string', in2: 'string', result: 'string', mode: 'string', type: 'string', values: 'any', stdDeviation: 'any', dx: 'number string', dy: 'number string', floodColor: 'any', floodOpacity: 'number string', operator: 'string', k1: 'number', k2: 'number', k3: 'number', k4: 'number', scale: 'number string', baseFrequency: 'any', numOctaves: 'number string', seed: 'number string', width: 'number string', height: 'number string', edgeMode: 'string', tableValues: 'any', slope: 'number string', intercept: 'number string', amplitude: 'number string', exponent: 'number string', offset: 'number string', radius: 'any', x: 'number string', y: 'number string', href: 'any' });

/** Paints that are no colour: a gradient, or the colour of the text around. */
const PAINT = /^(?:none|currentColor|context-fill|context-stroke|transparent|url\(\s*#[^)]+\))$/;

function checkPaint(where: string, name: string, value: unknown): void {
  if (typeof value === 'string' && !PAINT.test(value) && !phoneReadsColour(value)) throw new RenderError('prop', `${name} of <${where}> is '${value.slice(0, 60)}', which is no colour react-native-svg reads.`);
  if (typeof value === 'boolean') throw new RenderError('prop', `${name} of <${where}> is ${value}, which is no colour.`);
}

export const svg: StandIn = (phone) => {
  const element = (kind: string, view: string, own: ReadonlyMap<string, PropKind>) => {
    const all = with_(COMMON, own);
    const Element = (props: Props): unknown => {
      checkPaint(kind, 'fill', props['fill']);
      checkPaint(kind, 'stroke', props['stroke']);
      if (kind === 'Path' && typeof props['d'] !== 'string') throw new RenderError('prop', `d of <Path> is ${typeof props['d']}, where it takes the path as text.`);
      return phone.view(view, { $kind: kind, $press: pressOf(props) }, all, props, props['children']);
    };
    return Object.assign(Element, { displayName: kind });
  };
  const made: Exports = {};
  for (const [name, own] of Object.entries(OWN)) made[name] = element(name, `RNSVG${name}`, table(own));
  for (const name of FILTERS) made[name] = element(name, `RNSVG${name}`, FILTER_STEP);
  // text in a picture is drawn by svg itself, so strings may stand in it
  for (const name of ['Text', 'TSpan', 'TextPath']) made[name] = element(name, 'RCTVirtualText', with_(TEXT, table({ href: 'string', startOffset: 'number string', method: 'string', spacing: 'string', side: 'string' })));
  const Svg = svgView(phone);
  return { ...made, Svg, default: Svg, SvgXml: xml(phone, 'SvgXml', 'xml'), SvgUri: xml(phone, 'SvgUri', 'uri'), SvgCss: xml(phone, 'SvgCss', 'xml') };
};

function svgView(phone: Phone): unknown {
  const table_ = with_(coreTable(phone, 'View'), COMMON, table({ width: 'number string', height: 'number string', viewBox: 'string', preserveAspectRatio: 'string', color: 'colour', title: 'string' }));
  const Svg = (props: Props): unknown => {
    checkPaint('Svg', 'fill', props['fill']);
    checkPaint('Svg', 'stroke', props['stroke']);
    return phone.view('RNSVGSvgView', { $kind: 'Svg', $press: pressOf(props), ...viewBoxOf(props) }, table_, sized(props), props['children']);
  };
  return Svg;
}

/** Its size, as the component works it out: an attribute wins over the style, and with none of either it is as large as what is around it. */
function sized(props: Props): Props {
  const { style } = props;
  const own = { ...((Array.isArray(style) ? Object.assign({}, ...(style as object[])) : style) as Props | undefined), ...props };
  const isOpen = own['width'] === undefined && own['height'] === undefined && own['position'] !== 'absolute';
  const [width, height] = isOpen ? ['100%', '100%'] : [own['width'], own['height']];
  if (!width || !height) return props;
  const side = (value: unknown): unknown => (typeof value === 'string' && (value.endsWith('%') || Number.isNaN(parseInt(value, 10))) ? value : parseInt(String(value), 10));
  return { ...props, style: [style, { width: side(width), height: side(height), flex: 0 }] };
}

/** What the component makes of a `viewBox` for its native view (react-native-svg's extractViewBox). */
function viewBoxOf({ viewBox, preserveAspectRatio }: Props): Props {
  const [minX, minY, vbWidth, vbHeight] = typeof viewBox === 'string' ? viewBox.trim().split(/[\s,]+/).map(Number) : [];
  if (vbHeight === undefined) return {};
  const [align = 'xMidYMid', how = 'meet'] = typeof preserveAspectRatio === 'string' ? preserveAspectRatio.trim().split(/\s+/) : [];
  return { minX, minY, vbWidth, vbHeight, align, meetOrSlice: align === 'none' ? 2 : how === 'slice' ? 1 : 0 };
}

/** A picture given as text or an address: shown as one view, its text in the props. */
function xml(phone: Phone, name: string, source: string): unknown {
  const table_ = with_(coreTable(phone, 'View'), COMMON, table({ [source]: 'string', width: 'number string', height: 'number string', override: 'object', onError: 'function', onLoad: 'function', fallback: 'node' }));
  return (props: Props): unknown => phone.view('RNSVGSvgView', { $kind: name }, table_, props);
}
