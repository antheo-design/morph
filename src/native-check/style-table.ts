import { phoneReadsColour, unreadFunction } from './colours.js';
import { parsedTextProblem, unreadUnit } from './parsed-styles.js';
import { table } from './table.js';

/**
 * What React Native reads as the value of each style property (0.88, StyleSheetTypes), so that a value it would ignore
 * is found before a phone ignores it:
 *
 *   number      a plain number; `'12px'` is dropped
 *   length      a number, `'50%'` or `'auto'`; `'24px'`, `'2rem'`, `'50vw'` and `calc()` are dropped
 *   gap         a number or `'50%'`
 *   radius      a number or `'50%'`, and no number written as text
 *   colour      a string colours.ts accepts, or a platform colour object
 *   ratio       a number, `'16/9'` or `'auto'`, and not both
 *   text        a string React Native parses itself (shadows, gradients, filters, transforms): parsed-styles.ts
 *   a list      one of these words, or numbers
 */
type Rule = 'number' | 'length' | 'gap' | 'radius' | 'colour' | 'ratio' | 'text' | 'name' | 'boolean' | 'any' | readonly (string | number)[];

const SIDES = ['', 'Top', 'Right', 'Bottom', 'Left', 'Start', 'End'] as const;
const LOGICAL = ['Block', 'BlockStart', 'BlockEnd', 'Inline', 'InlineStart', 'InlineEnd'] as const;
const CORNERS = ['', 'TopLeft', 'TopRight', 'BottomLeft', 'BottomRight', 'TopStart', 'TopEnd', 'BottomStart', 'BottomEnd', 'StartStart', 'StartEnd', 'EndStart', 'EndEnd'] as const;

const rules: Record<string, Rule> = table<Rule>({
  // layout
  display: ['none', 'flex', 'contents'],
  position: ['absolute', 'relative', 'static'],
  overflow: ['visible', 'hidden', 'scroll'],
  direction: ['inherit', 'ltr', 'rtl'],
  boxSizing: ['border-box', 'content-box'],
  flexDirection: ['row', 'row-reverse', 'column', 'column-reverse'],
  flexWrap: ['wrap', 'nowrap', 'wrap-reverse'],
  justifyContent: ['flex-start', 'flex-end', 'center', 'space-between', 'space-around', 'space-evenly'],
  alignItems: ['flex-start', 'flex-end', 'center', 'stretch', 'baseline'],
  alignSelf: ['auto', 'flex-start', 'flex-end', 'center', 'stretch', 'baseline'],
  alignContent: ['flex-start', 'flex-end', 'center', 'stretch', 'space-between', 'space-around', 'space-evenly'],
  aspectRatio: 'ratio',
  // looks
  backfaceVisibility: ['visible', 'hidden'],
  borderCurve: ['circular', 'continuous'],
  borderStyle: ['solid', 'dotted', 'dashed'],
  outlineStyle: ['solid', 'dotted', 'dashed'],
  pointerEvents: ['auto', 'none', 'box-none', 'box-only'],
  cursor: ['auto', 'pointer'],
  isolation: ['auto', 'isolate'],
  mixBlendMode: ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'plus-lighter'],
  shadowOffset: 'any',
  // text
  fontFamily: 'name',
  fontStyle: ['normal', 'italic'],
  fontWeight: ['normal', 'bold', '100', '200', '300', '400', '500', '600', '700', '800', '900', 100, 200, 300, 400, 500, 600, 700, 800, 900, 'ultralight', 'thin', 'light', 'medium', 'regular', 'semibold', 'condensedBold', 'condensed', 'heavy', 'black'],
  fontVariant: 'any',
  fontVariationSettings: 'any',
  includeFontPadding: 'boolean',
  textAlign: ['auto', 'left', 'right', 'center', 'justify', 'start', 'end'],
  textAlignVertical: ['auto', 'top', 'bottom', 'center'],
  textDecorationLine: ['none', 'underline', 'line-through', 'underline line-through'],
  textDecorationStyle: ['solid', 'double', 'dotted', 'dashed', 'wavy'],
  textShadowOffset: 'any',
  textTransform: ['none', 'capitalize', 'uppercase', 'lowercase'],
  userSelect: ['auto', 'text', 'none', 'contain', 'all'],
  verticalAlign: ['auto', 'top', 'bottom', 'middle'],
  writingDirection: ['auto', 'ltr', 'rtl'],
  // pictures
  resizeMode: ['cover', 'contain', 'stretch', 'repeat', 'center', 'none'],
  objectFit: ['cover', 'contain', 'fill', 'scale-down', 'none'],
  tintColor: 'colour',
  overlayColor: 'colour',
});

