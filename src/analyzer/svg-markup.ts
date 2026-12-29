import * as t from '@babel/types';
import { parseSource } from './parse.js';

/**
 * An SVG file as a component that draws it: `./logo.svg` used as `<Logo className="h-8" />`, the way SVGR writes it. What
 * the component is given goes on the `<svg>`.
 */
export function svgAsMarkup(svg: string, name: string): string | null {
  const markup = markupOf(svg);
  if (markup === null) return null;
  const component = `${(name.split('/').at(-1) ?? 'drawing').replace(/\.\w+$/, '').replace(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, first: string) => first.toUpperCase()).replace(/^(?=\d)/, 'Svg') || 'Drawing'}Svg`;
  const code = `import type { SVGProps } from 'react';

export default function ${component}(props: SVGProps<SVGSVGElement>) {
  return (
    ${markup}
  );
}
`;
  try {
    parseSource(code, `${name}.tsx`);
    return code;
  } catch {
    return null;
  }
}

/** What an editor leaves in a file and nobody sees. */
const UNSEEN = /^(?:metadata|script)$/;
/** Names SVG writes with a hyphen and React keeps. */
const HYPHENS = /^(?:data|aria)-/;

/** The one `<svg>` of a file as JSX, with `{...props}` last on it. */
function markupOf(svg: string): string | null {
  const text = svg.replace(/^\uFEFF/, '');
  const tokens = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gi;
  const open: string[] = [];
  let out = '';
  let isDone = false;
  /** how deep in something that is left out */
  let hidden = 0;
  let end = 0;
  for (const found of text.matchAll(tokens)) {
    // something stands between that is no markup
    if (found.index !== end) return null;
    end = found.index + found[0].length;
    const [, data, close, name, attributes = '', alone, words] = found;
    if (name !== undefined) {
      if (close) {
        if (open.pop() !== name) return null;
        if (hidden) hidden--;
        else out += `</${name}>`;
        if (!open.length) isDone = true;
        continue;
      }
      if (isDone || (!open.length && name !== 'svg')) return null;
      const isHidden = hidden > 0 || name.includes(':') || UNSEEN.test(name);
      if (!isHidden) out += `<${name}${attributesOf(attributes)}${open.length ? '' : ' {...props}'}${alone ? ' /' : ''}>`;
      if (alone) isDone ||= !open.length;
      else {
        open.push(name);
        if (isHidden) hidden++;
      }
    } else if (!hidden && open.length) {
      const said = data ?? words ?? '';
      if (/^(?:style|text|tspan|title|desc|textPath)$/.test(open.at(-1) ?? '')) {
        if (said.trim()) out += `{${JSON.stringify(data ?? unescaped(said))}}`;
      } else if (said.trim()) return null;
    }
  }
  return isDone && end === text.length ? out : null;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescaped = (text: string): string => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (whole, hex?: string, number?: string, name?: string) => (hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : number ? String.fromCodePoint(Number(number)) : (ENTITIES[name?.toLowerCase() ?? ''] ?? whole)));

const camel = (name: string): string => name.replace(/[-:]([a-z])/g, (_, letter: string) => letter.toUpperCase());

function attributesOf(text: string): string {
  let out = '';
  const written = new Set<string>();
  for (const [, name = '', double, single] of text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    // names of an editor, and of the languages a file speaks
    if (/^xmlns(?::|$)/.test(name) && name !== 'xmlns') continue;
    if (/:/.test(name) && !/^(?:xlink|xml):/.test(name)) continue;
    const key = name === 'class' ? 'className' : HYPHENS.test(name) ? name : camel(name);
    const value = unescaped(double ?? single ?? '');
    if (written.has(key) || /^on[a-z]/i.test(name)) continue;
    written.add(key);
    out += name === 'style' ? ` style={${styleOf(value)}}` : /["{}\\&<>\n]/.test(value) ? ` ${key}={${JSON.stringify(value)}}` : ` ${key}="${value}"`;
  }
  return out;
}

function styleOf(css: string): string {
  const parts = css.split(/;(?![^(]*\))/).flatMap((line) => {
    const colon = line.indexOf(':');
    if (colon < 0) return [];
    const name = line.slice(0, colon).trim();
    const key = name.startsWith('--') ? name : camel(name.replace(/^-(?=ms-)/, ''));
    return [`${t.isValidIdentifier(key) ? key : JSON.stringify(key)}: ${JSON.stringify(line.slice(colon + 1).trim())}`];
  });
  return `{ ${parts.join(', ')} }`;
}
