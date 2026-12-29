import type { TextStyle, ViewStyle } from 'react-native';

type Side = `${'margin' | 'padding'}${'Top' | 'Bottom' | 'Left' | 'Right'}`;
type Look = { text?: TextStyle; /** its size as a share of the text around it */ size?: number; box?: { [side in Side]?: number }; /** the space above and below as a share of its own size */ space?: number };

const BOLD: TextStyle = { fontWeight: '700' };
const SLANTED: TextStyle = { fontStyle: 'italic' };
const MONO: TextStyle = { fontFamily: 'monospace' };

/** What a browser gives words by their tag alone, also where a style sheet takes the look of headings and lists away. */
const WORDS: Readonly<Record<string, Look>> = {
  b: { text: BOLD }, strong: { text: BOLD }, th: { text: BOLD },
  i: { text: SLANTED }, em: { text: SLANTED }, cite: { text: SLANTED }, var: { text: SLANTED }, dfn: { text: SLANTED }, address: { text: SLANTED },
  u: { text: { textDecorationLine: 'underline' } }, ins: { text: { textDecorationLine: 'underline' } },
  s: { text: { textDecorationLine: 'line-through' } }, del: { text: { textDecorationLine: 'line-through' } },
  small: { size: 0.8 }, sub: { size: 0.75 }, sup: { size: 0.75 },
  code: { text: MONO }, kbd: { text: MONO }, samp: { text: MONO }, pre: { text: MONO },
  mark: { text: { backgroundColor: '#ffff00', color: '#000000' } },
};

const heading = (size: number, space: number): Look => ({ text: BOLD, size, space });
const sides = { marginLeft: 40, marginRight: 40 };

/** What a browser gives on top of that where no style sheet takes it away. */
const PLAIN: Readonly<Record<string, Look>> = {
  h1: heading(2, 0.67), h2: heading(1.5, 0.83), h3: heading(1.17, 1), h4: heading(1, 1.33), h5: heading(0.83, 1.67), h6: heading(0.67, 2.33),
  p: { space: 1 }, dl: { space: 1 }, ul: { space: 1, box: { paddingLeft: 40 } }, ol: { space: 1, box: { paddingLeft: 40 } }, dd: { box: { marginLeft: 40 } },
  blockquote: { space: 1, box: sides }, figure: { space: 1, box: sides },
  small: { size: 0.8333 }, sub: { size: 0.8333 }, sup: { size: 0.8333 },
  code: { text: MONO, size: 0.8125 }, kbd: { text: MONO, size: 0.8125 }, samp: { text: MONO, size: 0.8125 }, pre: { text: { ...MONO, fontSize: 13 }, space: 1 },
  a: { text: { color: '#0000ee', textDecorationLine: 'underline' } },
};

export interface TagLook { text?: TextStyle; box?: ViewStyle }

/**
 * How an element looks by its tag, for one whose tag is only known when it runs (`h${level}`). `around` is the text it
 * stands in, `said` what the element says itself about its words and its box, which counts more; `plain` when the page has no
 * style sheet that takes the look of a browser away, as Tailwind's does.
 */
export function tagLook(tag: string, around: TextStyle, said: { text: TextStyle; box: ViewStyle }, plain: boolean): TagLook {
  const look = (plain ? PLAIN[tag] : undefined) ?? WORDS[tag];
  if (!look) return {};
  const size = look.size && look.size !== 1 && around.fontSize !== undefined ? { fontSize: around.fontSize * look.size } : {};
  const text: TextStyle = { ...look.text, ...size };
  const space = look.space && look.space * (said.text.fontSize ?? text.fontSize ?? around.fontSize ?? 16);
  const box: { [side in Side]?: number } = { ...look.box, ...(space ? { marginTop: space, marginBottom: space } : {}) };
  // `margin: 0` of the element counts more than the space on one side that a browser gives
  const own = said.box;
  for (const kind of ['margin', 'padding'] as const) {
    if (kind in own || `${kind}Vertical` in own || `${kind}Block` in own) for (const side of ['Top', 'Bottom'] as const) delete box[`${kind}${side}`];
    if (kind in own || `${kind}Horizontal` in own || `${kind}Inline` in own) for (const side of ['Left', 'Right'] as const) delete box[`${kind}${side}`];
  }
  return { ...(Object.keys(text).length ? { text } : {}), ...(Object.keys(box).length ? { box } : {}) };
}
