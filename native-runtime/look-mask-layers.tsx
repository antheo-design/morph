import MaskedViewClass from '@react-native-masked-view/masked-view';
import { cloneElement, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { Image, StyleSheet, View, type ImageStyle, type StyleProp, type TextStyle, type ViewProps, type ViewStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { inlineAt, textIn } from './data-address';
import { cssGradient } from './look-css';
import { apart, type Masked } from './look-mask';

const MaskedView = MaskedViewClass as unknown as ComponentType<ViewProps & { maskElement: ReactElement }>;

export interface MaskLayersProps {
  /** `mask-image` as CSS has it: gradients, and pictures as `url(…)`; undefined for the whole element */
  image: string | undefined;
  /** the lists of `mask-size`, `mask-position` and `mask-repeat` */
  size?: string;
  position?: string;
  repeat?: string;
  /** `mask-composite: intersect`: it shows only where every layer covers */
  all?: boolean;
  /** the element is a picture, which is told that it fills the view that has the size */
  sized?: boolean;
  /** draws the layers that no style of a phone has: `conic-gradient()`, and those that repeat (skin-layers.tsx) */
  draws?: Draws;
  children: Masked;
}

type Draws = ComponentType<{ image: string; size?: string; position?: string; repeat?: string }>;

/** `mask-image` of any layers: each covers its own share of the element, in tiles where it is smaller. */
export function MaskLayers({ image, size, position, repeat, all, sized, draws, children: box }: MaskLayersProps): ReactNode {
  const { around, inside: own } = apart(box.props.style);
  const inside: TextStyle = { ...own, ...(sized && around.width !== undefined && { width: '100%' }), ...(sized && around.height !== undefined && { height: '100%' }) };
  const layers = image && image !== 'none' ? layersOf(image) : [];
  const [sizes, positions, repeats] = [size, position, repeat].map((list) => (list ? layersOf(list) : []));
  const covers = layers.map((layer, i) => <Layer key={i} image={layer} size={nth(sizes, i)} position={nth(positions, i)} repeat={nth(repeats, i)} draws={draws} />);
  const element = cloneElement(box, { style: inside });
  // the view stays when nothing is masked, so that what is in it keeps its state
  if (!all || covers.length < 2) return <MaskedView style={around} pointerEvents={box.props.pointerEvents} maskElement={<View style={StyleSheet.absoluteFill}>{covers.length ? covers : <View style={[StyleSheet.absoluteFill, styles.whole]} />}</View>}>{element}</MaskedView>;
  const [first, ...more] = covers;
  return (
    <MaskedView style={around} pointerEvents={box.props.pointerEvents} maskElement={first as ReactElement}>
      {more.reduce<ReactElement>((within, one, i) => <MaskedView key={i} style={styles.fills} maskElement={one}>{within}</MaskedView>, element)}
    </MaskedView>
  );
}

/** The layers of a mask by themselves, for what draws an element through them: all of its box where there are none. */
export function MaskCover({ image, size, position, repeat, all, draws }: Omit<MaskLayersProps, 'children' | 'sized'>): ReactElement {
  const layers = image && image !== 'none' ? layersOf(image) : [];
  const [sizes, positions, repeats] = [size, position, repeat].map((list) => (list ? layersOf(list) : []));
  const covers = layers.map((layer, i) => <Layer key={i} image={layer} size={nth(sizes, i)} position={nth(positions, i)} repeat={nth(repeats, i)} draws={draws} />);
  const [first, ...more] = covers;
  if (!first) return <View style={[styles.fills, styles.whole]} />;
  return <View style={styles.fills}>{all ? more.reduce<ReactElement>((within, one, i) => <MaskedView key={i} style={StyleSheet.absoluteFill} maskElement={one}>{within}</MaskedView>, first) : covers}</View>;
}

interface LayerProps {
  image: string;
  size?: string;
  position?: string;
  repeat?: string;
  draws?: Draws | undefined;
}

function Layer({ image, size, position, repeat, draws: Drawn }: LayerProps): ReactElement {
  const address = /^url\(\s*(["']?)(.*)\1\s*\)$/is.exec(image)?.[2];
  if (address === undefined) {
    const tile = tileOf(image);
    if (Drawn && !tile && /^(?:conic|repeating)-/i.test(image)) return <View style={StyleSheet.absoluteFill}><Drawn image={image} {...(size && { size })} {...(position && { position })} {...(repeat && { repeat })} /></View>;
    const looks = tile ?? { backgroundImage: cssGradient(image), ...(size && { backgroundSize: size }), ...(position && { backgroundPosition: position }), ...(repeat && { backgroundRepeat: repeat }) };
    return <View style={[StyleSheet.absoluteFill, looks as ViewStyle]} />;
  }
  // a mask that is drawn in the page is nowhere here
  if (address.startsWith('#')) return <View style={[StyleSheet.absoluteFill, styles.whole]} />;
  const drawing = drawingIn(address);
  if (drawing) return <Placed size={size} position={position}>{(fit) => <SvgXml xml={drawing} width="100%" height="100%" {...(fit && { preserveAspectRatio: fit })} />}</Placed>;
  return <Image source={{ uri: address }} style={[StyleSheet.absoluteFill, { objectFit: size === 'cover' || size === 'contain' ? size : 'fill' }] as StyleProp<ImageStyle>} />;
}

const FROM: Readonly<Record<string, string>> = { 'to bottom': '0% 0%', 'to right': '0% 0%', 'to top': '0% 100%', 'to left': '100% 0%', '180deg': '0% 0%', '90deg': '0% 0%', '0deg': '0% 100%', '270deg': '100% 0%' };

/** `repeating-linear-gradient` straight down or across: one length of it, as a tile. A phone repeats a tile, and no gradient. */
function tileOf(image: string): object | null {
  const inside = /^repeating-linear-gradient\((.*)\)$/is.exec(image)?.[1];
  if (inside === undefined) return null;
  const [first = '', ...rest] = layersOf(inside);
  const way = FROM[first.toLowerCase()] ? first.toLowerCase() : 'to bottom';
  const stops = way === first.toLowerCase() ? rest : [first, ...rest];
  const length = Number.parseFloat(/([\d.]+)px$/.exec(stops[stops.length - 1] ?? '')?.[1] ?? '');
  if (!length) return null;
  return { backgroundImage: cssGradient(`linear-gradient(${[way, ...stops].join(', ')})`), backgroundSize: /top|bottom|^0|180/.test(way) ? `100% ${length}px` : `${length}px 100%`, backgroundPosition: FROM[way], backgroundRepeat: 'repeat' };
}

/** A drawing in a box of its `mask-size`, which stands at its `mask-position`. */
function Placed({ size = 'auto', position = '0% 0%', children }: { size?: string | undefined; position?: string | undefined; children: (fit: string | null) => ReactElement }): ReactElement {
  const [x, y] = placeOf(position);
  // it keeps its proportions and fills the element as far as they let it
  if (/^(?:auto|contain|cover)(?: auto)?$/.test(size)) return <View style={StyleSheet.absoluteFill}>{children(size === 'auto' ? null : `x${ALIGNED[Math.round(x / 50)]}Y${ALIGNED[Math.round(y / 50)]} ${size === 'cover' ? 'slice' : 'meet'}`)}</View>;
  const [width = 'auto', height = width] = size.split(/\s+/);
  // what is left over stands on both sides of it, in the shares the position says
  return (
    <View style={[StyleSheet.absoluteFill, styles.row]}>
      <View style={{ flexGrow: x }} />
      <View style={{ width: sideOf(width) ?? sideOf(height), height: '100%' }}>
        <View style={{ flexGrow: y }} />
        <View style={{ height: sideOf(height) ?? sideOf(width) }}>{children(null)}</View>
        <View style={{ flexGrow: 100 - y }} />
      </View>
      <View style={{ flexGrow: 100 - x }} />
    </View>
  );
}

const ALIGNED = ['Min', 'Mid', 'Max'];

/** `12px`, `50%`; undefined for `auto`. */
const sideOf = (text: string): number | `${number}%` | undefined => (/%$/.test(text) ? (text as `${number}%`) : /^[\d.]/.test(text) ? parseFloat(text) : undefined);

const SIDES: Readonly<Record<string, number>> = { left: 0, top: 0, center: 50, right: 100, bottom: 100 };

/** A position as the shares of the space that is left over before it, across and down. */
function placeOf(text: string): [x: number, y: number] {
  const [first = 'center', second = 'center'] = text.split(/\s+/);
  const [across, down] = /^(?:top|bottom)$/.test(first) || /^(?:left|right)$/.test(second) ? [second, first] : [first, second];
  const share = (one: string): number => SIDES[one] ?? (/%$/.test(one) ? Math.min(100, Math.max(0, parseFloat(one))) : 0);
  return [share(across), share(down)];
}

/** The markup of `data:image/svg+xml,…`; null for the address of another picture. */
function drawingIn(address: string): string | null {
  const inline = inlineAt(address);
  return inline?.kind === 'image/svg+xml' ? textIn(inline) : null;
}

/** CSS starts a shorter list again from its beginning. */
const nth = (list: readonly string[] | undefined, i: number): string | undefined => (list?.length ? list[i % list.length] : undefined);

/** The layers of a list: what is between its commas, those in brackets and in quotes left alone. */
function layersOf(text: string): string[] {
  const out = [''];
  let [depth, quote] = [0, ''];
  for (const c of text) {
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    if (c === ',' && !depth && !quote) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map((one) => one.trim()).filter(Boolean);
}

const styles = StyleSheet.create({ row: { flexDirection: 'row' }, fills: { flexGrow: 1, flexShrink: 1 }, whole: { backgroundColor: 'black' } });
