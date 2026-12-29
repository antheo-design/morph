const OTHER_NAMES: { readonly [language: string]: string } = { no: 'nb', nn: 'nb', iw: 'he', in: 'id' };

/** The language of a table of words that a locale is said in; null when the table has none for it. */
export function languageOf(locale: string, table: object): string | null {
  if (Object.hasOwn(table, locale)) return locale;
  const [name = ''] = locale.split('-');
  if (name === 'zh' && /-(?:Hant|TW|HK|MO)\b/i.test(locale)) return 'zh-Hant';
  const language = OTHER_NAMES[name] ?? name;
  return Object.hasOwn(table, language) ? language : null;
}

/** The first of the locales asked for that the table has words for, or English. */
export function localeOf(locales: Intl.LocalesArgument, table: object): string {
  const wanted = (Array.isArray(locales) ? locales : [locales ?? new Intl.NumberFormat().resolvedOptions().locale]).map(String);
  return wanted.find((locale) => languageOf(locale, table) !== null) ?? 'en';
}

export function supportedOf(locales: Intl.LocalesArgument, table: object): string[] {
  return (Array.isArray(locales) ? locales : locales === undefined ? [] : [locales]).map(String).filter((locale) => languageOf(locale, table) !== null);
}
