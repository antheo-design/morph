import { attributeOf } from '../../elements/file.js';
import { onlyWord, type Part } from '../css/value.js';
import type { LookElement } from '../read/tree.js';
import type { Reading } from './reading.js';

/** What `::before` and `::after` hold: words, or nothing but a box to paint. Null when there is no such part. */
export function contentOf(r: Reading): string | null {
  if (r.word('display') === 'none' || isUnseen(r)) return null;
  const value = r.winner('content') ? r.value('content') : [];
  if (!value.length || /^(?:none|normal|initial|unset)$/.test(onlyWord(value) ?? '')) return null;
  const words: string[] = [];
  for (const part of value) {
    if (part.type === 'string') words.push(part.text);
    else if (part.type === 'word' && /^(?:open|close)-quote$/.test(part.text)) words.push(quoteOf(r, part.text === 'open-quote'));
    else if (part.type === 'slash') break;
    else return lost(r, part);
  }
  return words.join('');
}

/** The mark a browser puts around a `<q>`: single ones inside another. */
function quoteOf(r: Reading, opens: boolean): string {
  if (r.word('quotes') === 'none') return '';
  let isInside = false;
  for (let at = r.at.element.parent; at; at = at.parent) if (at.tag === 'q') isInside = !isInside;
  return isInside ? (opens ? '\u2018' : '\u2019') : opens ? '\u201c' : '\u201d';
}

function lost(r: Reading, part: Part): null {
  r.lose('content', part.type === 'call' && part.name === 'attr' ? 'the words of an attribute are not put in front of or after an element here: write them as text in it' : 'only words can stand in front of or after an element here: write what it shows as an element');
  return null;
}

const isUnseen = (r: Reading): boolean => r.number('opacity') === 0 && !r.at.cascade.mentions(r.at.element, 'transition-property', r.at.part) && !r.at.cascade.mentions(r.at.element, 'animation-name', r.at.part);

/** Whether such a part does anything: `after:content-[''] after:table` only holds floats together. */
export function draws(r: Reading): boolean {
  const content = contentOf(r);
  if (content === null) return false;
  if (content || takesTouches(r)) return true;
  return r.colour('background-color') !== 'transparent' || r.word('background-image') !== 'none' || r.word('box-shadow') !== 'none' || hasEdge(r) || !/^(?:none|)$/.test(r.word('backdrop-filter') || (r.value('backdrop-filter').length ? 'some' : ''));
}

/** `after:absolute after:inset-0` in the link of a card, `before:-inset-3` on a small button: nobody sees it, and it is pressed where the element itself is not. */
function takesTouches(r: Reading): boolean {
  const { element, part } = r.at;
  const says = (property: string): boolean => !!r.winner(property) && r.word(property) !== 'auto';
  const isLarge = ([start, end, size]: readonly [string, string, string]): boolean => (says(start) && says(end)) || says(size);
  if (!part || !isPressed(element) || !/^(?:absolute|fixed)$/.test(r.word('position')) || r.word('pointer-events') === 'none') return false;
  if (!isLarge(['left', 'right', 'width']) || !isLarge(['top', 'bottom', 'height'])) return false;
  const isPlaced = r.with(element).word('position') !== 'static';
  return !isPlaced || SIDES.some((side) => { const points = r.points(side); return points !== null && points < 0; });
}

/** Whether a press on an element does something: what it draws is all part of it. */
export const isPressed = ({ tag, source }: LookElement): boolean => /^(?:button|a|label)$/.test(tag ?? '') || (!!source && !!attributeOf(source.node, 'onClick'));

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

const hasEdge = (r: Reading): boolean => ['top', 'right', 'bottom', 'left'].some((side) => !/^(?:none|hidden)$/.test(r.word(`border-${side}-style`)) && r.points(`border-${side}-width`) !== 0);

/** Whether it stands in the line of the words beside it, as a star after a label does. */
export const isInline = (r: Reading): boolean => !!contentOf(r) && !/^(?:absolute|fixed)$/.test(r.word('position')) && /^inline$/.test(r.word('display')) && r.colour('background-color') === 'transparent' && !hasEdge(r);
