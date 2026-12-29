/** `Intl.PluralRules`, which Hermes does not have: which form of a word goes with a number, by the rules of the CLDR. */

/** A number as it is written: its value, the digits before the point, and those after it with and without the zeros at the end. */
interface Written {
  n: number;
  i: number;
  /** how many digits stand after the point, and what they say */
  v: number;
  f: number;
  /** the same without the zeros at the end */
  t: number;
}

type Form = Intl.LDMLPluralRule;
/** The forms a language has besides `other`, each with when it is taken; the first that fits is. */
type Rules = Partial<Record<Form, (x: Written) => boolean>>;

const within = (n: number, from: number, to: number): boolean => Number.isInteger(n) && n >= from && n <= to;
const million = ({ i, v }: Written): boolean => i !== 0 && i % 1e6 === 0 && v === 0;
/** 1, 21, 31 and not 11; 2 to 4, 22 to 24 and not 12 to 14 */
const ends1 = (n: number): boolean => n % 10 === 1 && n % 100 !== 11;
const ends234 = (n: number): boolean => within(n % 10, 2, 4) && !within(n % 100, 12, 14);

const ONE: Rules = { one: ({ n }) => n === 1 };
const ONE_WHOLE: Rules = { one: ({ i, v }) => i === 1 && v === 0 };
const UNDER_TWO: Rules = { one: ({ i }) => i <= 1 };
const TO_ONE: Rules = { one: ({ n }) => within(n, 0, 1) };
const TWO: Rules = { ...ONE, two: ({ n }) => n === 2 };
const ROMANCE: Rules = { ...ONE_WHOLE, many: million };
const EAST: Rules = { one: ({ i, v }) => v === 0 && ends1(i), few: ({ i, v }) => v === 0 && ends234(i), many: ({ v }) => v === 0 };
const SOUTH: Rules = { one: ({ i, v, f }) => (v === 0 && ends1(i)) || ends1(f), few: ({ i, v, f }) => (v === 0 && ends234(i)) || ends234(f) };
const CZECH: Rules = { ...ONE_WHOLE, few: ({ i, v }) => v === 0 && within(i, 2, 4), many: ({ v }) => v !== 0 };
const SORBIAN: Rules = { one: ({ i, v, f }) => (v === 0 && i % 100 === 1) || f % 100 === 1, two: ({ i, v, f }) => (v === 0 && i % 100 === 2) || f % 100 === 2, few: ({ i, v, f }) => (v === 0 && within(i % 100, 3, 4)) || within(f % 100, 3, 4) };
const ARABIC: Rules = { zero: ({ n }) => n === 0, ...TWO, few: ({ n }) => within(n % 100, 3, 10), many: ({ n }) => within(n % 100, 11, 99) };
const BALTIC: Rules = {
  zero: ({ n, v, f }) => n % 10 === 0 || within(n % 100, 11, 19) || (v === 2 && within(f % 100, 11, 19)),
  one: ({ n, v, f }) => ends1(n) || (v === 2 && ends1(f)) || (v !== 2 && f % 10 === 1),
};

