/** Where something that hangs on an element is put: the maths of Radix's popper, without a layout engine. */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export type Side = 'top' | 'right' | 'bottom' | 'left';
export type Align = 'start' | 'center' | 'end';

export interface Placing {
  side?: Side;
  align?: Align;
  sideOffset?: number;
  alignOffset?: number;
  avoidCollisions?: boolean;
  collisionPadding?: number;
}

const OPPOSITE: Readonly<Record<Side, Side>> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

const roomAt = (anchor: Rect, screen: Size, to: Side): number => (to === 'top' ? anchor.y : to === 'left' ? anchor.x : to === 'bottom' ? screen.height - anchor.y - anchor.height : screen.width - anchor.x - anchor.width);

/** The top left corner of the content. It takes the other side when its own has no room and that one has more. */
export function place(anchor: Rect, content: Size, screen: Size, { side = 'bottom', align = 'center', sideOffset = 0, alignOffset = 0, avoidCollisions = true, collisionPadding = 8 }: Placing = {}): { left: number; top: number; side: Side } {
  const room = (to: Side): number => roomAt(anchor, screen, to) - sideOffset - collisionPadding;
  const needed = side === 'top' || side === 'bottom' ? content.height : content.width;
  const chosen = avoidCollisions && room(side) < needed && room(OPPOSITE[side]) > room(side) ? OPPOSITE[side] : side;
  const along = (start: number, size: number, wanted: number): number => (align === 'start' ? start + alignOffset : align === 'end' ? start + size - wanted - alignOffset : start + (size - wanted) / 2 + alignOffset);
  let left = chosen === 'left' ? anchor.x - content.width - sideOffset : chosen === 'right' ? anchor.x + anchor.width + sideOffset : along(anchor.x, anchor.width, content.width);
  let top = chosen === 'top' ? anchor.y - content.height - sideOffset : chosen === 'bottom' ? anchor.y + anchor.height + sideOffset : along(anchor.y, anchor.height, content.height);
  if (avoidCollisions) {
    const within = (value: number, size: number, limit: number): number => Math.max(collisionPadding, Math.min(value, limit - size - collisionPadding));
    left = within(left, content.width, screen.width);
    top = within(top, content.height, screen.height);
  }
  return { left, top, side: chosen };
}

/**
 * Lengths that a style asks of what the content hangs on (`w-(--radix-popover-trigger-width)`): numbers far from any
 * length, which stand for it until the content is placed. A sum with one keeps what is added to it.
 */
const FAR = 1e6;
export const ANCHOR_WIDTH = FAR;
export const ANCHOR_HEIGHT = 2 * FAR;
export const AVAILABLE_WIDTH = 3 * FAR;
export const AVAILABLE_HEIGHT = 4 * FAR;
/** The point of the content that is nearest to what it hangs on, from which it grows. */
export const ANCHOR_ORIGIN = '50.01% 50.01%';

const LENGTHS = ['width', 'minWidth', 'maxWidth', 'height', 'minHeight', 'maxHeight'] as const;
const FROM: Readonly<Record<Align, string>> = { start: '0%', center: '50%', end: '100%' };

type Sized = Partial<Record<(typeof LENGTHS)[number], unknown>> & { transformOrigin?: unknown };

/** What a style asks of the anchor, answered; undefined when it asks nothing. */
export function byAnchor(style: Sized | null | undefined, anchor: Rect | null, screen: Size, side: Side, { align = 'center', sideOffset = 0, collisionPadding = 8 }: Placing = {}): Record<string, number | string | undefined> | undefined {
  if (!style) return undefined;
  const isUpright = side === 'top' || side === 'bottom';
  const answers = anchor && [
    anchor.width,
    anchor.height,
    isUpright ? screen.width - 2 * collisionPadding : roomAt(anchor, screen, side) - sideOffset - collisionPadding,
    isUpright ? roomAt(anchor, screen, side) - sideOffset - collisionPadding : screen.height - 2 * collisionPadding,
  ];
  const out: Record<string, number | string | undefined> = {};
  for (const name of LENGTHS) {
    const asked = style[name];
    if (typeof asked !== 'number' || asked < FAR / 2) continue;
    const which = Math.round(asked / FAR);
    const answer = answers?.[which - 1];
    out[name] = answer === undefined ? undefined : Math.max(0, answer + asked - which * FAR);
  }
  if (style.transformOrigin === ANCHOR_ORIGIN) out.transformOrigin = isUpright ? `${FROM[align]} ${side === 'top' ? '100%' : '0%'}` : `${side === 'left' ? '100%' : '0%'} ${FROM[align]}`;
  return Object.keys(out).length ? out : undefined;
}
