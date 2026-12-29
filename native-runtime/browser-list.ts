import { languageOf, localeOf, supportedOf } from './browser-language';
import { LIST_TYPES, LIST_WORDS, type Between } from './browser-list-words';

/** Spanish says "e" before the sound of an i, and "u" before that of an o; Hebrew joins its "and" to a Hebrew word. */
function before(language: string, type: Intl.ListFormatType, words: string, next: string): string {
  if (language === 'es' && words === ' y ') return /^(?:i|hi(?![ae]))/i.test(next) ? ' e ' : words;
  if (language === 'es' && words === ' o ') return /^(?:o|ho|8|11(?: |$))/i.test(next) ? ' u ' : words;
  if (language === 'he' && type !== 'unit' && words.endsWith('ו-')) return /^[\u0591-\u05f4\ufb1d-\ufb4f]/.test(next) ? words.slice(0, -1) : words;
  return words;
}

/** `Intl.ListFormat`, which Hermes does not have: "a, b and c" in the words of the CLDR. */
export class ListFormat implements Intl.ListFormat {
  private readonly locale: string;
  private readonly language: string;
  private readonly style: Intl.ListFormatStyle;
  private readonly type: Intl.ListFormatType;
  private readonly words: Between;

  constructor(locales?: Intl.LocalesArgument, { type = 'conjunction', style = 'long' }: Intl.ListFormatOptions = {}) {
    if (!LIST_TYPES.includes(type)) throw new RangeError(`Value ${type} out of range for Intl.ListFormat options property type`);
    this.locale = localeOf(locales, LIST_WORDS);
    this.language = languageOf(this.locale, LIST_WORDS) ?? 'en';
    this.style = style;
    this.type = type;
    const [long = [', ', ', ', ', ', ', '], short = long, narrow = short] = LIST_WORDS[this.language]?.[LIST_TYPES.indexOf(type)] ?? [];
    const words = { long, short, narrow }[style];
    if (!words) throw new RangeError(`Value ${style} out of range for Intl.ListFormat options property style`);
    this.words = words;
  }

  static supportedLocalesOf(locales?: Intl.LocalesArgument): string[] {
    return supportedOf(locales, LIST_WORDS);
  }

  format(list: Iterable<string>): string {
    return this.formatToParts(list).map((part) => part.value).join('');
  }

  formatToParts(list: Iterable<string>): { type: 'element' | 'literal'; value: string }[] {
    const items = [...list];
    const [pair, start, middle, end] = this.words;
    return items.flatMap((item, at) => {
      if (typeof item !== 'string') throw new TypeError('Iterable yielded a value which is not a string');
      const element = { type: 'element' as const, value: item };
      if (at === 0) return [element];
      const words = items.length === 2 ? pair : at === items.length - 1 ? end : at === 1 ? start : middle;
      return words ? [{ type: 'literal' as const, value: before(this.language, this.type, words, item) }, element] : [element];
    });
  }

  resolvedOptions(): Intl.ResolvedListFormatOptions {
    return { locale: this.locale, style: this.style, type: this.type };
  }
}
