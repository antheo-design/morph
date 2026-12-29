import { languageOf, localeOf, supportedOf } from './browser-language';
import { PluralRules } from './browser-plural';
import { RELATIVE_UNITS, RELATIVE_WORDS, type Words } from './browser-relative-words';

type Unit = (typeof RELATIVE_UNITS)[number];

/** `days` is `day` too. */
function unitOf(unit: string): Unit {
  const name = unit.replace(/s$/, '') as Unit;
  if (!RELATIVE_UNITS.includes(name)) throw new RangeError(`Value ${unit} out of range for Intl.RelativeTimeFormat.prototype.format() unit argument`);
  return name;
}

/** `Intl.RelativeTimeFormat`, which Hermes does not have: "3 days ago" and "yesterday" in the words of the CLDR. */
export class RelativeTimeFormat implements Intl.RelativeTimeFormat {
  private readonly locale: string;
  private readonly style: Intl.RelativeTimeFormatStyle;
  private readonly numeric: Intl.RelativeTimeFormatNumeric;
  private readonly numbers: Intl.NumberFormat;
  private readonly forms: PluralRules;
  private readonly words: (typeof RELATIVE_WORDS)[string][number];

  constructor(locales?: Intl.LocalesArgument, { style = 'long', numeric = 'always' }: Intl.RelativeTimeFormatOptions = {}) {
    this.locale = localeOf(locales, RELATIVE_WORDS);
    this.style = style;
    this.numeric = numeric;
    this.numbers = new Intl.NumberFormat(this.locale);
    this.forms = new PluralRules(this.locale);
    const [long, short = long, narrow = short] = RELATIVE_WORDS[languageOf(this.locale, RELATIVE_WORDS) ?? 'en'] ?? [];
    this.words = { long, short, narrow }[style] ?? [];
  }

  static supportedLocalesOf(locales?: Intl.LocalesArgument): string[] {
    return supportedOf(locales, RELATIVE_WORDS);
  }

  format(value: number, unit: Intl.RelativeTimeFormatUnit): string {
    return this.formatToParts(value, unit).map((part) => part.value).join('');
  }

  formatToParts(value: number, unit: Intl.RelativeTimeFormatUnit): Intl.RelativeTimeFormatPart[] {
    const of = unitOf(unit);
    const amount = Number(value);
    if (!Number.isFinite(amount)) throw new RangeError('Invalid time value');
    const [past, future, named]: Words = this.words[RELATIVE_UNITS.indexOf(of)] ?? ['{}', '{}', {}];
    const name = this.numeric === 'auto' ? named[String(amount)] : undefined;
    if (name !== undefined) return [{ type: 'literal', value: name }];
    // -0 is past as well
    const forms = amount < 0 || Object.is(amount, -0) ? past : future;
    const count = Math.abs(amount);
    const text = typeof forms === 'string' ? forms : (forms[this.forms.select(count)] ?? forms.other);
    return text.split(/(\{\})/).filter(Boolean).flatMap((piece): Intl.RelativeTimeFormatPart[] =>
      piece === '{}' ? this.numbers.formatToParts(count).map((part) => ({ type: part.type, value: part.value, unit: of }) as Intl.RelativeTimeFormatPart) : [{ type: 'literal', value: piece }],
    );
  }

  resolvedOptions(): Intl.ResolvedRelativeTimeFormatOptions {
    return { locale: this.locale, style: this.style, numeric: this.numeric, numberingSystem: this.numbers.resolvedOptions().numberingSystem };
  }
}
