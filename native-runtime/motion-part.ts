import type { Movers } from './lib-part';
import { MovingPressable } from './motion-press';
import { MovingText, MovingView } from './motion-ref';

/** Draws a part of a library whose style goes from one state to the next as its transition says: `<Switch.Thumb moving={MOVING} />`. */
export const MOVING: Movers = { View: MovingView, Pressable: MovingPressable, Text: MovingText };
