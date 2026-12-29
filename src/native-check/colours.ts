/**
 * Which colour strings a phone can read. React Native parses colours with @react-native/normalize-colors: CSS names,
 * hex, rgb(), hsl() and hwb(), with plain numbers. Anything else (oklch(), color-mix(), var(), a percentage alpha) is
 * not an error there: the colour is left out, so black text appears on a missing background with nothing in the log.
 *
 * The rules are written here again, because the check runs where React Native is not installed.
 * tests/unit/native-check-styles.test.ts holds them to the real parser.
 */
const NAMED = new Set(
  `
  transparent aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood burntsienna cadetblue
  chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta
  darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink
  deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey
  honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow
  lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime
  limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise
  mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen
  paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
  seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white
  whitesmoke yellow yellowgreen
`
    .split(/\s+/)
    .filter(Boolean),
);

const NUMBER = '[-+]?\\d*\\.?\\d+';
const PERCENT = `${NUMBER}%`;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** `name(a, b, c)`: commas or spaces between the parts, as React Native reads three-part colours. */
const loose = (...parts: string[]): string => `\\(\\s*${parts.join('\\s*,?\\s*')}\\s*\\)`;
const commas = (...parts: string[]): string => `\\(\\s*${parts.join('\\s*,\\s*')}\\s*\\)`;
const spaces = (...parts: string[]): string => `\\(\\s*${parts.join('\\s*')}\\s*\\)`;
/** `name(a b c / alpha)` */
const slash = (alpha: string, ...parts: string[]): string => `\\(\\s*${parts.join('\\s*,?\\s*')}\\s*/\\s*${alpha}\\s*\\)`;

const RGB = `(?:${loose(NUMBER, NUMBER, NUMBER)}|${commas(NUMBER, NUMBER, NUMBER, NUMBER)}|${slash(NUMBER, NUMBER, NUMBER, NUMBER)})`;
const FUNCTIONS = [
  `rgba?${RGB}`,
  `hsl${loose(NUMBER, PERCENT, PERCENT)}`,
  `hsla(?:${commas(NUMBER, PERCENT, PERCENT, NUMBER)}|${slash(NUMBER, NUMBER, PERCENT, PERCENT)})`,
  `hwb(?:${spaces(NUMBER, PERCENT, PERCENT)}|${slash(NUMBER, NUMBER, PERCENT, PERCENT)})`,
];
const FUNCTION = new RegExp(`^(?:${FUNCTIONS.join('|')})$`);

/** Whether React Native reads this string as a colour. */
export function phoneReadsColour(value: string): boolean {
  return NAMED.has(value) || HEX.test(value) || FUNCTION.test(value);
}

/** The functions CSS has and React Native's style code does not parse, wherever they stand in a value. */
const UNREAD = /(?<![\w-])(oklch|oklab|lch|lab|color|color-mix|light-dark|var|calc|min|max|clamp|env|url|conic-gradient|repeating-linear-gradient|repeating-radial-gradient|repeating-conic-gradient)\(/i;

/** The first CSS function in a style value that React Native does not parse (`calc`, `var`, `oklch`), or null. */
export function unreadFunction(value: string): string | null {
  return UNREAD.exec(value)?.[1]?.toLowerCase() ?? null;
}
