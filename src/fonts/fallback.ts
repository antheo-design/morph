import type { FontMetrics } from './sfnt.js';

/** The overrides of Next.js's adjusted fallback face (next/font's `adjustFontFallback`). */
export interface FallbackMetrics {
  fallbackFont: string;
  ascentOverride: string;
  descentOverride: string;
  lineGapOverride: string;
  sizeAdjust: string;
}

/** Next.js's measures of its two fallback system fonts (fontkit on Arial and Times New Roman). */
const SANS = { name: 'Arial', azAvgWidth: 934.5116279069767, unitsPerEm: 2048 };
const SERIF = { name: 'Times New Roman', azAvgWidth: 854.3953488372093, unitsPerEm: 2048 };

/** The characters whose mean advance Next.js takes as a font's average width (letter frequency, spaces for word length). */
const AVG_CHARACTERS = 'aaabcdeeeefghiijklmnnoopqrrssttuvwxyz      ';

const percent = (value: number): string => `${Math.abs(value * 100).toFixed(2)}%`;

/** Next.js's fallback overrides for a font file, computed as `getFallbackMetricsFromFontFile` computes them. */
export function fallbackMetrics(font: FontMetrics, category: 'serif' | 'sans-serif'): FallbackMetrics {
  const fallback = category === 'serif' ? SERIF : SANS;
  const codePoints = [...AVG_CHARACTERS].map((c) => c.codePointAt(0) ?? 0);
  // a font without every one of those characters gets no size adjustment (calcAverageWidth returns undefined)
  const azAvgWidth = codePoints.every((cp) => font.has(cp)) ? codePoints.reduce((sum, cp) => sum + font.advance(cp), 0) / codePoints.length : 0;
  const sizeAdjust = azAvgWidth ? azAvgWidth / font.unitsPerEm / (fallback.azAvgWidth / fallback.unitsPerEm) : 1;
  return {
    fallbackFont: fallback.name,
    ascentOverride: percent(font.ascent / (font.unitsPerEm * sizeAdjust)),
    descentOverride: percent(font.descent / (font.unitsPerEm * sizeAdjust)),
    lineGapOverride: percent(font.lineGap / (font.unitsPerEm * sizeAdjust)),
    sizeAdjust: percent(sizeAdjust),
  };
}
