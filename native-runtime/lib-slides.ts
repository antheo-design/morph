/** Where the slides of a carousel stand and where it may rest. Everything is in points along its way, and counts up towards the last slide. */
export interface Track {
  /** the length of the box the slides move in */
  room: number;
  /** each slide: where it starts and how long it is */
  starts: readonly number[];
  sizes: readonly number[];
  /** from the start of the first slide to where it would come again in a loop */
  total: number;
  /** the places it rests at, in their order; in a loop these are those of one round */
  rests: readonly number[];
  /** the rest of each slide, by its number in `rests` */
  restOf: readonly number[];
  /** the slide each rest is of */
  slideOf: readonly number[];
  first: number;
  last: number;
  loops: boolean;
}

export interface TrackOptions {
  space: number;
  isCentered: boolean;
  /** centred slides that still leave no gap at the ends */
  isBounded: boolean;
  before: number;
  after: number;
  group: number;
  /** slides that go one by one before the groups begin */
  skip: number;
  loops: boolean;
  /** few slides stand in the middle */
  isGathered: boolean;
}

export function trackOf(room: number, sizes: readonly number[], options: TrackOptions): Track {
  const { space, isCentered, isBounded, before, after, group, skip, isGathered } = options;
  const starts: number[] = [];
  let at = options.loops ? 0 : before;
  for (const size of sizes) {
    starts.push(at);
    at += size + space;
  }
  const total = at - (options.loops ? 0 : before);
  const end = at - space + after;
  const loops = options.loops && sizes.length > 1;
  const wants = starts.map((start, i) => (isCentered ? start + (sizes[i] ?? 0) / 2 - room / 2 : start - (options.loops ? 0 : before)));
  // with centred slides the first and the last may stand in the middle too, unless that is ruled out
  const isFree = loops || (isCentered && !isBounded);
  const first = isFree ? (wants[0] ?? 0) : 0;
  const last = isFree ? (wants[wants.length - 1] ?? 0) : Math.max(0, end - room);
  const rests: number[] = [];
  const restOf: number[] = [];
  const slideOf: number[] = [];
  const gathered = isGathered && !loops && !isCentered && end < room ? -(room - end) / 2 : null;
  wants.forEach((want, i) => {
    const isHead = i < skip || (i - skip) % group === 0;
    if (isHead) {
      const rest = gathered ?? (isFree ? want : Math.min(last, Math.max(first, want)));
      const known = rests[rests.length - 1];
      if (known === undefined || Math.abs(known - rest) > 0.5) {
        rests.push(rest);
        slideOf.push(i);
      }
    }
    restOf.push(Math.max(0, rests.length - 1));
  });
  // groups may end before the last slides do
  if (!isFree && gathered === null && rests.length && last - (rests[rests.length - 1] ?? 0) > 0.5) {
    rests.push(last);
    slideOf.push(Math.max(...slideOf) + 1);
  }
  return { room, starts, sizes, total, rests, restOf, slideOf, first: gathered ?? first, last: gathered ?? last, loops };
}

const wrapped = (n: number, count: number): number => ((n % count) + count) % count;

/** The place of a stop. Stops are the numbers of the rests; in a loop they go on past the last and before the first. */
export function placeOf({ rests, total, loops }: Track, stop: number): number {
  const count = rests.length;
  if (!count) return 0;
  if (!loops) return rests[Math.min(count - 1, Math.max(0, stop))] ?? 0;
  return (rests[wrapped(stop, count)] ?? 0) + Math.floor(stop / count) * total;
}

/** The slide a stop is of. */
export const slideAt = ({ rests, slideOf, loops }: Track, stop: number): number => slideOf[loops ? wrapped(stop, rests.length || 1) : Math.min(rests.length - 1, Math.max(0, stop))] ?? 0;

/** The last stop that is not past a place. */
export function stopBefore(track: Track, at: number): number {
  const { rests, total, loops } = track;
  const round = loops && total ? Math.floor((at - (rests[0] ?? 0)) / total) : 0;
  const rest = at - round * total;
  let stop = 0;
  rests.forEach((one, i) => {
    if (one <= rest + 0.5) stop = i;
  });
  return round * rests.length + stop;
}

/** The stop nearest to a place. */
export function stopNear(track: Track, at: number): number {
  const stop = stopBefore(track, at);
  const next = track.loops ? stop + 1 : Math.min(track.rests.length - 1, stop + 1);
  return Math.abs(placeOf(track, next) - at) < Math.abs(at - placeOf(track, stop)) ? next : stop;
}

