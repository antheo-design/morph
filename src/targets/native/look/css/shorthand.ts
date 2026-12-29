import { isColour } from './colour.js';
import { INHERITED, INITIAL } from './defaults.js';
import { byComma, bySlash, likely, onlyWord, word, type Part } from './value.js';

/**
 * Which single properties a CSS declaration sets, and to what. A shorthand is taken apart after its variables are known,
 * because a variable may hold any part of it. Logical sides are written as the sides of a left to right page; whoever
 * prints a side asks `isLogical` to know that it must swap in a right to left one.
 */

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;
const LOGICAL: Readonly<Record<string, readonly string[]>> = {
  inline: ['left', 'right'],
  block: ['top', 'bottom'],
  'inline-start': ['left'],
  'inline-end': ['right'],
  'block-start': ['top'],
  'block-end': ['bottom'],
};
const LOGICAL_CORNERS: Readonly<Record<string, string>> = { 'start-start': 'top-left', 'start-end': 'top-right', 'end-end': 'bottom-right', 'end-start': 'bottom-left' };
const BORDER_KINDS = ['width', 'style', 'color'] as const;
const BACKGROUND = ['background-color', 'background-image', 'background-position', 'background-size', 'background-repeat', 'background-origin', 'background-clip', 'background-attachment'];
const FONT = ['font-style', 'font-variant-caps', 'font-weight', 'font-size', 'line-height', 'font-family'];

type Take = (value: readonly Part[], longhand: string) => readonly Part[] | null;
interface Shorthand {
  sets: readonly string[];
  take: Take;
}

const single = (value: readonly Part[]): readonly Part[] => value;
const w = (text: string): Part[] => [{ type: 'word', text }];
const n = (value: number, unit = ''): Part[] => [{ type: 'number', value, unit }];

/** One to four values around a box: the missing ones repeat the opposite side. */
function around(names: readonly string[]): Take {
  return (value, longhand) => {
    const at = names.indexOf(longhand);
    const given = value[at] ?? value[[0, 0, 0, 1][at] ?? 0] ?? value[0];
    return given ? [given] : null;
  };
}

/** Two values, start and end; one alone is both. */
const pair = (names: readonly string[]): Take => (value, longhand) => {
  const given = value[names.indexOf(longhand)] ?? value[0];
  return given ? [given] : null;
};

const LINE_STYLES = /^(?:none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset|wavy)$/;

/** `1px solid red` in any order; what is not said goes back to its first value. */
const line: Take = (value, longhand) => {
  if (value.length === 1 && /^(?:inherit|initial|unset|revert|revert-layer)$/.test(onlyWord(value) ?? '')) return value;
  const kind = longhand.slice(longhand.lastIndexOf('-') + 1);
  const isStyle = (p: Part): boolean => p.type === 'word' && LINE_STYLES.test(p.text.toLowerCase());
  const isWidth = (part: Part, p = likely(part)): boolean => p.type === 'number' || (p.type === 'code' && !!p.unit) || (p.type === 'call' && /^(?:calc|min|max|clamp|)$/.test(p.name)) || (p.type === 'word' && /^(?:thin|medium|thick)$/i.test(p.text));
  if (kind === 'style') return value.filter(isStyle).slice(0, 1).concat(value.some(isStyle) ? [] : w('none'));
  if (kind === 'width') return value.filter((p) => isWidth(p)).slice(0, 1).concat(value.some((p) => isWidth(p)) ? [] : w('medium'));
  const colour = value.filter((p) => !isStyle(p) && !isWidth(p));
  return colour.length ? colour : w('currentcolor');
};

const flex: Take = (value, longhand) => {
  const key = onlyWord(value);
  const [grow, shrink, basis] = key === 'none' ? [n(0), n(0), w('auto')] : key === 'auto' ? [n(1), n(1), w('auto')] : key === 'initial' ? [n(0), n(1), w('auto')] : flexParts(value);
  return longhand === 'flex-grow' ? grow : longhand === 'flex-shrink' ? shrink : basis;
};

function flexParts(value: readonly Part[]): [Part[], Part[], Part[]] {
  const numbers = value.map((own) => ({ own, p: likely(own) })).filter(({ p }) => p.type === 'number' && p.unit === '').map(({ own }) => own);
  const basis = value.filter((p) => !numbers.includes(p));
  const [grow, shrink] = numbers;
  return [grow ? [grow] : n(1), shrink ? [shrink] : n(1), basis.length ? basis : numbers.length ? n(0, '%') : w('auto')];
}

const POSITIONS = /^(?:left|right|top|bottom|center)$/;

