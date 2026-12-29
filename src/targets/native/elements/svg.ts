import * as t from '@babel/types';
import { attributeName, attributeOf, valueOfAttribute, type FileView, type SourceElement } from './file.js';
import type { Host } from './hosts.js';

/** SVG drawn by react-native-svg, which has an element for each of SVG's own and draws them as a browser does. */

const FROM = 'react-native-svg';

/** SVG tags and what react-native-svg calls them; the ones React Native has a different element for get a longer name. */
export const SVG_TAGS: ReadonlyMap<string, string> = new Map([
  ['svg', 'Svg'], ['g', 'G'], ['path', 'Path'], ['circle', 'Circle'], ['ellipse', 'Ellipse'], ['line', 'Line'], ['polyline', 'Polyline'], ['polygon', 'Polygon'], ['rect', 'Rect'],
  ['text', 'Text'], ['tspan', 'TSpan'], ['textPath', 'TextPath'], ['defs', 'Defs'], ['use', 'Use'], ['symbol', 'Symbol'], ['linearGradient', 'LinearGradient'], ['radialGradient', 'RadialGradient'], ['stop', 'Stop'],
  ['mask', 'Mask'], ['clipPath', 'ClipPath'], ['pattern', 'Pattern'], ['image', 'Image'], ['marker', 'Marker'], ['foreignObject', 'ForeignObject'], ['filter', 'Filter'],
  ['feBlend', 'FeBlend'], ['feColorMatrix', 'FeColorMatrix'], ['feComponentTransfer', 'FeComponentTransfer'], ['feComposite', 'FeComposite'], ['feConvolveMatrix', 'FeConvolveMatrix'],
  ['feDiffuseLighting', 'FeDiffuseLighting'], ['feDisplacementMap', 'FeDisplacementMap'], ['feDistantLight', 'FeDistantLight'], ['feDropShadow', 'FeDropShadow'], ['feFlood', 'FeFlood'],
  ['feFuncA', 'FeFuncA'], ['feFuncB', 'FeFuncB'], ['feFuncG', 'FeFuncG'], ['feFuncR', 'FeFuncR'], ['feGaussianBlur', 'FeGaussianBlur'], ['feImage', 'FeImage'], ['feMerge', 'FeMerge'],
  ['feMergeNode', 'FeMergeNode'], ['feMorphology', 'FeMorphology'], ['feOffset', 'FeOffset'], ['fePointLight', 'FePointLight'], ['feSpecularLighting', 'FeSpecularLighting'],
  ['feSpotLight', 'FeSpotLight'], ['feTile', 'FeTile'], ['feTurbulence', 'FeTurbulence'],
]);

/** Filter steps react-native-svg 15.16 has an element for but does not draw; it says so when they are used. */
export const UNDRAWN: ReadonlySet<string> = new Set(['feComponentTransfer', 'feConvolveMatrix', 'feDiffuseLighting', 'feDisplacementMap', 'feDistantLight', 'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR', 'feImage', 'feMorphology', 'fePointLight', 'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence']);

/** Parts of an SVG that show nothing of their own: words for a screen reader, styles, and SVG's own animation. */
const SILENT = new Set(['title', 'desc', 'metadata', 'style', 'script', 'animate', 'animateTransform', 'animateMotion', 'set', 'mpath', 'view', 'switch']);
const ANIMATED = new Set(['animate', 'animateTransform', 'animateMotion', 'set']);

/** Whether an element is a part of an SVG: under one, or a tag only SVG has. Inside `foreignObject` HTML starts again. */
export function isSvgPart(view: FileView, element: SourceElement): boolean {
  const { tag } = element;
  if (tag === null || tag === 'svg') return false;
  if (SVG_TAGS.has(tag) && !['text', 'image', 'filter', 'mask'].includes(tag)) return true;
  for (let around = view.parentOf(element); around; around = view.parentOf(around)) {
    if (around.tag === 'foreignObject') return false;
    if (around.tag === 'svg' || (around.tag !== null && SVG_TAGS.has(around.tag))) return true;
  }
  // `text` and the like are only SVG's: HTML has no such tags
  return SVG_TAGS.has(tag);
}

export function svgHost(tag: string): Host | null {
  const name = SVG_TAGS.get(tag);
  return name ? { name, from: FROM, web: false, isText: false } : null;
}

export const isSilentPart = (tag: string): boolean => SILENT.has(tag);

/** SVG attributes react-native-svg does not read. What each one does is said, so that its loss can be judged. */
const UNREAD: ReadonlyMap<string, string> = new Map([
  ['dominantBaseline', 'the line text stands on: use `alignmentBaseline`'],
  ['paintOrder', 'whether the stroke is drawn under the fill'],
  ['mixBlendMode', 'how the shape mixes with what is under it'],
  ['shapeRendering', ''], ['textRendering', ''], ['colorInterpolation', ''], ['colorInterpolationFilters', ''], ['imageRendering', ''], ['xmlns', ''], ['xmlnsXlink', ''], ['xmlSpace', ''], ['version', ''],
  ['focusable', ''], ['enableBackground', ''], ['baseProfile', ''], ['pointerEvents', ''],
]);

/** What becomes of an attribute of an SVG element: kept, renamed, or gone (with what is lost, when something is). */
export function svgAttribute(tag: string, name: string): { name: string } | { lost: string | null } {
  if (name === 'xlinkHref' || name === 'xlink:href') return { name: 'href' };
  if (name === 'transformOrigin') return { name };
  // `mode` belongs to feBlend: on another step of a filter no browser reads it either
  if (name === 'mode' && tag !== 'feBlend') return { lost: null };
  const unread = UNREAD.get(name);
  if (unread !== undefined) return { lost: unread || null };
  // only the Svg itself is a view that a screen reader can stop at
  if (tag !== 'svg' && (/^aria-/.test(name) || name === 'role')) return { lost: null };
  return { name };
}

/** Reports the parts of an SVG a phone does not draw. */
export function reportSvg(view: FileView, element: SourceElement): void {
  const { tag, node } = element;
  const { ctx } = view;
  if (tag === null) return;
  if (ANIMATED.has(tag)) ctx.report('native-svg', 'warning', `<${tag}> moves nothing on a phone: react-native-svg has no animation of its own. Animate the prop of the shape it stands in.`, node);
  if (UNDRAWN.has(tag)) ctx.report('native-svg', 'warning', `<${tag}> is not drawn: react-native-svg does not have this filter step yet, so the shape shows without it.`, node);
  if (tag !== 'use') return;
  const href = attributeOf(node, 'href') ?? node.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && /^xlink/i.test(attributeName(a)));
  const target = href ? valueOfAttribute(href) : null;
  if (!t.isStringLiteral(target)) return;
  const inFile = target.value.startsWith('#') && ownIds(rootOf(view, element)).has(target.value.slice(1));
  if (!inFile) ctx.report('native-svg', 'error', `<use href="${target.value}"> finds nothing: on a phone each SVG sees only what is defined inside it. Put the symbol into this SVG.`, node);
}

function rootOf(view: FileView, element: SourceElement): t.JSXElement {
  let root = element;
  for (let around = view.parentOf(element); around; around = view.parentOf(around)) if (around.tag === 'svg') root = around;
  return root.node;
}

function ownIds(root: t.JSXElement): Set<string> {
  const ids = new Set<string>();
  t.traverseFast(root, (n) => {
    if (t.isJSXAttribute(n) && n.name.name === 'id' && t.isStringLiteral(n.value)) ids.add(n.value.value);
  });
  return ids;
}