/** How many of a thing there are. A language that is not here has one form for every number. */
const COUNT: readonly (readonly [languages: string, rules: Rules])[] = [
  ['af an asa az bal bem bez bg brx ce cgg chr ckb dv ee el eo eu fo fur gsw ha haw hu jgo jmc ka kaj kcg kk kkj kl ks ksb ku ky lb lg mas mgo ml mn mr nah nb nd ne nn nnh no nr ny nyn om or os pap ps rm rof rwk saq sd sdh seh sn so sq ss ssy st syr ta te teo tig tk tn tr ts ug uz ve vo vun wae xh xog', ONE],
  ['ast de en et fi fy gl ia ie io ji lij nl sc sv sw ur yi', ONE_WHOLE],
  ['ff hy kab', UNDER_TWO],
  ['ak bho csw guw ln mg nso pa ti wa', TO_ONE],
  ['am as bn doi fa gu hi kn pcm zu', { one: ({ n, i }) => i === 0 || n === 1 }],
  ['iu naq sat se sma smi smj smn sms', TWO],
  ['ca it lld pt-PT scn vec', ROMANCE],
  ['es', { ...ONE, many: million }],
  ['fr pt', { ...UNDER_TWO, many: million }],
  ['ru uk', EAST],
  ['be', { one: ({ n }) => ends1(n), few: ({ n }) => ends234(n), many: ({ n }) => Number.isInteger(n) }],
  ['pl', { ...ONE_WHOLE, few: EAST.few!, many: ({ v }) => v === 0 }],
  ['bs hr sh sr', SOUTH],
  ['mk', { one: SOUTH.one! }],
  ['cs sk', CZECH],
  ['dsb hsb', SORBIAN],
  ['sl', { one: ({ i, v }) => v === 0 && i % 100 === 1, two: ({ i, v }) => v === 0 && i % 100 === 2, few: ({ i, v }) => (v === 0 && within(i % 100, 3, 4)) || v !== 0 }],
  ['lt', { one: ({ n }) => n % 10 === 1 && !within(n % 100, 11, 19), few: ({ n }) => within(n % 10, 2, 9) && !within(n % 100, 11, 19), many: ({ f }) => f !== 0 }],
  ['lv prg', BALTIC],
  ['mo ro', { ...ONE_WHOLE, few: ({ n, v }) => v !== 0 || n === 0 || (n !== 1 && within(n % 100, 1, 19)) }],
  ['ar ars', ARABIC],
  ['he iw', { one: ({ i, v }) => (i === 1 && v === 0) || (i === 0 && v !== 0), two: ({ i, v }) => i === 2 && v === 0 }],
  ['da', { one: ({ n, i, t }) => n === 1 || (t !== 0 && i <= 1) }],
  ['is', { one: ({ i, t }) => (t === 0 && ends1(i)) || ends1(t) }],
  ['si', { one: ({ n, i, f }) => within(n, 0, 1) || (i === 0 && f === 1) }],
  ['ceb fil tl', { one: ({ i, v, f }) => (v === 0 ? within(i, 1, 3) || !/[469]$/.test(String(i)) : !/[469]$/.test(String(f))) }],
  ['tzm', { one: ({ n }) => within(n, 0, 1) || within(n, 11, 99) }],
  ['blo ksh', { zero: ({ n }) => n === 0, ...ONE }],
  ['lag', { zero: ({ n }) => n === 0, one: ({ i }) => i <= 1 }],
  ['shi', { one: ({ n, i }) => i === 0 || n === 1, few: ({ n }) => within(n, 2, 10) }],
  ['gd', { one: ({ n }) => n === 1 || n === 11, two: ({ n }) => n === 2 || n === 12, few: ({ n }) => within(n, 3, 19) }],
  ['ga', { ...TWO, few: ({ n }) => within(n, 3, 6), many: ({ n }) => within(n, 7, 10) }],
  ['cy', { zero: ({ n }) => n === 0, ...TWO, few: ({ n }) => n === 3, many: ({ n }) => n === 6 }],
  ['mt', { ...TWO, few: ({ n }) => n === 0 || within(n % 100, 3, 10), many: ({ n }) => within(n % 100, 11, 19) }],
  ['br', {
    one: ({ n }) => n % 10 === 1 && ![11, 71, 91].includes(n % 100),
    two: ({ n }) => n % 10 === 2 && ![12, 72, 92].includes(n % 100),
    few: ({ n }) => [3, 4, 9].includes(n % 10) && ![1, 7, 9].includes(Math.floor((n % 100) / 10)),
    many: ({ n }) => n !== 0 && n % 1e6 === 0,
  }],
  ['gv', { one: ({ i, v }) => v === 0 && i % 10 === 1, two: ({ i, v }) => v === 0 && i % 10 === 2, few: ({ i, v }) => v === 0 && i % 20 === 0, many: ({ v }) => v !== 0 }],
  ['kw', {
    zero: ({ n }) => n === 0,
    one: ({ n }) => n === 1,
    two: ({ n }) => [2, 22, 42, 62, 82].includes(n % 100) || (n % 1000 === 0 && (within(n % 1e5, 1000, 20000) || [40000, 60000, 80000].includes(n % 1e5))) || (n !== 0 && n % 1e6 === 1e5),
    few: ({ n }) => [3, 23, 43, 63, 83].includes(n % 100),
    many: ({ n }) => n !== 1 && [1, 21, 41, 61, 81].includes(n % 100),
  }],
];

