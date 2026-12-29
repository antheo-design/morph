import { FontSlant, FontWidth, Skia, type SkFont, type SkTypeface } from '@shopify/react-native-skia';
import { Platform } from 'react-native';
import type { CanvasTextBaseline, TextMetrics } from './canvas-2d-types';

/** What a CSS `font` says; null for text that is not one, which a canvas takes no notice of. */
export interface FontFace {
  italic: boolean;
  weight: number;
  size: number;
  families: string[];
}

const UNITS: Readonly<Record<string, number>> = { px: 1, pt: 4 / 3, rem: 16, em: 16, '%': 0.16, vw: 0 };

export function fontOf(css: string): FontFace | null {
  const read = /^\s*((?:[a-z-]+\s+|\d+\s+)*?)(\d*\.?\d+)(px|pt|r?em|%)(?:\s*\/\s*[\w.%]+)?\s+(\S.*)$/i.exec(css);
  if (!read) return null;
  const words = (read[1] ?? '').trim().toLowerCase().split(/\s+/);
  const number = words.find((word) => /^\d+$/.test(word));
  return {
    italic: words.includes('italic') || words.includes('oblique'),
    weight: number ? Number(number) : words.includes('bold') || words.includes('bolder') ? 700 : words.includes('lighter') ? 300 : 400,
    size: Number(read[2]) * (UNITS[(read[3] ?? 'px').toLowerCase()] ?? 1),
    families: (read[4] ?? '').split(',').map((name) => name.trim().replace(/^(['"])(.*)\1$/, '$2')),
  };
}

const APPLE: Readonly<Record<string, string>> = { 'sans-serif': 'Helvetica', serif: 'Times New Roman', monospace: 'Menlo', cursive: 'Snell Roundhand', fantasy: 'Papyrus', 'ui-serif': 'Georgia', 'ui-monospace': 'Menlo' };
const ANDROID: Readonly<Record<string, string>> = { 'ui-serif': 'serif', 'ui-monospace': 'monospace', fantasy: 'serif' };
const SYSTEM = /^(?:system-ui|-apple-system|blinkmacsystemfont|ui-sans-serif|ui-rounded)$/i;

const faces = new Map<string, SkTypeface | null>();

/** The first family the phone has. Its own list of fonts holds those that expo-font has loaded on iOS, not on Android. */
function typefaceOf({ families, weight, italic }: FontFace): SkTypeface | null {
  const key = `${families.join()}|${weight}|${italic}`;
  const found = faces.get(key);
  if (found !== undefined) return found;
  const system = Skia.FontMgr.System();
  const apple = Platform.OS === 'ios';
  const names = new Set(Array.from({ length: system.countFamilies() }, (_, i) => system.getFamilyName(i).toLowerCase()));
  const last = apple ? 'System' : 'sans-serif';
  const name = families.map((family) => (SYSTEM.test(family) ? last : ((apple ? APPLE : ANDROID)[family.toLowerCase()] ?? family))).find((family) => family === last || names.has(family.toLowerCase())) ?? last;
  const face = system.matchFamilyStyle(name, { weight, width: FontWidth.Normal, slant: italic ? FontSlant.Italic : FontSlant.Upright });
  faces.set(key, face);
  return face;
}

/** Text as a canvas measures and places it. Letters stand one after the other, without the pairs a font moves closer. */
export class Lettering {
  readonly font: SkFont;
  /** above and below the line, as far as the font's own letters go */
  readonly ascent: number;
  readonly descent: number;

  constructor(readonly face: FontFace) {
    this.font = Skia.Font(typefaceOf(face) ?? undefined, face.size);
    this.font.setSubpixel(true);
    const { ascent, descent } = this.font.getMetrics();
    this.ascent = Math.abs(ascent);
    this.descent = Math.abs(descent);
  }

  /** The letters, where each begins, and how far the whole goes. */
  laid(text: string, letters: number, words: number): { glyphs: number[]; starts: number[]; width: number } {
    const glyphs = this.font.getGlyphIDs(text);
    const widths = this.font.getGlyphWidths(glyphs);
    const signs = [...text];
    let width = 0;
    const starts = glyphs.map((_, i) => {
      const start = width;
      width += (widths[i] ?? 0) + letters + (signs[i] === ' ' ? words : 0);
      return start;
    });
    return { glyphs, starts, width };
  }

  /** How far below `y` the line that letters stand on is. */
  drop(baseline: CanvasTextBaseline): number {
    const { ascent, descent, face } = this;
    // the square of the font's size, shared out as its ascent and descent are
    const share = ascent + descent ? face.size / (ascent + descent) : 0;
    if (baseline === 'top') return ascent * share;
    if (baseline === 'hanging') return ascent * 0.8;
    if (baseline === 'middle') return ((ascent - descent) * share) / 2;
    return baseline === 'bottom' || baseline === 'ideographic' ? -descent * share : 0;
  }

  /** The measures from the point that text is drawn at: `shift` is how far left of it the text begins. */
  metrics(text: string, width: number, shift: number, baseline: CanvasTextBaseline): TextMetrics {
    const ink = this.font.measureText(text);
    const drop = this.drop(baseline);
    const em = this.face.size / (this.ascent + this.descent || 1);
    return {
      width,
      actualBoundingBoxLeft: shift - ink.x,
      actualBoundingBoxRight: ink.x + ink.width - shift,
      actualBoundingBoxAscent: -ink.y - drop,
      actualBoundingBoxDescent: ink.y + ink.height + drop,
      fontBoundingBoxAscent: this.ascent - drop,
      fontBoundingBoxDescent: this.descent + drop,
      emHeightAscent: this.ascent * em - drop,
      emHeightDescent: this.descent * em + drop,
      alphabeticBaseline: -drop,
      hangingBaseline: this.ascent * 0.8 - drop,
      ideographicBaseline: -this.descent * em - drop,
    };
  }
}
