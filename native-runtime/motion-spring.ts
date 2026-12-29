/**
 * The spring of Motion (motion.dev), written so that it also runs on the UI thread. Reanimated's withSpring moves
 * differently when a spring is heavily damped, starts with speed, or is described by a duration, so it is not used.
 * Times are in milliseconds, speeds in units per second.
 */

export interface SpringOptions {
  stiffness?: number;
  damping?: number;
  mass?: number;
  /** instead of stiffness, damping and mass: how long it takes, and how much it swings past its end */
  duration?: number;
  bounce?: number;
  /** in seconds: when it first looks as if it has arrived */
  visualDuration?: number;
  /** below this speed, and this near to its end, it has come to rest */
  restSpeed?: number;
  restDelta?: number;
}

/** A movement worked out for any moment, without the moments before it. */
export interface Movement {
  /** when it is over, for one that ends at a set time; null for one that ends when it is at rest */
  ends: number | null;
  valueAt: (t: number) => number;
  /** units per second */
  speedAt: (t: number) => number;
  isDoneAt: (t: number) => boolean;
  to: number;
}

function isPhysics(value: number | undefined, canBeZero: boolean): value is number {
  'worklet';
  return value !== undefined && (canBeZero ? value >= 0 : value > 0) && value < Infinity;
}

/** How strongly a bounce is damped: 1 comes to rest as fast as it can without swinging, less swings, more creeps. */
function ratioOfBounce(bounce: number): number {
  'worklet';
  return bounce < 0 ? 1 / Math.max(1 + bounce, 0.05) : Math.max(1 - bounce, 0.05);
}

/** Newton's method, with the eleven steps Motion takes. */
function rootOf(value: (x: number) => number, slope: (x: number) => number, guess: number): number {
  'worklet';
  let x = guess;
  for (let i = 1; i < 12; i++) x -= value(x) / slope(x);
  return x;
}

/** What to multiply the frequency of an overdamped spring with, so that it arrives when the critically damped one does. */
function creep(ratio: number, critical: number): number {
  'worklet';
  if (!(ratio > 1)) return 1;
  const root = Math.sqrt(ratio * ratio - 1);
  const slow = ratio - root;
  const fast = ratio + root;
  const left = 2 * root * Math.exp(-critical) * (1 + critical);
  const at = rootOf(
    (x) => fast * Math.exp(-slow * x) - slow * Math.exp(-fast * x) - left,
    (x) => Math.exp(-fast * x) - Math.exp(-slow * x),
    critical,
  );
  return at / critical;
}

/** The stiffness and damping of a spring that has come to rest after `duration` milliseconds. */
function physicsOf(duration: number, bounce: number): { stiffness: number; damping: number; ends: number } {
  'worklet';
  const ratio = ratioOfBounce(bounce);
  const seconds = Math.min(10, Math.max(0.01, duration / 1000));
  const near = 0.001;
  let value: (x: number) => number;
  let slope: (x: number) => number;
  if (ratio < 1) {
    const swing = Math.sqrt(1 - ratio * ratio);
    value = (x) => near - (ratio / swing) * Math.exp(-x * ratio * seconds);
    slope = (x) => ((ratio * ratio * seconds) / swing) * Math.exp(-x * ratio * seconds);
  } else {
    value = (x) => Math.exp(-x * seconds) * (x * seconds + 1) - near;
    slope = (x) => Math.exp(-x * seconds) * (-x * seconds * seconds);
  }
  const critical = rootOf(value, slope, 5 / seconds);
  const frequency = critical * creep(ratio, critical * seconds);
  return { stiffness: frequency * frequency, damping: ratio * 2 * frequency, ends: seconds * 1000 };
}

