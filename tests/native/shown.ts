import { PASSED } from '../../src/targets/native/look/native/text.js';
import { NATIVE_PASSES } from '../../src/targets/native/passes.js';
import { render, type NativeElement, type PhoneSettings, type RenderOptions, type Screen } from '../../src/native-check/render/index.js';
import type { Props } from '../../src/native-check/render/react.js';
import type { Diagnostic } from '../../src/types.js';
import { throughPasses } from './passes.js';

/** The tests that render need React Native. */
export const needsKit = process.env.MORPH_NATIVE_KIT ? {} : { skip: 'needs React Native: set MORPH_NATIVE_KIT to a folder that has it in node_modules' };

/** A component on the screen of a phone, asked by what is written there. */
export interface Shown {
  code: string;
  diagnostics: Diagnostic[];
  screen: Screen;
  /** the style of the text or control with these words, everything it takes over from others included */
  look: (words: string) => Record<string, unknown>;
  /** the same for each of the texts with these words, in their order */
  looks: (words: string) => Record<string, unknown>[];
  /** the style of the box that text stands in */
  around: (words: string) => Record<string, unknown>;
  /** the messages that are more than a note */
  said: string[];
}

export interface OnPhone {
  component?: string;
  props?: Props;
  phone?: Partial<PhoneSettings>;
  /** where the elements stand, for code that asks: the phone of these tests lays nothing out */
  layout?: RenderOptions['layout'];
}

/** Converts files with every pass and renders the first one, for tests of what comes out in the end. */
export async function shown(files: string | Record<string, string>, { component = 'App', props = {}, phone, layout }: OnPhone = {}): Promise<Shown> {
  const out = await throughPasses(typeof files === 'string' ? { 'src.tsx': files } : files, NATIVE_PASSES);
  const screen = await render(out.files, { entry: 'src.tsx', component, props, ...(phone ? { phone } : {}), ...(layout ? { layout } : {}) });
  return {
    code: out.text('src.tsx'), diagnostics: out.diagnostics, screen,
    look: (words) => textsOf(screen, words)[0] ?? screen.get(words).style,
    looks: (words) => textsOf(screen, words),
    around: (words) => boxesAround(screen, words).at(-1)?.style ?? {},
    said: out.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`),
  };
}

/** The styles of the texts with these words; a Text in a Text takes over what the one around it says of letters. */
export function textsOf(screen: Screen, words: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const visit = (elements: readonly (NativeElement | string)[], around: Record<string, unknown>): void => {
    for (const element of elements) {
      if (typeof element === 'string') continue;
      const style = element.type === 'Text' ? { ...around, ...element.style } : element.style;
      if (element.type === 'Text' && element.text === words && !element.children.some((c) => typeof c !== 'string' && c.text === words)) found.push(style);
      visit(element.children, element.type === 'Text' ? Object.fromEntries(Object.entries(style).filter(([name]) => PASSED.has(name))) : {});
    }
  };
  visit(screen.tree(), {});
  return found;
}

/** The elements an element with these words stands in, the outermost first. */
function boxesAround(screen: Screen, words: string): NativeElement[] {
  const wanted = screen.get(words);
  const way = (elements: readonly (NativeElement | string)[]): NativeElement[] | null => {
    for (const element of elements) {
      if (typeof element === 'string') continue;
      if (element === wanted || (element.type === wanted.type && element.text === wanted.text && !way(element.children))) return [];
      const inside = way(element.children);
      if (inside) return [element, ...inside];
    }
    return null;
  };
  return way(screen.tree()) ?? [];
}