/** The stop of a slide, in a loop the one that is nearest to where it stands. */
export function stopOf(track: Track, slide: number, from: number): number {
  const stop = track.restOf[Math.min(track.restOf.length - 1, Math.max(0, slide))] ?? 0;
  const count = track.rests.length;
  if (!track.loops || !count) return stop;
  const around = Math.round((from - stop) / count);
  return stop + around * count;
}

/** How far it has got: 0 at the first slide and 1 at the last. */
export function progressOf({ first, last, total, loops }: Track, at: number): number {
  if (loops) return total ? wrapped(at - first, total) / total : 0;
  return last > first ? (at - first) / (last - first) : 0;
}

export interface LetGo {
  /** how long the finger was down, in milliseconds */
  took: number;
  /** which way it went: 1 towards the last slide */
  way: 1 | -1;
  shortSwipes: boolean;
  longSwipes: boolean;
  longSwipesMs: number;
  longSwipesRatio: number;
}

/** Where it goes when a finger lets it go: a quick swipe always turns the slide, a slow one when it went far enough. */
export function stopAfter(track: Track, from: number, at: number, { took, way, shortSwipes, longSwipes, longSwipesMs, longSwipesRatio }: LetGo): number {
  const stop = stopBefore(track, at);
  const [here, next] = [placeOf(track, stop), placeOf(track, stop + 1)];
  if (next === here) return stop;
  const share = (at - here) / (next - here);
  if (took > longSwipesMs) {
    if (!longSwipes) return from;
    return way > 0 ? (share >= longSwipesRatio ? stop + 1 : stop) : share > 1 - longSwipesRatio ? stop + 1 : stop;
  }
  if (!shortSwipes) return from;
  if (way < 0) return stop;
  return share > 0 ? stop + 1 : stop;
}

/** A place that a finger has pulled past the ends: it follows less the further it goes. */
export function resisted(at: number, first: number, last: number, ratio: number): number {
  'worklet';
  if (at < first) return first - (first - at) ** ratio;
  if (at > last) return last + (at - last) ** ratio;
  return at;
}

export interface Laid {
  room: number;
  starts: readonly number[];
  sizes: readonly number[];
  /** what stands between two slides */
  gap: number;
}

export interface Resting {
  /** where a slide stands in the room, by the room that is left beside it */
  align: (room: number, size: number, index: number) => number;
  /** how many slides go at once; as many as fit where it is 0 */
  group: number;
  /** no gap at the ends: `trim` leaves out the rests that are the same then */
  contain: 'trim' | 'keep' | null;
  loops: boolean;
}

/** The track of slides that stand somewhere already. */
export function trackAlong({ room, starts, sizes, gap }: Laid, { align, group, contain, loops: wantsLoop }: Resting): Track {
  const from = starts[0] ?? 0;
  const endOf = (i: number): number => (starts[i] ?? 0) + (sizes[i] ?? 0);
  const total = sizes.length ? endOf(sizes.length - 1) - from + gap : 0;
  // each slide has to be able to leave on one side before it is wanted on the other
  const loops = wantsLoop && sizes.length > 1 && total - Math.max(...sizes) >= room - 1;
  const heads: number[] = [];
  starts.forEach((_, i) => {
    const head = heads[heads.length - 1];
    if (head === undefined || (group > 0 ? i - head >= group : endOf(i) - (starts[head] ?? 0) > room + 1)) heads.push(i);
  });
  const wants = heads.map((head, n) => (starts[head] ?? 0) - align(room, endOf((heads[n + 1] ?? sizes.length) - 1) - (starts[head] ?? 0), n));
  const end = Math.max(0, total - gap + from - room);
  const isHeld = !loops && contain !== null;
  const [rests, restOf, slideOf]: [number[], number[], number[]] = [[], [], []];
  wants.forEach((want, n) => {
    const rest = isHeld ? Math.min(end, Math.max(0, want)) : want;
    const known = rests[rests.length - 1];
    if (known === undefined || !isHeld || contain === 'keep' || Math.abs(known - rest) > 1) {
      rests.push(rest);
      slideOf.push(heads[n] ?? 0);
    }
    for (let i = heads[n] ?? 0; i < (heads[n + 1] ?? sizes.length); i++) restOf.push(rests.length - 1);
  });
  return { room, starts, sizes, total, rests, restOf, slideOf, first: rests[0] ?? 0, last: rests[rests.length - 1] ?? 0, loops };
}

/** How many rounds further on a slide of a loop stands, when a place is in the middle of the room. */
export function roundOf(at: number, room: number, start: number, size: number, total: number): number {
  'worklet';
  return total > 0 ? Math.round((at + room / 2 - (start + size / 2)) / total) : 0;
}
