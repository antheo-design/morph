import * as t from '@babel/types';
import { literal } from '../../fonts/local.js';

/**
 * `next/font` works while Next.js builds: a call is given files and options, and gives a class, a style and a class that
 * sets a variable. A phone has no build of Next.js, but the three are known without it, so each call becomes the object it
 * gives, and its classes get their rules (`rules`) for the look pass to read like any other style sheet.
 */
export interface Font {
  /** `Source Serif 4`, or for a font file the name of the constant that holds it */
  family: string;
  /** the font files of `next/font/local`, as they are written; null for a font of Google's */
  files: string[] | null;
  /** the weight and style, when the call asks for one of each */
  weight: string | null;
  italic: boolean;
  at: t.Node;
}

export interface Fonts {
  fonts: Font[];
  rules: string;
}

const GOOGLE = 'next/font/google';
const LOCAL = 'next/font/local';

export const isNextFont = (from: string): boolean => from === GOOGLE || from === LOCAL;

/** `Source_Serif_4`, as `next/font/google` exports a family, is its name with the spaces it has at Google. */
export const familyOf = (name: string): string => name.replaceAll('_', ' ');

const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The one value an option asks for: `'600'` and `['600']` are one, `['400', '600']` and none are not. */
function only(option: unknown): string | null {
  const all = Array.isArray(option) ? option : [option];
  const [one] = all;
  return all.length === 1 && (typeof one === 'string' || typeof one === 'number') ? String(one) : null;
}

function filesOf(src: unknown): string[] {
  if (typeof src === 'string') return [src];
  return Array.isArray(src) ? src.flatMap((one) => (isRecord(one) && typeof one.path === 'string' ? [one.path] : [])) : [];
}

/** Writes the font objects of a file in place of the calls that make them, and takes the import out. */
export function placeFonts(ast: t.File): Fonts {
  const loaders = new Map<string, string | null>();
  for (const statement of ast.program.body) {
    if (!t.isImportDeclaration(statement) || !isNextFont(statement.source.value) || statement.importKind === 'type') continue;
    for (const s of statement.specifiers) {
      if (t.isImportDefaultSpecifier(s)) loaders.set(s.local.name, null);
      else if (t.isImportSpecifier(s) && s.importKind !== 'type') loaders.set(s.local.name, familyOf(t.isIdentifier(s.imported) ? s.imported.name : s.imported.value));
    }
  }
  const fonts: Font[] = [];
  const rules = new Set<string>();
  if (!loaders.size) return { fonts, rules: '' };

  // Next.js takes a call only as the value of a constant of the module, so nothing else has to be looked for
  for (const statement of ast.program.body) {
    const declared = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (!t.isVariableDeclaration(declared)) continue;
    for (const one of declared.declarations) {
      if (!t.isCallExpression(one.init) || !t.isIdentifier(one.init.callee) || !t.isIdentifier(one.id)) continue;
      const loader = loaders.get(one.init.callee.name);
      if (loader === undefined) continue;
      const options = literal(one.init.arguments[0]);
      const asked = isRecord(options) ? options : {};
      const weight = only(asked.weight);
      const font: Font = {
        family: loader ?? one.id.name,
        files: loader === null ? filesOf(asked.src) : null,
        weight: weight !== null && /^\d+$/.test(weight) ? weight : null,
        italic: only(asked.style) === 'italic',
        at: one.init,
      };
      fonts.push(font);
      one.init = objectOf(font, typeof asked.variable === 'string' ? asked.variable : null, rules);
    }
  }
  ast.program.body = ast.program.body.filter((s) => !t.isImportDeclaration(s) || !isNextFont(s.source.value));
  return { fonts, rules: [...rules].join('\n') };
}

function objectOf({ family, weight, italic }: Font, variable: string | null, rules: Set<string>): t.ObjectExpression {
  const className = ['font', slug(family), weight, italic ? 'italic' : null].filter(Boolean).join('-');
  rules.add(`.${className} { font-family: ${JSON.stringify(family)};${weight ? ` font-weight: ${weight};` : ''}${italic ? ' font-style: italic;' : ''} }`);
  const property = (name: string, value: t.Expression): t.ObjectProperty => t.objectProperty(t.identifier(name), value);
  const style = [property('fontFamily', t.stringLiteral(family))];
  // React Native's types take a weight as text
  if (weight) style.push(property('fontWeight', t.tsAsExpression(t.stringLiteral(weight), t.tsTypeReference(t.identifier('const')))));
  if (italic) style.push(property('fontStyle', t.tsAsExpression(t.stringLiteral('italic'), t.tsTypeReference(t.identifier('const')))));
  const made = [property('className', t.stringLiteral(className)), property('style', t.objectExpression(style))];
  if (variable && /^--[\w-]+$/.test(variable)) {
    const name = `variable${variable.slice(1)}`;
    rules.add(`.${name} { ${variable}: ${JSON.stringify(family)}; }`);
    made.push(property('variable', t.stringLiteral(name)));
  } else made.push(property('variable', t.stringLiteral('')));
  return t.objectExpression(made);
}

const WEIGHTS: Readonly<Record<string, string>> = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };

/** What a person has to do for the font to show: an app loads its fonts itself, before its first screen. */
export function howToLoad({ family, files, weight, italic }: Font): string {
  const until = 'Until then the text shows in the font of the phone.';
  if (files) return `The font ${family} shows once the app loads its file${files[0] ? ` (${files[0]})` : ''} with useFonts of expo-font under the name '${family}'. Every phone reads ttf and otf files. ${until}`;
  const file = `${family.split(' ').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('')}_${weight ?? '400'}${WEIGHTS[weight ?? '400'] ?? 'Regular'}${italic ? '_Italic' : ''}`;
  return `The font ${family} shows once the app loads it: add @expo-google-fonts/${slug(family)} and call useFonts({ '${family}': ${file} }) before the first screen. ${until}`;
}
