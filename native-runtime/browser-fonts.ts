/**
 * `document.fonts` for an app. A page draws while its fonts are still on the way; an app loads its own before the first
 * screen, so by the time a component asks, every one is there.
 */
export const fonts = {
  status: 'loaded' as const,
  /** the fonts of the page: nobody waits */
  ready: Promise.resolve(),
  load: (_font: string, _text?: string): Promise<readonly object[]> => Promise.resolve([]),
  check: (_font: string, _text?: string): boolean => true,
};