const isPicture = (own: Part, p = likely(own)): boolean => (p.type === 'call' && (/gradient$/.test(p.name) || p.name === 'url' || p.name === 'image-set')) || word(p) === 'none';

/** The top left corner. One number alone would leave the other in the middle. */
const CORNER: Part[] = [...n(0, '%'), ...n(0, '%')];

const background: Take = (value, longhand) => {
  const layers = byComma(value);
  const of = (layer: readonly Part[], last: boolean): Part[] => {
    const [before = [], size = []] = bySlash(layer);
    const sizes = size.filter((p) => p.type === 'number' || (p.type === 'call' && !isPicture(p) && !isColour(p)) || /^(?:auto|cover|contain)$/.test(word(p) ?? ''));
    const rest = [...before, ...size.filter((p) => !sizes.includes(p))];
    const image: Part[] = rest.filter((p) => isPicture(p));
    const repeat = rest.filter((p) => /^(?:repeat|no-repeat|repeat-x|repeat-y|space|round)$/.test(word(p) ?? ''));
    const box = rest.filter((p) => /^(?:border-box|padding-box|content-box|text)$/.test(word(p) ?? ''));
    const attachment = rest.filter((p) => /^(?:scroll|fixed|local)$/.test(word(p) ?? ''));
    const position = rest.filter((p) => p.type === 'number' || (p.type === 'call' && !image.includes(p) && !isColour(p)) || POSITIONS.test(word(p) ?? ''));
    switch (longhand) {
      case 'background-image':
        // a text that is only known when it runs may well be a picture: it is none that is left out without a word
        return image.length ? image : !last && rest.some((p) => p.type === 'code' && p.text) ? rest.filter((p) => p.type === 'code') : w('none');
      case 'background-size':
        return sizes.length ? sizes : w('auto');
      case 'background-repeat':
        return repeat.length ? repeat : w('repeat');
      case 'background-position':
        return position.length ? position : CORNER;
      case 'background-clip':
        return box.slice(-1).length ? box.slice(-1) : w('border-box');
      case 'background-origin':
        return box.slice(0, 1).length ? box.slice(0, 1) : w('padding-box');
      case 'background-attachment':
        return attachment.length ? attachment : w('scroll');
      default: {
        const colour = rest.filter((p) => ![image, repeat, box, attachment, position].some((l) => l.includes(p)));
        return last && colour.length ? colour : w('transparent');
      }
    }
  };
  if (longhand === 'background-color') return of(layers[layers.length - 1] ?? [], true);
  return layers.flatMap((layer, i) => [...(i ? [{ type: 'comma' } as const] : []), ...of(layer, i === layers.length - 1)]);
};

const MASK: Readonly<Record<string, Part[]>> = { image: w('none'), position: CORNER, size: w('auto'), repeat: w('repeat'), origin: w('border-box'), clip: w('border-box'), composite: w('add'), mode: w('match-source') };

/** `mask`: as a background, with how a layer goes together with the next ones, and what of its picture counts. */
const mask: Take = (value, longhand) =>
  byComma(value).flatMap((layer, i): Part[] => {
    const kind = longhand.slice('mask-'.length);
    const is = (words: RegExp): Part[] => layer.filter((p) => words.test(word(p) ?? ''));
    const boxes = is(/^(?:border|padding|content|fill|stroke|view)-box$/);
    const found = kind === 'composite' ? is(/^(?:add|subtract|intersect|exclude)$/)
      : kind === 'mode' ? is(/^(?:alpha|luminance|match-source)$/)
      : kind === 'origin' ? boxes.slice(0, 1)
      : kind === 'clip' ? [...is(/^no-clip$/), ...boxes.slice(-1)].slice(0, 1)
      : (background(layer, `background-${kind}`) ?? []);
    return [...(i ? [{ type: 'comma' } as const] : []), ...(found.length ? found : (MASK[kind] ?? []))];
  });

/** The words of `-webkit-mask-composite` in those of `mask-composite`. */
const COMPOSITES: Readonly<Record<string, string>> = { 'source-over': 'add', 'source-in': 'intersect', 'source-out': 'subtract', xor: 'exclude' };