/** The physics a spring's options stand for. Values no spring can have are left out, as Motion does. */
function resolve(options: SpringOptions): { stiffness: number; damping: number; mass: number; ends: number | null; timed: boolean } {
  'worklet';
  const { duration, bounce, visualDuration } = options;
  const stiffness = isPhysics(options.stiffness, false) ? options.stiffness : undefined;
  const damping = isPhysics(options.damping, true) ? options.damping : undefined;
  const mass = isPhysics(options.mass, false) ? options.mass : undefined;
  const timed = stiffness === undefined && damping === undefined && mass === undefined && (duration !== undefined || bounce !== undefined);
  if (!timed) return { stiffness: stiffness ?? 100, damping: damping ?? 10, mass: mass ?? 1, ends: null, timed };
  let made: { stiffness: number; damping: number; ends: number | null };
  if (visualDuration) {
    const ratio = ratioOfBounce(bounce ?? 0);
    const turn = (2 * Math.PI) / 1.2;
    const frequency = (turn / visualDuration) * creep(ratio, turn);
    made = { stiffness: frequency * frequency, damping: 2 * ratio * frequency, ends: null };
  } else made = physicsOf(duration ?? 800, bounce ?? 0.3);
  const holds = isPhysics(made.stiffness, false) && isPhysics(made.damping, true);
  return { stiffness: holds ? made.stiffness : 100, damping: holds ? made.damping : 10, mass: 1, ends: made.ends, timed };
}

/** The movement of a spring from one value to another, that starts with a speed. */
export function spring(from: number, to: number, speed: number, options: SpringOptions): Movement {
  'worklet';
  const { stiffness, damping, mass, ends, timed } = resolve(options);
  const ratio = damping / (2 * Math.sqrt(stiffness * mass));
  // per millisecond from here on
  const frequency = Math.sqrt(stiffness / mass) / 1000;
  const decay = ratio * frequency;
  const delta = to - from;
  // one with a set duration starts from rest, so that it is at rest when the time is over
  const start = ends === null ? -speed / 1000 : 0;
  const isSmall = Math.abs(delta) < 5;
  const restSpeed = options.restSpeed || (isSmall ? 0.01 : 2);
  const restDelta = options.restDelta || (isSmall ? 0.005 : 0.5);

  let valueAt: (t: number) => number;
  let slopeAt: (t: number) => number;
  if (ratio < 1) {
    const swing = frequency * Math.sqrt(1 - ratio * ratio);
    const a = (start + decay * delta) / swing;
    valueAt = (t) => to - Math.exp(-decay * t) * (a * Math.sin(swing * t) + delta * Math.cos(swing * t));
    slopeAt = (t) => Math.exp(-decay * t) * ((decay * a + delta * swing) * Math.sin(swing * t) + (decay * delta - a * swing) * Math.cos(swing * t));
  } else if (ratio === 1) {
    const c = start + frequency * delta;
    valueAt = (t) => to - Math.exp(-frequency * t) * (delta + c * t);
    slopeAt = (t) => Math.exp(-frequency * t) * (frequency * c * t - start);
  } else {
    const spread = frequency * Math.sqrt(ratio * ratio - 1);
    const slow = decay - spread;
    const fast = decay + spread;
    // a very stiff one snaps into place instead of creeping, which is what a drag against its limits counts on
    const limit = spread < 1 || timed ? Infinity : 300 / spread;
    const p = (start + decay * delta) / spread;
    const s = (delta + p) / 2;
    const f = (delta - p) / 2;
    const left = (rate: number, t: number): number => Math.exp(t > limit ? (decay - rate) * limit - decay * t : -rate * t);
    valueAt = (t) => to - s * left(slow, t) - f * left(fast, t);
    slopeAt = (t) => slow * s * left(slow, t) + fast * f * left(fast, t);
  }
  return {
    ends,
    to,
    valueAt,
    speedAt: (t) => slopeAt(t) * 1000,
    isDoneAt: (t) => ends !== null ? t >= ends : Math.abs(slopeAt(t) * 1000) <= restSpeed && Math.abs(to - valueAt(t)) <= restDelta,
  };
}
