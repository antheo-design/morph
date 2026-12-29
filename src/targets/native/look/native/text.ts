import * as t from '@babel/types';
import { likely, onlyWord, round, word } from '../css/value.js';
import { only, quantity } from '../css/quantity.js';
import { cutColour, fillOf, textShadow } from './paint.js';
import type { NativeProperty } from './box.js';
import type { Reading } from './reading.js';
import { bySystem, CSS, codeValue, hasAround, hasCode, numberOf, type NativeValue } from './values.js';
import { running } from './running.js';

/** The style properties of text, which reach the words inside a box as they do on the web. */

/** The height of a line: in points, or as a share of the size of the text it is on. */
export function lineHeight(r: Reading): { points: number } | { factor: number } | { value: NativeValue } | null {
  const value = r.value('line-height');
  const [part] = value;
  if (!part || onlyWord(value) === 'normal') return null;
  if (part.type === 'code' && part.around) {
    const like = likely(part);
    if (like.type === 'number' && like.unit === '') return valueOf(r.ofText(numberOf(part.code, 1.2), 'line-height'));
    return valueOf(like.type === 'number' ? r.length('line-height') : r.lose('line-height', 'whether the variable it comes in is a number or a length shows only when it runs: say what holds without it, as in var(--line, 1.5)'));
  }
  // `lineHeight: tight ? 1.2 : ratio`: React writes a number here as it is, which is a share of the text's size
  if (part.type === 'code' && !part.unit) {
    if (part.number) return valueOf(r.ofText(part.number === 'always' ? part.code : t.logicalExpression('??', part.code, t.numericLiteral(1.2)), 'line-height'));
    return valueOf(r.lose('line-height', 'whether it is a number or a length shows only when it runs: give it a type of number'));
  }
  // a length is worked out where it is said, and handed on as that
  const from = r.setBy('line-height');
  if (hasCode([part])) return valueOf(from.length('line-height'));
  const q = quantity(part, from.measures());
  const factor = only(q, '');
  const share = only(q, '%');
  if (part.type === 'number' ? part.unit === '' : factor !== null && share === null) return factor ? { factor } : null; // a height of nothing keeps `<sup>` from making its line higher: a phone would squash the line to it
  if (share !== null && share !== 0) return valueOf(from.ofText(share / 100, 'line-height'));
  const points = only(q, 'px');
  return points === null ? valueOf(from.length('line-height')) : { points };
}

const valueOf = (value: NativeValue | undefined): { value: NativeValue } | null => (value === undefined ? null : { value });

const height: NativeProperty = (r) => {
  const line = lineHeight(r);
  if (!line) return undefined;
  if ('value' in line) return line.value;
  // half points draw sharp on every phone; finer steps only make lines uneven
  return 'points' in line ? round(line.points, 2) : r.ofText(line.factor, 'line-height');
};

const fontSize: NativeProperty = (r) => {
  const [first] = r.value('font-size');
  // what may be a text is handed over as it is: React Native says so if it is one
  return first?.type === 'code' && !first.unit && !first.number ? (first.text ? r.length('font-size') : codeValue(first.code)) : r.ofText(1, 'font-size');
};

const letterSpacing: NativeProperty = (r) => (onlyWord(r.value('letter-spacing')) ? 0 : r.setBy('letter-spacing').length('letter-spacing'));

/** Names of a phone's own fonts for the families every browser knows. Null is the one it uses anyway. */
const GENERIC: Readonly<Record<string, { ios: string; android: string } | null>> = {
  'ui-sans-serif': null, 'system-ui': null, 'sans-serif': null, '-apple-system': null, blinkmacsystemfont: null, 'segoe ui': null, roboto: null, 'helvetica neue': null, arial: null, 'ui-rounded': { ios: 'ui-rounded', android: 'sans-serif' },
  'ui-monospace': { ios: 'Menlo', android: 'monospace' }, monospace: { ios: 'Menlo', android: 'monospace' }, sfmono_regular: { ios: 'Menlo', android: 'monospace' }, menlo: { ios: 'Menlo', android: 'monospace' }, monaco: { ios: 'Menlo', android: 'monospace' }, consolas: { ios: 'Menlo', android: 'monospace' }, 'courier new': { ios: 'Courier New', android: 'monospace' }, courier: { ios: 'Courier', android: 'monospace' }, 'sfmono-regular': { ios: 'Menlo', android: 'monospace' },
  'ui-serif': { ios: 'Georgia', android: 'serif' }, serif: { ios: 'Georgia', android: 'serif' }, georgia: { ios: 'Georgia', android: 'serif' }, cambria: { ios: 'Georgia', android: 'serif' }, 'times new roman': { ios: 'Times New Roman', android: 'serif' }, times: { ios: 'Times New Roman', android: 'serif' },
  cursive: { ios: 'Snell Roundhand', android: 'cursive' }, fantasy: { ios: 'Papyrus', android: 'casual' },
};