const font: Take = (value, longhand) => {
  const at = value.findIndex((p) => p.type === 'number' && p.unit !== '');
  if (at === -1) return onlyWord(value) === 'inherit' ? value : null;
  const before = value.slice(0, at);
  const after = value.slice(at + 1);
  const slash = after[0]?.type === 'slash';
  if (longhand === 'font-size') return value.slice(at, at + 1);
  if (longhand === 'line-height') return slash ? after.slice(1, 2) : w('normal');
  if (longhand === 'font-family') return after.slice(slash ? 2 : 0);
  if (longhand === 'font-style') return before.filter((p) => /^(?:italic|oblique)$/.test(word(p) ?? '')).concat(before.some((p) => /^(?:italic|oblique)$/.test(word(p) ?? '')) ? [] : w('normal'));
  if (longhand === 'font-weight') return before.filter((p) => p.type === 'number' || /^(?:bold|bolder|lighter)$/.test(word(p) ?? '')).concat(before.some((p) => p.type === 'number' || /^(?:bold|bolder|lighter)$/.test(word(p) ?? '')) ? [] : n(400));
  return before.filter((p) => word(p) === 'small-caps').concat(before.some((p) => word(p) === 'small-caps') ? [] : w('normal'));
};

const decoration: Take = (value, longhand) => {
  const lines = value.filter((p) => /^(?:underline|overline|line-through|none)$/.test(word(p) ?? ''));
  const style = value.filter((p) => /^(?:solid|double|dotted|dashed|wavy)$/.test(word(p) ?? ''));
  const thickness = value.filter((p) => p.type === 'number' || /^(?:from-font|auto)$/.test(word(p) ?? ''));
  if (longhand === 'text-decoration-line') return lines.length ? lines : w('none');
  if (longhand === 'text-decoration-style') return style.length ? style : w('solid');
  if (longhand === 'text-decoration-thickness') return thickness.length ? thickness : w('auto');
  const colour = value.filter((p) => !lines.includes(p) && !style.includes(p) && !thickness.includes(p));
  return colour.length ? colour : w('currentcolor');
};

const lines: Take = (value, longhand) => {
  const [start = [], end] = bySlash(value);
  if (longhand.endsWith('-start')) return start;
  return end ?? (start.length === 1 && start[0]?.type === 'word' && !/^(?:auto|span)$/.test(start[0].text) ? start : w('auto'));
};

const isTime = (part: Part, p = likely(part)): boolean => (p.type === 'number' || p.type === 'code' ? /^m?s$/.test(p.unit ?? '') : p.type === 'call' && p.name === 'calc' && p.args.some((a) => isTime(a)));
const isEasing = (part: Part, p = likely(part)): boolean => (p.type === 'call' ? /^(?:cubic-bezier|steps|linear)$/.test(p.name) : /^(?:ease(?:-in|-out|-in-out)?|linear|step-start|step-end)$/.test(word(p) ?? ''));

/** `transition` and `animation`: lists of which every entry sets each part, the first time being how long and the second how late. */
function timed(kinds: Readonly<Record<string, (p: Part) => boolean>>, rest: string, first: Readonly<Record<string, Part[]>>): Take {
  return (value, longhand) => {
    const kind = longhand.slice(longhand.indexOf('-') + 1);
    return byComma(value).flatMap((layer, i): Part[] => {
      const times = layer.filter((p) => isTime(p));
      const isKind = (p: Part): boolean => isTime(p) || Object.values(kinds).some((is) => is(p));
      // `width var(--time) var(--ease)`, of which nothing says what they are: without a time nothing would move, so one is
      // that, and the next to something that has its name is the curve
      const open = layer.filter((p) => likely(p).type === 'code' && !isKind(p));
      const named = layer.find((p) => !isKind(p) && !open.includes(p));
      // one text by itself (`transition: how`) can say anything, what moves included
      const isWhole = layer.length === 1 && open.length === 1;
      if (!times.length && open[0] && !isWhole) times.push(...open.splice(0, 1));
      const curve = named && !layer.some((p) => isEasing(p)) ? open.splice(0, 1) : [];
      let found: Part[];
      if (kind === 'duration') found = times.slice(0, 1);
      else if (kind === 'delay') found = times.slice(1, 2);
      else if (kind === rest) found = named ? [named] : open.slice(0, 1);
      else if (kind === 'timing-function' && curve.length) found = curve;
      else found = layer.filter((p) => kinds[kind]?.(p)).slice(0, 1);
      return [...(i ? [{ type: 'comma' } as const] : []), ...(found.length ? found : (first[kind] ?? n(0, 's')))];
    });
  };
}