const set = (rule: Rule, names: readonly string[]): void => {
  for (const name of names) rules[name] = rule;
};
const cased = (stem: string, parts: readonly string[], tail = ''): string[] => parts.map((p) => `${stem}${p}${tail}`);

set('length', ['width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'flexBasis', 'top', 'right', 'bottom', 'left', 'start', 'end']);
set('length', ['inset', ...cased('inset', LOGICAL)]);
for (const box of ['margin', 'padding']) set('length', [...cased(box, SIDES), ...cased(box, LOGICAL), `${box}Horizontal`, `${box}Vertical`]);
set('gap', ['gap', 'rowGap', 'columnGap']);
set('radius', cased('border', CORNERS, 'Radius'));
set('number', ['flex', 'flexGrow', 'flexShrink', 'zIndex', 'opacity', 'elevation', 'outlineOffset', 'outlineWidth', 'shadowOpacity', 'shadowRadius', 'fontSize', 'letterSpacing', 'lineHeight', 'textShadowRadius', ...cased('border', SIDES, 'Width')]);
set('colour', ['color', 'backgroundColor', 'outlineColor', 'shadowColor', 'textDecorationColor', 'textShadowColor', 'borderBlockColor', 'borderBlockStartColor', 'borderBlockEndColor', ...cased('border', SIDES, 'Color')]);
set('text', ['boxShadow', 'filter', 'transform', 'transformOrigin']);
for (const part of ['Image', 'Size', 'Position', 'Repeat']) set('text', [`background${part}`, `experimental_background${part}`]);

/** Style properties of React Native 0.88 with the values each takes. */
export const STYLE_RULES: Readonly<Record<string, Rule>> = rules;

/** The CSS animation and transition properties Reanimated 4 adds to the style of its own elements. */
export const REANIMATED_STYLE: ReadonlySet<string> = new Set([
  'animationName', 'animationDuration', 'animationDelay', 'animationTimingFunction', 'animationIterationCount', 'animationDirection', 'animationFillMode', 'animationPlayState', 'animation',
  'transitionProperty', 'transitionDuration', 'transitionDelay', 'transitionTimingFunction', 'transitionBehavior', 'transition',
]);

/** The sizes a width or height takes besides numbers, percentages and `auto`. */
const SIZE_WORDS = new Set(['max-content', 'fit-content', 'stretch']);
const SIZES = new Set(['width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight']);

/** `'16/9'`, `'1.5'`, `'auto'`. The two together (`'auto 16/9'`) are CSS that React Native does not have. */
function readsRatio(value: string): boolean {
  const parts = value.split('/').map((p) => p.trim());
  return parts.includes('auto') || (parts.length < 3 && parts.every((p) => !Number.isNaN(Number(p))));
}

const NUMERIC = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const PERCENT = /^[-+]?(?:\d+\.?\d*|\.\d+)%$/;

/**
 * Why React Native drops a style value, as the end of a sentence (`'2rem' is not a length React Native reads`), or
 * null when it reads it. `value` is what the style holds: a number or a string; objects and arrays are left alone.
 */
export function styleValueProblem(property: string, value: string | number): string | null {
  const rule = STYLE_RULES[property];
  if (!rule || rule === 'any') return null;
  const shown = `'${String(value).slice(0, 60)}'`;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return `${String(value)} is not a number a style can hold`;
    if (rule === 'name' || rule === 'boolean' || rule === 'text') return `${value} is a number where ${property} takes ${rule === 'boolean' ? 'true or false' : 'text'}`;
    if (Array.isArray(rule)) return rule.includes(value) ? null : `${value} is not a value of ${property}`;
    return null;
  }
  if (rule === 'name') return value.includes(',') ? `${shown} is a list of fonts, and React Native takes one name` : unreadFunction(value) ? `${shown} is a CSS function React Native does not read` : null;
  if (rule === 'colour') return phoneReadsColour(value) ? null : `${shown} is not a colour React Native reads`;
  const fn = unreadFunction(value);
  if (fn) return `${fn}() is a CSS function React Native does not read`;
  if (rule === 'number') return NUMERIC.test(value) ? `${shown} is text where ${property} takes a number` : `${shown} is not a number, and ${property} takes only numbers`;
  if (rule === 'length') return value === 'auto' || PERCENT.test(value) || NUMERIC.test(value) || (SIZES.has(property) && SIZE_WORDS.has(value)) ? null : `${shown} is not a length React Native reads`;
  if (rule === 'radius') return PERCENT.test(value) ? null : `${shown} is not a radius React Native reads`;
  if (rule === 'gap') return PERCENT.test(value) || NUMERIC.test(value) ? null : `${shown} is not a length React Native reads`;
  if (rule === 'boolean') return `${shown} is text where ${property} takes true or false`;
  if (rule === 'text') return parsedTextProblem(property, value);
  if (rule === 'ratio') return readsRatio(value) ? null : `${shown} is not a ratio React Native reads: it takes a number, '16/9' or 'auto'`;
  return (rule as readonly (string | number)[]).includes(value) ? null : `${shown} is not a value of ${property} in React Native`;
}

/** Stands in a text where a value goes that only the running code knows: `${size}px` is a HOLE and `px`. */
export const HOLE = '\u0000';

/**
 * Why a text with holes in it is dropped whatever fills them, as the end of a sentence: `…px` is never a length React
 * Native reads. Null when it may be read. `problemOf` answers for one text without holes.
 */
function joinedProblem(text: string, problemOf: (text: string) => string | null): string | null {
  let found: string | null = null;
  for (const value of ['1', '50%', '1deg']) {
    const filled = text.replaceAll(HOLE, value);
    found = problemOf(filled);
    if (found === null) return null;
    found = found.replace(filled, text.replaceAll(HOLE, '…'));
  }
  return found;
}

/** styleValueProblem for a text with holes in it. What it says goes on from the property's name when it starts with a verb. */
export function joinedValueProblem(property: string, text: string): string | null {
  const rule = STYLE_RULES[property];
  if (!rule || rule === 'any') return null;
  const fn = unreadFunction(text);
  if (fn) return `is written with ${fn}(), which React Native does not read`;
  if (rule === 'text') {
    const unit = unreadUnit(text);
    return unit ? `has a length in ${unit}, which React Native does not read` : null;
  }
  return rule === 'number' || rule === 'length' || rule === 'gap' || rule === 'radius' ? joinedProblem(text, (filled) => styleValueProblem(property, filled)) : null;
}

/** transformProblem for a text with holes in it. */
export const joinedTransformProblem = (step: string, text: string): string | null => joinedProblem(text, (filled) => transformProblem(step, filled));

const ANGLE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:deg|rad)$/i;

/** Why React Native refuses one step of a `transform` list, as the end of a sentence, or null when it takes it. */
export function transformProblem(step: string, value: string | number): string | null {
  const shown = typeof value === 'string' ? `'${value.slice(0, 60)}'` : String(value);
  if (/^(?:translate|translateX|translateY)$/.test(step)) return typeof value === 'number' || PERCENT.test(value) ? null : `${shown} is not a distance React Native reads: it takes a number or a percentage`;
  if (/^(?:rotate|rotateX|rotateY|rotateZ|skewX|skewY)$/.test(step)) return typeof value === 'string' && ANGLE.test(value) ? null : `${shown} is not an angle React Native reads: it takes text such as '45deg'`;
  if (/^(?:scale|scaleX|scaleY|perspective)$/.test(step)) return typeof value === 'number' ? null : `${shown} is text where ${step} takes a number`;
  return step === 'matrix' ? null : `${step} is not a transform React Native has`;
}