const fontFamily: NativeProperty = (r) => {
  const value = r.value('font-family');
  const names: string[] = [];
  let words: string[] = [];
  const end = (): void => {
    if (words.length) names.push(words.join(' '));
    words = [];
  };
  for (const part of value) {
    if (part.type === 'comma') end();
    else if (part.type === 'string') words.push(part.text);
    else if (part.type === 'word') words.push(part.text);
    // a list of fonts may come from anywhere, and a phone takes one name
    else return part.type === 'code' ? codeValue(t.callExpression(t.identifier(`${CSS}cssFont`), [part.code])) : undefined;
  }
  end();
  const [first] = names;
  if (first === undefined) return undefined;
  const known = GENERIC[first.toLowerCase()];
  if (known === null) return undefined;
  if (known) return bySystem(known.ios, known.android);
  r.lose('font-family', `the font ${first} shows once the app loads it under that name (expo-font)`, 'info');
  return first;
};

const fontWeight: NativeProperty = (r) => {
  const [part] = r.value('font-weight');
  // a phone draws nine weights, and code may say any number, also as a text
  if (part && (part.type === 'code' || hasAround([part]))) return running(r, 'font-weight', [part], 'cssWeight');
  if (part?.type === 'number') return String(Math.min(900, Math.max(100, Math.round(part.value / 100) * 100)));
  return { bold: '700', bolder: '700', lighter: '300', normal: '400' }[word(part) ?? ''];
};

const align: NativeProperty = (r) => ({ center: 'center', right: 'right', end: 'right', left: 'left', justify: 'justify', start: 'auto' })[r.word('text-align')];

/** The lines drawn on the words of an element: its own, and those of the boxes it flows in. */
function decorated(r: Reading): string[] {
  const lines = new Set<string>();
  for (let at: Reading | null = r; at; at = at.around()) {
    for (const part of at.value('text-decoration-line')) {
      const line = word(part);
      if (line === 'underline' || line === 'line-through') lines.add(line);
    }
    // a box out of the flow, or one that stands in a line as a whole, has its own words
    if (/^(?:absolute|fixed)$/.test(at.word('position')) || /^inline-/.test(at.word('display'))) break;
  }
  return [...lines];
}

/** The colour of the words; where they are cut out of a gradient, one of its colours. */
const colour: NativeProperty = (r) => {
  const property = fillOf(r);
  const made = r.colourOf(r.value(property));
  const cut = made?.a === 0 ? cutColour(r) : null;
  return cut ?? r.colour(property);
};

const FIGURES = /^(?:tabular-nums|oldstyle-nums|lining-nums|proportional-nums|small-caps)$/;

export const TEXT: ReadonlyMap<string, NativeProperty> = new Map<string, NativeProperty>([
  ['color', colour],
  ['fontFamily', fontFamily],
  ['fontSize', fontSize],
  ['fontWeight', fontWeight],
  ['fontStyle', (r) => (/^(?:italic|oblique)$/.test(r.word('font-style')) ? 'italic' : 'normal')],
  ['lineHeight', height],
  ['letterSpacing', letterSpacing],
  ['textAlign', align],
  ['textTransform', (r) => (/^(?:uppercase|lowercase|capitalize)$/.test(r.word('text-transform')) ? r.word('text-transform') : 'none')],
  ['fontVariant', (r) => {
    const found = [...r.value('font-variant-numeric'), ...r.value('font-variant-caps')].map(word).filter((w): w is string => w !== null && FIGURES.test(w));
    return found.length ? found : undefined;
  }],
  ['textDecorationLine', (r) => decorated(r).sort((a, b) => b.localeCompare(a)).join(' ') || 'none'],
  ['textDecorationColor', (r) => (decorated(r).length && r.winner('text-decoration-color') && r.word('text-decoration-color') !== 'currentcolor' ? r.colour('text-decoration-color') : undefined)],
  ['textDecorationStyle', (r) => (decorated(r).length && r.word('text-decoration-style') !== 'solid' ? r.word('text-decoration-style') || undefined : undefined)],
  ['textShadowColor', (r) => textShadow(r, 'color')],
  ['textShadowOffset', (r) => textShadow(r, 'offset')],
  ['textShadowRadius', (r) => textShadow(r, 'radius')],
]);

/** The CSS properties behind each, to ask who says it. A child takes all of them over; lines under words are drawn on it too. */
export const SOURCES: Readonly<Record<string, readonly string[]>> = {
  textDecorationLine: ['text-decoration-line'], textDecorationColor: ['text-decoration-color'], textDecorationStyle: ['text-decoration-style'],
  color: ['color'], fontFamily: ['font-family'], fontSize: ['font-size'], fontWeight: ['font-weight'], fontStyle: ['font-style'], lineHeight: ['line-height'], letterSpacing: ['letter-spacing'], textAlign: ['text-align'], textTransform: ['text-transform'], fontVariant: ['font-variant-numeric', 'font-variant-caps'], textShadowColor: ['text-shadow'], textShadowOffset: ['text-shadow'], textShadowRadius: ['text-shadow'],
};
export const PASSED: ReadonlySet<string> = new Set(Object.keys(SOURCES));

/** What a Text looks like when nothing says otherwise. Its size, line and colour are React Native's own, not a page's. */
export const TEXT_DEFAULTS: Readonly<Record<string, string>> = { fontWeight: '"400"', fontStyle: '"normal"', letterSpacing: '0', textAlign: '"auto"', textTransform: '"none"', textDecorationLine: '"none"' };
