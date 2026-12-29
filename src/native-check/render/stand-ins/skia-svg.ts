/** The elements the SVG reader of Skia knows, as the library that Expo Go holds names them (libsvg.a). It passes over any other. */
const KNOWN = new Set(
  ('a circle clipPath defs ellipse feBlend feColorMatrix feComponentTransfer feComposite feDiffuseLighting feDisplacementMap feDistantLight feFlood feFuncA feFuncB feFuncG feFuncR ' +
    'feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTurbulence filter g image line linearGradient mask path pattern ' +
    'polygon polyline radialGradient rect stop style svg text textPath tspan use title desc metadata').split(' '),
);

const TAG = /<(?:!--[\s\S]*?--|\?[\s\S]*?\?|\/([\w:-]+)\s*|([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?))>/y;

/**
 * Reads an SVG as Skia does: null for text that is no XML, or no `<svg>`, which is what Skia gives for it. `strange`: the
 * elements it passes over.
 */
export function readSvg(text: string): { strange: string[] } | null {
  const open: string[] = [];
  const strange = new Set<string>();
  let isRead = false;
  for (let at = 0; at < text.length; ) {
    if (text[at] !== '<') {
      const next = text.indexOf('<', at);
      const words = text.slice(at, next < 0 ? undefined : next);
      if ((!open.length && words.trim()) || /&(?!(?:#\d+|#x[\da-f]+|amp|lt|gt|quot|apos);)/i.test(words)) return null;
      at += words.length;
      continue;
    }
    TAG.lastIndex = at;
    const found = TAG.exec(text);
    if (!found) return null;
    at = TAG.lastIndex;
    const [, closed, opened, attributes = '', alone] = found;
    if (closed && open.pop() !== closed) return null;
    if (!opened) continue;
    if (!open.length && (isRead || opened !== 'svg')) return null;
    isRead = true;
    const names = [...attributes.matchAll(/([\w:-]+)\s*=\s*(?:"[^"]*"|'[^']*')/g)].map(([, name]) => name);
    if (new Set(names).size !== names.length) return null;
    if (!KNOWN.has(opened)) strange.add(opened);
    if (!alone) open.push(opened);
  }
  return isRead && !open.length ? { strange: [...strange] } : null;
}