/** Which one it is in a row: 1st, 2nd. */
const PLACE: readonly (readonly [languages: string, rules: Rules])[] = [
  ['en', { one: ({ n }) => ends1(n), two: ({ n }) => n % 10 === 2 && n % 100 !== 12, few: ({ n }) => n % 10 === 3 && n % 100 !== 13 }],
  ['sv', { one: ({ n }) => within(n % 10, 1, 2) && !within(n % 100, 11, 12) }],
  ['fil fr ga hy lo mo ms ro tl vi', ONE],
  ['hu', { one: ({ n }) => n === 1 || n === 5 }],
  ['ne', { one: ({ n }) => within(n, 1, 4) }],
  ['be', { few: ({ n }) => within(n % 10, 2, 3) && !within(n % 100, 12, 13) }],
  ['uk', { few: ({ n }) => n % 10 === 3 && n % 100 !== 13 }],
  ['tk', { few: ({ n }) => n % 10 === 6 || n % 10 === 9 || n === 10 }],
  ['kk', { many: ({ n }) => n % 10 === 6 || n % 10 === 9 || (n % 10 === 0 && n !== 0) }],
  ['it sc scn vec', { many: ({ n }) => [8, 11, 80, 800].includes(n) }],
  ['lij', { many: ({ n }) => n === 8 || n === 11 || within(n, 80, 89) || within(n, 800, 899) }],
  ['lld', { many: ({ n }) => [8, 11, 80, 800].includes(n) }],
  ['ka', { one: ({ i }) => i === 1, many: ({ i }) => i === 0 || within(i % 100, 2, 20) || [40, 60, 80].includes(i % 100) }],
  ['sq', { ...ONE, many: ({ n }) => n % 10 === 4 && n % 100 !== 14 }],
  ['kw', { one: ({ n }) => within(n, 1, 4) || [1, 2, 3, 4, 21, 22, 23, 24, 41, 42, 43, 44, 61, 62, 63, 64, 81, 82, 83, 84].includes(n % 100), many: ({ n }) => n === 5 || n % 100 === 5 }],
  ['ca', { one: ({ n }) => n === 1 || n === 3, two: ({ n }) => n === 2, few: ({ n }) => n === 4 }],
  ['mr', { ...ONE, two: ({ n }) => n === 2 || n === 3, few: ({ n }) => n === 4 }],
  ['gu hi', { ...ONE, two: ({ n }) => n === 2 || n === 3, few: ({ n }) => n === 4, many: ({ n }) => n === 6 }],
  ['as bn', { one: ({ n }) => [1, 5, 7, 8, 9, 10].includes(n), two: ({ n }) => n === 2 || n === 3, few: ({ n }) => n === 4, many: ({ n }) => n === 6 }],
  ['or', { one: ({ n }) => n === 1 || n === 5 || within(n, 7, 9), two: ({ n }) => n === 2 || n === 3, few: ({ n }) => n === 4, many: ({ n }) => n === 6 }],
  ['gd', { one: ({ n }) => n === 1 || n === 11, two: ({ n }) => n === 2 || n === 12, few: ({ n }) => n === 3 || n === 13 }],
  ['mk', { one: ({ i }) => ends1(i), two: ({ i }) => i % 10 === 2 && i % 100 !== 12, many: ({ i }) => within(i % 10, 7, 8) && !within(i % 100, 17, 18) }],
  ['az', {
    one: ({ i }) => [1, 2, 5, 7, 8].includes(i % 10) || [20, 50, 70, 80].includes(i % 100),
    few: ({ i }) => within(i % 10, 3, 4) || [100, 200, 300, 400, 500, 600, 700, 800, 900].includes(i % 1000),
    many: ({ i }) => i === 0 || i % 10 === 6 || [40, 60, 90].includes(i % 100),
  }],
  ['cy', { zero: ({ n }) => n === 0 || within(n, 7, 9), ...TWO, few: ({ n }) => n === 3 || n === 4, many: ({ n }) => n === 5 || n === 6 }],
  ['blo', { zero: ({ i }) => i === 0, one: ({ i }) => i === 1, few: ({ i }) => within(i, 2, 6) }],
];

const FORMS: readonly Form[] = ['zero', 'one', 'two', 'few', 'many'];

const rulesOf = (table: typeof COUNT, locale: string): Rules => {
  const [language = ''] = locale.split('-');
  const find = (name: string): Rules | undefined => table.find(([languages]) => languages.split(' ').includes(name))?.[1];
  return (/^pt-(?:.*-)?PT\b/.test(locale) ? find('pt-PT') : undefined) ?? find(language) ?? {};
};

export class PluralRules implements Intl.PluralRules {
  private readonly type: Intl.PluralRuleType;
  private readonly rules: Rules;
  private readonly digits: Intl.NumberFormat;
  private readonly locale: string;

  constructor(locales?: Intl.LocalesArgument, { type = 'cardinal', ...options }: Intl.PluralRulesOptions = {}) {
    this.type = type;
    this.locale = new Intl.NumberFormat(locales as string | string[] | undefined).resolvedOptions().locale;
    this.rules = rulesOf(type === 'ordinal' ? PLACE : COUNT, this.locale);
    this.digits = new Intl.NumberFormat('en-US', { ...options, useGrouping: false });
  }

  select(count: number): Form {
    const given = Math.abs(count);
    if (!Number.isFinite(given)) return 'other';
    const [whole = '0', after = ''] = this.digits.format(given).split('.');
    const x: Written = { n: Number(after ? `${whole}.${after}` : whole), i: Number(whole), v: after.length, f: Number(after || 0), t: Number(after.replace(/0+$/, '') || 0) };
    return FORMS.find((form) => this.rules[form]?.(x)) ?? 'other';
  }

  /** The form a range takes is that of its end in nearly every language. */
  selectRange(_start: number, end: number): Form {
    return this.select(end);
  }

  resolvedOptions(): Intl.ResolvedPluralRulesOptions {
    const { minimumIntegerDigits, minimumFractionDigits = 0, maximumFractionDigits = 3 } = this.digits.resolvedOptions();
    return { locale: this.locale, type: this.type, pluralCategories: [...FORMS.filter((form) => this.rules[form]), 'other'], minimumIntegerDigits, minimumFractionDigits, maximumFractionDigits };
  }

  static supportedLocalesOf(locales: string | readonly string[]): string[] {
    return Intl.NumberFormat.supportedLocalesOf(locales as string | string[]);
  }
}
