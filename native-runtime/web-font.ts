/** The page's own document: React Native's types, which this file is checked against, have none. */
interface Tag {
  id: string;
  rel: string;
  href: string;
  textContent: string | null;
}
declare const document: { getElementById: (id: string) => unknown; createElement: (name: 'link' | 'style') => Tag; head: { append: (...tags: Tag[]) => void } };

/** What a call of `next/font/google` gives. */
export interface PageFont {
  className: string;
  variable: string;
  style: { fontFamily: string; fontWeight?: number; fontStyle?: string };
}

export interface FontOptions {
  weight?: string | readonly string[];
  style?: string | readonly string[];
  display?: 'auto' | 'block' | 'swap' | 'fallback' | 'optional';
  variable?: string;
  fallback?: readonly string[];
  /** what Next.js uses while it builds */
  subsets?: readonly string[];
  preload?: boolean;
  axes?: readonly string[];
  adjustFontFallback?: boolean;
}

const list = (option: string | readonly string[] | undefined): readonly string[] => (option === undefined ? [] : typeof option === 'string' ? [option] : option);

/** The style sheet Google has for a font: each weight that is asked for, upright and slanted, or all a variable font has. */
export function addressOf(family: string, range: string | undefined, { weight, style, display = 'swap' }: FontOptions): string {
  const weights = list(weight).filter((one) => one !== 'variable');
  const asked = weights.length ? [...weights].sort((a, b) => Number(a) - Number(b)) : range ? [range] : [];
  const slants = list(style).includes('italic') ? (list(style).includes('normal') ? ['0', '1'] : ['1']) : [];
  const axes = [...(slants.length ? ['ital'] : []), ...(asked.length ? ['wght'] : [])].join(',');
  const tuples = (slants.length ? slants : ['']).flatMap((slant) => (asked.length ? asked : ['']).map((one) => [slant, one].filter(Boolean).join(',')));
  return `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replaceAll('%20', '+')}${axes ? `:${axes}@${tuples.join(';')}` : ''}&display=${display}`;
}

/**
 * `next/font/google` for a page in a web view. Next.js puts the font files into the site while it builds; the page has no
 * such build, so it asks Google for the font when it starts, and shows the next font of the list without a network.
 */
export function googleFont(family: string, range?: string): (options?: FontOptions) => PageFont {
  return (options = {}) => {
    const { weight, style, variable, fallback = [] } = options;
    const [one, ...more] = list(weight);
    const [slant, ...slants] = list(style);
    const fixed = one !== undefined && !more.length && one !== 'variable' ? one : null;
    const italic = slant === 'italic' && !slants.length;
    const fontFamily = [JSON.stringify(family), ...fallback].join(', ');
    const className = ['font', family.toLowerCase().replace(/[^a-z0-9]+/g, '-'), fixed, italic ? 'italic' : null].filter(Boolean).join('-');
    const named = variable ? `variable${variable.slice(1)}` : '';
    const address = addressOf(family, range, options);
    const id = `${address} ${named}`;
    if (typeof document !== 'undefined' && !document.getElementById(id)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = address;
      const sheet = document.createElement('style');
      sheet.id = id;
      sheet.textContent = `.${className} { font-family: ${fontFamily};${fixed ? ` font-weight: ${fixed};` : ''}${italic ? ' font-style: italic;' : ''} }${named ? `\n.${named} { ${variable}: ${fontFamily}; }` : ''}`;
      document.head.append(link, sheet);
    }
    return { className, variable: named, style: { fontFamily, ...(fixed ? { fontWeight: Number(fixed) } : {}), ...(italic ? { fontStyle: 'italic' } : {}) } };
  };
}
