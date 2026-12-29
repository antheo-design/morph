import type { Part } from '../css/value.js';

/**
 * CSS properties no style of React Native stands for, and what is said about each. Those that mean nothing
 * on a phone go in silence.
 */
export interface Lost {
  severity: 'info' | 'warning';
  /** what is lost and what to do, after the name of the class */
  why: string;
}

const info = (why: string): Lost => ({ severity: 'info', why });
const warning = (why: string): Lost => ({ severity: 'warning', why });

const LOST: Readonly<Record<string, Lost>> = {
  'text-indent': warning('a phone has no indent of the first line: put a space of its own before the text'),
  'text-underline-offset': info('a phone draws the line under words where the font has it'),
  'text-decoration-thickness': info('a phone draws the line under words as thick as the font has it'),
  'text-wrap': info('a phone does not balance lines'),
  'word-break': info('a phone breaks lines by its own rules'),
  hyphens: info('a phone breaks words by its own rules'),
  'writing-mode': warning('text on a phone runs across only: turn the box with a rotate class instead'),
  'text-orientation': warning('text on a phone runs across only'),
  float: warning('nothing floats on a phone: put both in a flex row'),
  order: warning('things stand in the order they are written on a phone: write them in the order they should have'),
  'object-position': warning('a picture that is cut stands in the middle on a phone'),
  'column-count': warning('a phone has no columns of text: use a grid'),
  'column-width': warning('a phone has no columns of text: use a grid'),
  perspective: warning('perspective goes on the box that turns, as a perspective transform, and not on the one around it'),
  'transform-style': warning('boxes in a box that is turned lie flat on it on a phone'),
  zoom: warning('its room is not known'),
  'shape-outside': warning('text on a phone does not flow around a shape'),
  'offset-path': warning('a phone moves nothing along a path by itself: animate its place with Reanimated'),
  'border-image-source': warning('a phone has no picture along a border'),
  'border-spacing': warning('the cells of a table touch each other on a phone: put a gap on its rows'),
  'position-anchor': warning('a phone does not place a box beside another one by itself'),
  'image-rendering': info('a phone draws pictures that are made larger smooth'),
  'shape-rendering': info('a phone draws the edges of shapes smooth'),
  grid: warning('the parts of a grid are only read from properties of their own: write grid-template-columns and grid-auto-flow'),
};

/** They are for a mouse, a keyboard, a printer or the browser's own drawing, or are read by another pass. */
const SILENT =
  /^(?:cursor|will-change|user-select|touch-action|resize|appearance|clear|contain(?:er)?(?:-.*)?|content(?:-visibility)?|color-scheme|forced-color-adjust|print-color-adjust|caret-color|accent-color|tab-size|quotes|clip|speak|zoom-.*|break-.*|page-break-.*|orphans|widows|unicode-bidi|table-layout|border-collapse|caption-side|empty-cells|vertical-align|overflow-wrap|overflow-anchor|overscroll-.*|scroll-(?:behavior|margin|padding).*|scroll(?:bar)?-(?:gutter|color|width)|scrollbar-width|field-sizing|interpolate-size|view-transition-.*|font-(?:feature-settings|variation-settings|optical-sizing|synthesis|kerning|smooth|stretch|display|variant-ligatures|variant-alternates|variant-east-asian|variant-position)|text-(?:rendering|size-adjust|box.*)|list-style-.*|text-wrap-style|counter-.*|line-break|isolation|background-(?:attachment|origin)|border-.*-(?:start|end)-.*|object-fit|pointer-events|-(?:webkit|moz|ms|o)-.*)$/;

/** Read and written as something else than a style: the plan of the motion and skin passes, a grid, a scroll container. */
const ELSEWHERE = /^(?:transition(?:-.*)?|animation(?:-.*)?|backdrop-filter|mask-(?:image|composite|position|size|repeat|origin|clip|mode|type)|clip-path|background-clip|box-decoration-break|background-blend-mode|grid-.*|scroll-snap-.*|--.*)$/;

/** What `BOX`, `TEXT` and the attributes of drawings and texts are worked out from. */
const READ = new Set([
  'direction', 'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-content', 'justify-items', 'align-self', 'justify-self', 'row-gap', 'column-gap', 'flex-grow', 'flex-shrink', 'flex-basis',
  'aspect-ratio', 'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height', 'box-sizing', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  ...['top', 'right', 'bottom', 'left'].flatMap((side) => [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`]), 'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'outline-width', 'outline-style', 'outline-color', 'outline-offset', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat', 'opacity', 'visibility', 'overflow-x', 'overflow-y', 'box-shadow', 'filter', 'mix-blend-mode', 'transform', 'transform-box', 'translate', 'rotate', 'scale', 'transform-origin', 'backface-visibility',
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'font-variant-numeric', 'font-variant-caps', 'text-decoration-line', 'text-decoration-color', 'text-decoration-style', 'text-shadow', 'white-space', 'text-overflow', 'line-clamp', '-webkit-text-stroke-width', '-webkit-text-stroke-color', 'paint-order',
  'd', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'fill-opacity', 'stroke-opacity', 'fill-rule', 'vector-effect', 'stop-color', 'stop-opacity', 'text-anchor',
]);

/** Whether a value is read from the element it is written on, and has no meaning in a style that is handed on. */
export const isOfElement = (property: string, value: readonly Part[]): boolean =>
  /^(?:transition-(?:property|duration)|animation-name|backdrop-filter|mask-image|clip-path|grid-.*|scroll-snap-.*)$/.test(property) || (property === 'background-clip' && value.some((part) => part.type === 'word' && part.text === 'text'));

const UNKNOWN = warning('React Native has no style for it');

/** What to say of a property a style sheet sets; null for one that is written, or that means nothing here. */
export function lossOf(property: string): Lost | null {
  if (READ.has(property)) return null;
  const known = LOST[property];
  if (known) return known;
  if (ELSEWHERE.test(property)) return null;
  return SILENT.test(property) ? null : UNKNOWN;
}

/** Whether a phone shows no difference with it or without it: nothing is lost when the condition it stands under is not known. */
export const isUnseen = (property: string): boolean => /^(?:cursor|will-change|resize|touch-action|scrollbar-.*|overscroll-.*|scroll-behavior|page-break-.*|break-.*)$/.test(property);

/** `float: none`, `order: 0`, `object-position: center`: what a phone does anyway. */
export const saysNothing = (property: string, value: readonly Part[]): boolean =>
  property === 'object-position'
    ? value.every((part) => (part.type === 'word' && part.text === 'center') || (part.type === 'number' && part.value === 50 && part.unit === '%'))
    : value.every((part) => (part.type === 'number' && part.value === 0) || (part.type === 'word' && /^(?:none|auto|normal|initial|unset|inherit|flat)$/.test(part.text)));