const transition = timed({ 'timing-function': isEasing, behavior: (p) => /^(?:normal|allow-discrete)$/.test(word(p) ?? '') }, 'property', { property: w('all'), 'timing-function': w('ease'), behavior: w('normal') });
const animation = timed(
  {
    'timing-function': isEasing,
    'iteration-count': (p) => word(p) === 'infinite' || (p.type === 'number' && p.unit === ''),
    direction: (p) => /^(?:normal|reverse|alternate|alternate-reverse)$/.test(word(p) ?? ''),
    'fill-mode': (p) => /^(?:none|forwards|backwards|both)$/.test(word(p) ?? ''),
    'play-state': (p) => /^(?:running|paused)$/.test(word(p) ?? ''),
  },
  'name',
  { name: w('none'), 'timing-function': w('ease'), 'iteration-count': n(1), direction: w('normal'), 'fill-mode': w('none'), 'play-state': w('running') },
);

const SHORTHANDS = new Map<string, Shorthand>();
const add = (name: string, sets: readonly string[], take: Take): void => void SHORTHANDS.set(name, { sets, take });

for (const box of ['margin', 'padding', 'scroll-margin', 'scroll-padding']) {
  const names = SIDES.map((s) => `${box}-${s}`);
  add(box, names, around(names));
  for (const [logical, sides] of Object.entries(LOGICAL)) {
    const own = sides.map((s) => `${box}-${s}`);
    add(`${box}-${logical}`, own, pair(own));
  }
}
add('inset', SIDES, around(SIDES));
for (const [logical, sides] of Object.entries(LOGICAL)) add(`inset-${logical}`, sides, pair(sides));
for (const kind of BORDER_KINDS) {
  const names = SIDES.map((s) => `border-${s}-${kind}`);
  add(`border-${kind}`, names, around(names));
  for (const [logical, sides] of Object.entries(LOGICAL)) {
    const own = sides.map((s) => `border-${s}-${kind}`);
    add(`border-${logical}-${kind}`, own, pair(own));
  }
}
add('border', SIDES.flatMap((s) => BORDER_KINDS.map((k) => `border-${s}-${k}`)), line);
for (const side of SIDES) add(`border-${side}`, BORDER_KINDS.map((k) => `border-${side}-${k}`), line);
for (const [logical, sides] of Object.entries(LOGICAL)) add(`border-${logical}`, sides.flatMap((s) => BORDER_KINDS.map((k) => `border-${s}-${k}`)), line);
{
  const names = CORNERS.map((c) => `border-${c}-radius`);
  const four = around(names);
  // `10px / 20px`: a corner that is not a part of a circle, which a phone has no word for; its width stands for both
  add('border-radius', names, (value, longhand) => {
    const [across = [], down] = bySlash(value);
    const own = four(across, longhand);
    const other = down ? four(down, longhand) : null;
    return own && other ? [...own, ...other] : own;
  });
  for (const [logical, corner] of Object.entries(LOGICAL_CORNERS)) add(`border-${logical}-radius`, [`border-${corner}-radius`], single);
}
add('outline', ['outline-width', 'outline-style', 'outline-color'], line);
add('background', BACKGROUND, background);
add('flex', ['flex-grow', 'flex-shrink', 'flex-basis'], flex);
add('flex-flow', ['flex-direction', 'flex-wrap'], (value, longhand) => {
  const own = value.filter((p) => /wrap/.test(word(p) ?? '') === (longhand === 'flex-wrap'));
  return own.length ? own : w(longhand === 'flex-wrap' ? 'nowrap' : 'row');
});
for (const name of ['gap', 'grid-gap']) add(name, ['row-gap', 'column-gap'], pair(['row-gap', 'column-gap']));
add('grid-row-gap', ['row-gap'], single);
add('grid-column-gap', ['column-gap'], single);
add('overflow', ['overflow-x', 'overflow-y'], pair(['overflow-x', 'overflow-y']));
add('overflow-inline', ['overflow-x'], single);
add('overflow-block', ['overflow-y'], single);
add('inline-size', ['width'], single);
add('block-size', ['height'], single);
for (const limit of ['min', 'max']) {
  add(`${limit}-inline-size`, [`${limit}-width`], single);
  add(`${limit}-block-size`, [`${limit}-height`], single);
}
add('transition', ['transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay', 'transition-behavior'], transition);
add('animation', ['animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay', 'animation-iteration-count', 'animation-direction', 'animation-fill-mode', 'animation-play-state'], animation);
add('font', FONT, font);
add('text-decoration', ['text-decoration-line', 'text-decoration-style', 'text-decoration-color', 'text-decoration-thickness'], decoration);
add('list-style', ['list-style-type', 'list-style-position', 'list-style-image'], (value, longhand) => {
  const position = value.filter((p) => /^(?:inside|outside)$/.test(word(p) ?? ''));
  const image: Part[] = value.filter((p) => p.type === 'call');
  if (longhand === 'list-style-position') return position.length ? position : w('outside');
  if (longhand === 'list-style-image') return image.length ? image : w('none');
  const type = value.filter((p) => !position.includes(p) && !image.includes(p));
  return type.length ? type : w('disc');
});
for (const [name, first, second] of [['place-items', 'align-items', 'justify-items'], ['place-content', 'align-content', 'justify-content'], ['place-self', 'align-self', 'justify-self']] as const) add(name, [first, second], pair([first, second]));
for (const axis of ['column', 'row']) add(`grid-${axis}`, [`grid-${axis}-start`, `grid-${axis}-end`], lines);
add('grid-template', ['grid-template-rows', 'grid-template-columns', 'grid-template-areas'], (value, longhand) => {
  if (onlyWord(value) === 'none') return w('none');
  const [first = [], columns = []] = bySlash(value);
  if (longhand === 'grid-template-columns') return columns.length ? columns : w('none');
  const areas = first.filter((p) => p.type === 'string');
  if (longhand === 'grid-template-areas') return areas.length ? areas : w('none');
  if (!areas.length) return first;
  // `'pic name' auto 'pic bio' 1fr`: the height of each row is written after its parts
  return first.flatMap((p, i): Part[] => (p.type !== 'string' ? [p] : first[i + 1] === undefined || first[i + 1]?.type === 'string' ? w('auto') : []));
});
add('grid-area', ['grid-row-start', 'grid-column-start', 'grid-row-end', 'grid-column-end'], (value, longhand) => {
  const given = bySlash(value);
  const at = ['grid-row-start', 'grid-column-start', 'grid-row-end', 'grid-column-end'].indexOf(longhand);
  return given[at] ?? (given[0]?.length === 1 && word(given[0][0]) !== 'auto' && given[0][0]?.type === 'word' ? given[0] : w('auto'));
});
add('-webkit-line-clamp', ['line-clamp'], single);
add('-webkit-user-select', ['user-select'], single);
add('-webkit-box-decoration-break', ['box-decoration-break'], single);
add('-webkit-appearance', ['appearance'], single);
// without a width there is no outline, unlike with a border
add('-webkit-text-stroke', ['-webkit-text-stroke-width', '-webkit-text-stroke-color'], (value, longhand) => {
  const own = line(value, longhand);
  const isMissing = longhand.endsWith('width') && !value.some((p) => word(p) === 'medium') && own?.length === 1 && own.every((p) => word(p) === 'medium');
  return isMissing ? n(0) : own;
});
add('-webkit-backdrop-filter', ['backdrop-filter'], single);
add('-webkit-background-clip', ['background-clip'], single);
for (const name of ['mask', '-webkit-mask']) add(name, Object.keys(MASK).map((kind) => `mask-${kind}`), mask);
for (const kind of ['image', 'position', 'size', 'repeat', 'origin', 'clip']) add(`-webkit-mask-${kind}`, [`mask-${kind}`], single);
add('-webkit-mask-composite', ['mask-composite'], (value) => value.map((p) => (p.type === 'word' ? { ...p, text: COMPOSITES[p.text.toLowerCase()] ?? p.text } : p)));
add('word-wrap', ['overflow-wrap'], single);
add('text-wrap-mode', ['white-space'], single);

