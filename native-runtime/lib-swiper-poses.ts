import { towards, type DeepStep } from './look-depth';

export interface CreativePose {
  translate?: readonly (number | string)[];
  rotate?: readonly number[];
  scale?: number;
  opacity?: number;
  shadow?: boolean;
  origin?: string;
}

/** An effect as the UI thread needs it, with every option filled in. */
export type Effect =
  | { kind: 'slide' }
  | { kind: 'fade'; isCrossed: boolean }
  | { kind: 'coverflow'; rotate: number; stretch: number | string; depth: number; scale: number; modifier: number }
  | { kind: 'cards'; offset: number; turn: number }
  | { kind: 'flip'; isLimited: boolean }
  | { kind: 'cube' }
  | { kind: 'creative'; prev: CreativePose; next: CreativePose; limit: number; factor: number; isDeep: boolean };

/** How a slide looks for a place of the Swiper. */
export interface Pose {
  steps: DeepStep[];
  origin: string;
  opacity: number;
  zIndex: number;
  /** how dark the shades on its sides are */
  before: number;
  after: number;
  /** the slide in front, which takes the touches */
  isFront: boolean;
}

/** How far from the eye the slides of an effect are, as Swiper's own style says. */
export const EYE = 1200;

const share = (value: number | string, size: number): number => {
  'worklet';
  return typeof value === 'string' && value.endsWith('%') ? (Number.parseFloat(value) / 100) * size : Number.parseFloat(String(value)) || 0;
};

/** Whether the slides of an effect lie on each other in one place, instead of side by side. */
export const isStacked = ({ kind }: Effect): boolean => {
  'worklet';
  return kind !== 'slide' && kind !== 'coverflow';
};

export interface Seat {
  /** the slide's start and length along the way, and its size across it */
  start: number;
  size: number;
  across: number;
  /** where it is when it rests as the active one */
  rest: number;
  room: number;
  total: number;
  loops: boolean;
  isAcross: boolean;
  /** 1, or -1 where slides go from right to left */
  sign: number;
}

/**
 * The pose of one slide. `gone` counts slides: 0 for the active one, 1 for the one before it, -1 for the one after it. The
 * row itself moves for slides that stand side by side.
 */
export function poseOf(effect: Effect, at: number, seat: Seat, space: number): Pose {
  'worklet';
  const { start, size, across, rest, room, total, loops, isAcross, sign } = seat;
  // in a loop a slide stands where it is nearest to what is shown
  const round = loops && total ? Math.round((at - rest) / total) * total : 0;
  const step = size + space || 1;
  const gone = (at - rest - round) / step;
  const far = Math.abs(gone);
  const along = (by: number): DeepStep[] => (by ? [isAcross ? { translateX: by * sign } : { translateY: by }] : []);
  const pose: Pose = { steps: [], origin: 'center', opacity: 1, zIndex: 0, before: 0, after: 0, isFront: far < 0.5 };
  if (effect.kind === 'slide') return { ...pose, steps: along(round) };

  const width = isAcross ? size : across;
  const height = isAcross ? across : size;
  // slides that lie on each other are put where the active one rests; the others stand in their row, which moves
  const moved = isStacked(effect) ? -rest : round;
  // everything is seen from the middle of the box, however far from it the slide is
  const off = start + moved - (isStacked(effect) ? 0 : at) + size / 2 - room / 2;
  const place = (steps: readonly DeepStep[]): DeepStep[] => [...along(moved), ...along(-off), { perspective: EYE }, ...along(off), ...steps];

  if (effect.kind === 'coverflow') {
    const away = (-off / (size || 1)) * effect.modifier;
    const turn = effect.rotate * away;
    const steps = [...along(share(effect.stretch, size) * away), ...towards(-effect.depth * Math.abs(away)), ...(isAcross ? [{ rotateY: `${turn * sign}deg` }] : [{ rotateX: `${-turn}deg` }]), { scale: 1 - (1 - effect.scale) * Math.abs(away) }];
    return { ...pose, steps: place(steps), zIndex: 1 - Math.abs(Math.round(away)), before: Math.max(0, away), after: Math.max(0, -away), isFront: true };
  }
  if (effect.kind === 'fade') return { ...pose, steps: along(-rest), opacity: effect.isCrossed ? Math.max(0, 1 - far) : 1 + Math.min(0, Math.max(-1, gone)) };
  if (effect.kind === 'flip') {
    const turn = -180 * (effect.isLimited ? Math.max(-1, Math.min(1, gone)) : gone);
    return { ...pose, steps: place([isAcross ? { rotateY: `${turn * sign}deg` } : { rotateX: `${-turn}deg` }]), zIndex: Math.round(-far * 10), opacity: far < 0.5 ? 1 : 0, before: Math.max(0, gone), after: Math.max(0, -gone) };
  }
  if (effect.kind === 'cube') {
    // the face stands half a side before the middle of the cube, and the cube half a side behind the glass
    const turn = -90 * Math.max(-1, Math.min(1, gone));
    const steps = [...towards(-size / 2), isAcross ? { rotateY: `${turn * sign}deg` } : { rotateX: `${-turn}deg` }, ...towards(size / 2)];
    return { ...pose, steps: place(steps), zIndex: Math.round(-far * 10), opacity: far < 1 ? 1 : 0, before: Math.max(0, gone), after: Math.max(0, -gone) };
  }
  if (effect.kind === 'cards') {
    const side = gone < 0 ? 1 : -1;
    const near = Math.min(far, 4);
    // the card on its way swings out to its side, and is behind the next one when it comes back
    const swing = far < 1 ? Math.sin(Math.PI * far) * 0.5 * size : 0;
    const lay = near * (effect.offset / 100) * size;
    const steps = [...along(side * (lay + (gone > 0 ? swing : swing * 0.25))), ...towards(-100 * near), { rotateZ: `${side * effect.turn * near * sign}deg` }];
    return { ...pose, steps: place(steps), zIndex: Math.round(10 - far * 2), opacity: far > 4 ? 0 : 1, before: Math.min(1, far * 0.5), after: 0 };
  }
  const by = Math.max(-effect.limit, Math.min(effect.limit, gone));
  const to = by < 0 ? effect.next : effect.prev;
  const [x = 0, y = 0, z = 0] = to.translate ?? [];
  const [rx = 0, ry = 0, rz = 0] = to.rotate ?? [];
  const m = Math.abs(by) * effect.factor;
  const steps: DeepStep[] = [{ translateX: share(x, width) * m }, { translateY: share(y, height) * m }, ...towards((Number.parseFloat(String(z)) || 0) * m), { rotateX: `${rx * m}deg` }, { rotateY: `${ry * m}deg` }, { rotateZ: `${rz * m}deg` }, { scale: 1 - (1 - (to.scale ?? 1)) * m }];
  return {
    ...pose,
    steps: effect.isDeep ? place(steps) : [...along(-rest), ...steps],
    origin: to.origin ?? 'center',
    opacity: 1 - (1 - (to.opacity ?? 1)) * Math.min(1, m),
    zIndex: Math.round(-far * 10),
    before: to.shadow ? Math.min(1, far) : 0,
  };
}
