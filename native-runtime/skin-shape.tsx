import NativeMaskedView from '@react-native-masked-view/masked-view';
import type { ComponentType, ReactElement } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Measured } from './skin-box';

const MaskedView = NativeMaskedView as unknown as ComponentType<ViewProps & { maskElement: ReactElement }>;

interface Size {
  width: number;
  height: number;
}

/** A shape of `clip-path`, to see an element through; and what the element is masked by as well, which shows only in the shape. */
export function Shape({ clip, children }: { clip: string | null | undefined; children?: ReactElement }) {
  const shape = (
    <View style={styles.fills}>
      <Measured>
        {(size) => (
          <Svg width={size.width} height={size.height}>
            <Path d={pathOf(clip, size)} fill="#000000" fillRule={/^polygon\(\s*evenodd/.test(clip ?? '') ? 'evenodd' : 'nonzero'} />
          </Svg>
        )}
      </Measured>
    </View>
  );
  return children ? <MaskedView style={styles.fills} maskElement={shape}>{children}</MaskedView> : shape;
}

const styles = StyleSheet.create({ fills: { flexGrow: 1 } });

const WORDS: Readonly<Record<string, string>> = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' };

/** `12px`, `50%`, `left` or `calc(100% - 12px)` along a side, in points. */
function along(text: string | undefined, side: number, otherwise = 0): number {
  const said = WORDS[text ?? ''] ?? text ?? '';
  const value = said.includes('(') ? worked(said, side) : Number.parseFloat(said) * (said.endsWith('%') ? side / 100 : 1);
  return Number.isNaN(value) ? otherwise : value;
}

/** A sum of points and shares: `calc()`, `min()`, `max()` and `clamp()`, one in the other. */
function worked(text: string, side: number): number {
  const words = text.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?[a-z%]*|[a-z]+(?=\()|[()+*/,-]/gi) ?? [];
  let at = 0;
  const one = (): number => {
    const word = words[at++] ?? '';
    if (word === '-') return -one();
    if (word !== '(' && !/^[a-z]+$/i.test(word)) return Number.parseFloat(word) * (word.endsWith('%') ? side / 100 : 1);
    if (word !== '(') at++;
    const all = [sum()];
    while (words[at] === ',') {
      at++;
      all.push(sum());
    }
    at++;
    if (word === 'min') return Math.min(...all);
    if (word === 'max') return Math.max(...all);
    const [low = 0, value = 0, high = 0] = all;
    return word === 'clamp' ? Math.max(low, Math.min(value, high)) : low;
  };
  const product = (): number => {
    let made = one();
    while (words[at] === '*' || words[at] === '/') made = words[at++] === '*' ? made * one() : made / one();
    return made;
  };
  const sum = (): number => {
    let made = product();
    while (words[at] === '+' || words[at] === '-') made += words[at++] === '+' ? product() : -product();
    return made;
  };
  return sum();
}

/** A text at some signs, but not inside brackets. */
function apart(text: string, sign: RegExp): string[] {
  const [out, depth] = [[''], { now: 0 }];
  for (const letter of text.trim()) {
    depth.now += letter === '(' ? 1 : letter === ')' ? -1 : 0;
    if (!depth.now && sign.test(letter)) out.push('');
    else out[out.length - 1] += letter;
  }
  return out.map((one) => one.trim()).filter(Boolean);
}

const ellipse = (x: number, y: number, rx: number, ry: number): string => `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

/** A shape of CSS as a path, in a box of this size: all of the box for `none`, and for what is no shape. */
export function pathOf(clip: string | null | undefined, { width, height }: Size): string {
  const [, name = '', inside = ''] = /^(inset|circle|ellipse|polygon|path)\(([\s\S]*)\)$/.exec((clip ?? '').trim()) ?? [];
  if (!name) return `M0 0H${width}V${height}H0Z`;
  if (name === 'path') return inside.replace(/^\s*(?:evenodd|nonzero)\s*,/, '').replace(/["']/g, '').trim();
  if (name === 'polygon') {
    const points = apart(inside.replace(/^\s*(?:evenodd|nonzero)\s*,/, ''), /,/).map((point) => apart(point, /\s/));
    return `M${points.map(([x, y]) => `${along(x, width)} ${along(y, height)}`).join('L')}Z`;
  }
  if (name === 'inset') {
    const [sides = '', round = ''] = inside.split(/\s*\bround\b\s*/);
    const four = (text: string): (string | undefined)[] => {
      const [a, b = a, c = a, d = b] = apart(text, /\s/);
      return [a, b, c, d];
    };
    const [t, r, b, l] = four(sides);
    const [top, right, bottom, left] = [along(t, height), width - along(r, width), height - along(b, height), along(l, width)];
    const [w, h] = [Math.max(0, right - left), Math.max(0, bottom - top)];
    const corners = four(round.split('/')[0] ?? '').map((c) => Math.max(0, along(c, w)));
    // corners that are too large for a side shrink together, as they do on the web
    const [tl = 0, tr = 0, br = 0, bl = 0] = corners;
    const share = Math.min(1, w / (tl + tr || 1), h / (tr + br || 1), w / (br + bl || 1), h / (bl + tl || 1));
    const [p, q, s, u] = [tl * share, tr * share, br * share, bl * share];
    const arc = (radius: number, x: number, y: number): string => (radius ? `a${radius} ${radius} 0 0 1 ${x} ${y}` : '');
    return `M${left + p} ${top}H${left + w - q}${arc(q, q, q)}V${top + h - s}${arc(s, -s, s)}H${left + u}${arc(u, -u, -u)}V${top + p}${arc(p, p, -p)}Z`;
  }
  const [sizes = '', at = ''] = inside.split(/\s*\bat\b\s*/);
  const [x = 'center', y = 'center'] = apart(at, /\s/);
  const [cx, cy] = [along(x, width, width / 2), along(y, height, height / 2)];
  const near = (a: number, side: number): number => Math.min(Math.abs(a), Math.abs(side - a));
  const far = (a: number, side: number): number => Math.max(Math.abs(a), Math.abs(side - a));
  const radius = (text: string | undefined, side: number, nearest: number, farthest: number): number => (text === 'farthest-side' ? farthest : !text || text === 'closest-side' ? nearest : Math.max(0, along(text, side)));
  const [first, second] = apart(sizes, /\s/);
  if (name === 'circle') {
    const r = radius(first, Math.hypot(width, height) / Math.SQRT2, Math.min(near(cx, width), near(cy, height)), Math.max(far(cx, width), far(cy, height)));
    return ellipse(cx, cy, r, r);
  }
  return ellipse(cx, cy, radius(first, width, near(cx, width), far(cx, width)), radius(second, height, near(cy, height), far(cy, height)));
}