// `all: unset` takes away whatever any other rule says of an element, except which way its text runs
add('all', [...new Set([...SHORTHANDS.values()].flatMap(({ sets }) => sets).concat(Object.keys(INITIAL), [...INHERITED], ['transform', 'translate', 'rotate', 'scale', 'filter', 'backdrop-filter', 'clip-path', 'aspect-ratio', 'object-fit', 'float', 'clear', 'content', 'zoom', 'mix-blend-mode', 'vertical-align', 'appearance']))].filter((name) => name !== 'direction' && name !== 'overflow'), () => null);

/** The single properties a declaration by this name sets. */
export function longhandsOf(name: string): readonly string[] {
  return SHORTHANDS.get(name)?.sets ?? [name];
}

/** What a declaration sets one of its single properties to; null when the value does not fit the property. */
export function longhandValue(name: string, value: readonly Part[], longhand: string): readonly Part[] | null {
  const shorthand = SHORTHANDS.get(name);
  if (!shorthand) return value;
  if (value.length === 1 && /^(?:inherit|initial|unset|revert|revert-layer)$/.test(onlyWord(value) ?? '')) return value;
  return shorthand.take(value, longhand);
}

/** Whether a declaration names a side by where a line of text starts or ends, which swaps in a right to left language. */
export const isLogical = (name: string): boolean => /-inline-(?:start|end)|-(?:start|end)-(?:start|end)-radius$/.test(name);
