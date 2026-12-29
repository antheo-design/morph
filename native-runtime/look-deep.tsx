import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType, type ReactNode, type Ref } from 'react';
import { View, type HostInstance, type LayoutChangeEvent } from 'react-native';
import { createAnimatedComponent, makeMutable, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { attach } from './element-ref';
import { around, fromMiddle, inPoints, nearness, poses, seenIn, type Chain, type DeepStep, type Frame, type Place, type Turning, type Way } from './look-depth';
import { flatOf } from './skin-box';

type Flat = { [property: string]: any };

interface Own<T> {
  /** what the element is: a View when nothing is said */
  is?: T;
  /** `perspective`: how far from the eye what stands in it is */
  perspective?: number | string | undefined;
  /** `perspective-origin` */
  eye?: Place;
  /** `transform-style: preserve-3d`: what stands in it is turned with it */
  turns?: boolean;
  /** `is` is an element of Motion, which moves by itself: it takes `depth`, and says there what turns it */
  isMoved?: boolean;
  style?: any;
  children?: any;
  ref?: Ref<any> | undefined;
}

/** Its own props, and those of what it is: the style is that one's, so that a style that asks knows what it is told. */
export type DeepProps<T extends ComponentType<any> = typeof View> = Omit<Own<T>, 'style'> & Omit<ComponentProps<T>, Exclude<keyof Own<T>, 'style'>>;

/** What an element of Motion is told of the scene it stands in. */
export interface Depth {
  /** how it is seen from outside; null when it stands in no scene, or is not measured yet */
  chain: Chain | null;
  /** it is not turned itself: what stands in it is */
  turns: boolean;
  /** what is nearer lies over what is farther */
  isSorted: boolean;
  tell: (turning: Turning) => void;
}

/** A box that others stand in, for them to know how they are seen. */
interface Level {
  view: () => HostInstance | null;
  perspective?: number | undefined;
  eye?: Place;
  /** what stands in it lies before and behind each other, not one over the other as it is written */
  isDeep: boolean;
  /** how the box itself is turned, and around what */
  steps: readonly DeepStep[];
  origin?: Place;
  /** what code has written over its transform */
  written: readonly DeepStep[] | null;
  /** what turns it while the app runs, once that is known; undefined for a box that stands as it is written */
  turning?: Turning | null | undefined;
  /** how it gets from one turn to the next */
  moves?: Flat | undefined;
  /** what stands in it, told when its size (`true`) or its turn is another one */
  told: Set<(isSize: boolean) => void>;
  up: Level | null;
}

const Around = createContext<Level | null>(null);

/**
 * An element of a scene in three dimensions. On the web `perspective` and `preserve-3d` make one space of all boxes in a
 * box; React Native turns each view by itself, seen from its own middle. So a box that others stand in is not turned
 * itself, and each one in it gets all that is between it and the eye as one transform: where the eye is, how the boxes
 * around it are turned, and its own.
 */
export function Deep<T extends ComponentType<any> = typeof View>(all: DeepProps<T>): ReactNode {
  const { is = View, perspective, eye, turns = false, isMoved = false, style, ref, onLayout, children, ...props } = all as Own<ComponentType<any>> & { onLayout?: (event: LayoutChangeEvent) => void };
  const up = useContext(Around);
  const box = flatOf(style) as Flat;
  const own = useMemo(() => stepsIn(box['transform']), [JSON.stringify(box['transform'])]);
  const origin = box['transformOrigin'] as Place;
  const distance = Number.parseFloat(String(perspective)) || undefined;
  const isLevel = turns || distance !== undefined;

  const host = useRef<HostInstance | null>(null);
  const given = useRef(ref);
  given.current = ref;
  const [take] = useState(() => (view: HostInstance | null) => {
    if (!view) return undefined;
    host.current = view;
    const detach = attach(given.current, view);
    return () => {
      host.current = null;
      detach();
    };
  });

  const [told] = useState(() => new Set<(isSize: boolean) => void>());
  const moves = turns ? movesOf(box) : undefined;
  // another one only when it says something else: all that stands in it is worked out again then
  const says = JSON.stringify([distance, eye, turns, turns && [own, origin, moves]]);
  const [turning, setTurning] = useState<Turning | null>(null);
  const level = useMemo<Level | null>(
    () => (isLevel ? { view: () => host.current, perspective: distance, eye, isDeep: turns, steps: turns ? own : [], origin, written: null, turning: isMoved && turns ? turning : undefined, moves, told, up: turns ? up : null } : null),
    [says, told, up, turning],
  );

  // another number when a box around it was turned by code
  const [ring, setRing] = useState(0);
  const [frames, setFrames] = useState<readonly Frame[] | null>(null);
  // what is measured is there at once, and only what comes after that moves
  const [isPlaced, setPlaced] = useState(false);
  const isSeen = up !== null && !turns;
  const measure = (): void => {
    if (!isSeen || !host.current) return;
    const found: Frame[] = [];
    for (let at: Level | null = up; at; at = at.up) {
      const around = at.view();
      if (!around) return;
      found.unshift(frameIn(host.current, around), sizeOf(around));
    }
    setFrames((known) => (known && JSON.stringify(known) === JSON.stringify(found) ? known : found));
  };
  const isSorted = !!up?.isDeep && box['zIndex'] == null;
  const seen = (steps: readonly DeepStep[]): Flat => {
    if (!up || !frames) return { transform: steps };
    const all = seenIn(chainOf(up, frames), steps, origin);
    return { transform: all, transformOrigin: 'center', ...(isSorted && { zIndex: nearness(all) }) };
  };

  const [keyframes] = useState<Known>(() => new Map());
  // `element.style.transform` counts until the component itself says another one
  const written = useRef<{ steps: readonly DeepStep[]; over: readonly DeepStep[] } | null>(null);
  // in a box that Motion turns, an element follows on the UI thread, and so does what code writes
  const follows = isSeen && !isMoved && isTurning(up);
  const [turn] = useState(() => (follows ? makeMutable<readonly DeepStep[]>(own) : null));
  const now = { measure, seen, own, level };
  const latest = useRef(now);
  latest.current = now;
  useLayoutEffect(() => {
    const view = host.current;
    if (!view) return undefined;
    poses.set(view, (steps) => {
      const { level: mine, own: said, seen: shown } = latest.current;
      if (mine?.isDeep) {
        mine.written = steps;
        for (const tell of mine.told) tell(false);
        return { transform: [] };
      }
      written.current = steps && { steps, over: said };
      if (turn) turn.value = steps ?? said;
      return turn ? {} : shown(steps ?? said);
    });
    return () => void poses.delete(view);
  }, []);
  useLayoutEffect(() => {
    if (!isSeen) return undefined;
    const tell = (isSize: boolean): void => {
      const { measure: again, own: said, seen: shown } = latest.current;
      if (isSize) return again();
      if (turn) return setRing((n) => n + 1);
      host.current?.setNativeProps({ style: shown(written.current?.over === said ? written.current.steps : said) });
    };
    tell(true);
    const levels: Level[] = [];
    for (let at: Level | null = up; at; at = at.up) levels.push(at);
    for (const one of levels) one.told.add(tell);
    return () => {
      for (const one of levels) one.told.delete(tell);
    };
  }, [up, isSeen]);
  useLayoutEffect(() => {
    if (isMoved) return;
    if (turn) turn.value = written.current?.over === own ? written.current.steps : own;
    else if (written.current?.over === own) host.current?.setNativeProps({ style: seen(written.current.steps) });
    else written.current = null;
  }, [up, frames, own]);
  useEffect(() => {
    if (frames) setPlaced(true);
  }, [frames !== null]);

  let taken: Flat | undefined;
  for (let at = isSeen ? up : null; at && !taken; at = at.up) taken = at.moves;
  // an animated component reads no style that asks, so the question is answered here
  const asks = typeof style === 'function' && (follows || !!taken);
  const [isPressed, setPressed] = useState(false);
  const press = asks
    ? {
        onPressIn: (event: unknown) => {
          setPressed(true);
          (props as Flat)['onPressIn']?.(event);
        },
        onPressOut: (event: unknown) => {
          setPressed(false);
          (props as Flat)['onPressOut']?.(event);
        },
      }
    : null;
  const Host = follows ? Following : taken ? animated(is) : is;
  const chain = useMemo(() => (up && frames && (follows || isMoved) ? chainOf(up, frames) : null), [up, frames, follows, isMoved, ring]);
  const [tell] = useState(() => (next: Turning) => setTurning(next));
  const depth: Depth | null = isMoved ? { chain, turns, isSorted, tell } : null;
  const face = turns ? painted(box) : null;
  const look = (said: any): any => {
    if (isMoved) return face ? [said, face.without] : said;
    if (turns) return [said, UNTURNED, face?.without];
    if (!isSeen || follows) return said;
    const mine = flatOf(said) as Flat;
    const runs = frames && mine['animationName'] ? { animationName: played(mine['animationName'], seen, keyframes) } : null;
    return [said, seen(stepsIn(mine['transform'])), runs, taken && together(mine, taken), !isPlaced && (taken || movesOf(mine)) && AT_ONCE];
  };
  return (
    <Around value={level}>
      <Host
        {...props}
        {...press}
        {...(follows && { is, chain, turn, origin, isSorted })}
        {...(depth && { depth })}
        ref={take}
        onLayout={(event: LayoutChangeEvent) => {
          onLayout?.(event);
          measure();
          for (const tell of told) tell(true);
        }}
        style={asks ? look(style({ pressed: isPressed })) : typeof style === 'function' ? (state: unknown) => look((style as (state: unknown) => unknown)(state)) : look(style)}
      >
        {face ? <Deep pointerEvents="none" style={face.style} /> : null}
        {children}
      </Host>
    </Around>
  );
}

/** What is around it (element-play.tsx) plays the view it draws, and not all of it. */
Deep.isScene = true;

interface Followed {
  is: ComponentType<any>;
  chain: Chain | null;
  turn: SharedValue<readonly DeepStep[]>;
  origin: Place;
  isSorted: boolean;
  style: any;
}

/** An element in a box that Motion turns: what it is seen as is worked out again whenever the box moves, on the UI thread. */
function Following({ is, chain, turn, origin, isSorted, style, ...props }: Followed): ReactNode {
  const Host = animated(is);
  const moving = useAnimatedStyle((): Flat => {
    if (!chain) return { transform: turn.value };
    const transform = seenIn(chain, turn.value, origin);
    return isSorted ? { transform, transformOrigin: 'center', zIndex: nearness(transform) } : { transform, transformOrigin: 'center' };
  });
  return <Host {...props} style={[style, moving]} />;
}

function isTurning(level: Level | null): boolean {
  for (let at = level; at; at = at.up) if (at.turning !== undefined) return true;
  return false;
}

const UNTURNED = { transform: [] };
const AT_ONCE = { transitionDuration: 0, transitionDelay: 0 };

const NONE: readonly DeepStep[] = [];
const stepsIn = (transform: unknown): readonly DeepStep[] => (Array.isArray(transform) ? (transform as DeepStep[]) : NONE);

const PAINT = /^(?:background|border(?!.*(?:Width|Radius)$)|boxShadow$|outline|experimental_)/;
const EDGES = ['Left', 'Top', 'Right', 'Bottom'] as const;

/** What a box that is turned with others draws itself, as a face that is turned like them; null when it draws nothing. */
function painted(box: Flat): { style: Flat; without: Flat } | null {
  const mine = Object.entries(box).filter(([name, value]) => PAINT.test(name) && value != null && value !== 'transparent' && value !== 'none');
  const widths = Object.entries(box).filter(([name]) => /^border.*Width$/.test(name));
  if (!mine.some(([name]) => !/^border|Style$/.test(name)) && !widths.some(([, width]) => Number(width) > 0)) return null;
  const shape = Object.entries(box).filter(([name]) => /^border.*Radius$|^borderCurve$|^backfaceVisibility$/.test(name));
  // it lies over the border too, which stays there without a colour, as room
  const out = Object.fromEntries(EDGES.map((edge) => [edge.toLowerCase(), -(Number(box[`border${edge}Width`] ?? box['borderWidth']) || 0)]));
  const without = Object.fromEntries([...mine.map(([name]) => [name, /Color$/.test(name) ? 'transparent' : undefined]), ...(widths.length ? [['borderColor', 'transparent']] : [])]);
  return { style: { position: 'absolute', ...out, ...Object.fromEntries([...mine, ...widths, ...shape]) }, without };
}

/** What a style says of how its transform changes, as Reanimated takes it. */
function movesOf(style: Flat): Flat | undefined {
  if (!lists(style['transitionProperty']).some((name) => name === 'transform' || name === 'all')) return undefined;
  return Object.fromEntries(Object.entries(style).filter(([name]) => name.startsWith('transition')));
}

const lists = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : value === undefined ? [] : [value]);
const HOW = { transitionDuration: 0, transitionDelay: 0, transitionTimingFunction: 'ease' } as const;

/** What an element changes by itself, and its transform with the box it stands in unless it has a way of its own for that. */
function together(own: Flat, around: Flat): Flat | undefined {
  if (movesOf(own)) return undefined;
  const pick = (from: Flat, names: readonly unknown[], name: string): Flat => Object.fromEntries(Object.entries(HOW).map(([how, none]) => [how, lists(from[how])[names.indexOf(name) % (lists(from[how]).length || 1)] ?? none]));
  const [mine, theirs] = [lists(own['transitionProperty']), lists(around['transitionProperty'])];
  const all = [...mine.map((name) => pick(own, mine, String(name))), pick(around, theirs, theirs.includes('transform') ? 'transform' : 'all')];
  return { transitionProperty: [...mine, 'transform'], ...Object.fromEntries(Object.keys(HOW).map((how) => [how, all.map((one) => one[how])])) };
}

type Known = Map<unknown, { key: string; made: Flat }>;

/** The keyframes of an animation with each transform as it is seen from where the element stands. */
function played(names: unknown, seen: (steps: readonly DeepStep[]) => Flat, known: Known): unknown {
  if (Array.isArray(names)) return names.map((one) => played(one, seen, known));
  if (!names || typeof names !== 'object') return names;
  const frames = Object.entries((names as { cssRules?: Flat }).cssRules ?? (names as Flat)).filter(([, frame]) => frame);
  // one that has no steps gets those of the others as they do nothing: a list turns into another step by step only when both have the same
  const still = (frames.map(([, frame]) => stepsIn(frame.transform)).find((steps) => steps.length) ?? []).filter((step) => !('perspective' in step || 'matrix' in step)).flatMap((step) => Object.keys(step).map((name): DeepStep => ({ [name]: /^(?:rotate|skew)/.test(name) ? '0deg' : name.startsWith('scale') ? 1 : 0 })));
  const made = Object.fromEntries(frames.map(([at, frame]) => [at, Array.isArray(frame.transform) ? { ...frame, transform: seen(frame.transform.length ? frame.transform : still)['transform'] } : frame]));
  // the same object as long as it says the same, or the animation would start anew
  const key = JSON.stringify(made);
  const before = known.get(names);
  if (before?.key === key) return before.made;
  known.set(names, { key, made });
  // who plays them may ask where they came from
  Object.defineProperty(made, 'of', { value: names });
  return made;
}

/** All that is between the eye and an element, worked out as far as it stands still. */
function chainOf(level: Level, frames: readonly Frame[]): Chain {
  const levels: Level[] = [];
  for (let at: Level | null = level; at; at = at.up) levels.unshift(at);
  const pieces: Chain['pieces'][number][] = [];
  let self: Frame = { left: 0, top: 0, width: 0, height: 0 };
  for (const [index, one] of levels.entries()) {
    const [frame, box] = [frames[index * 2], frames[index * 2 + 1]];
    if (!frame || !box) continue;
    self = frame;
    // from the middle of the element to the middle of the box
    const [x, y] = [box.width / 2 - frame.left - frame.width / 2, box.height / 2 - frame.top - frame.height / 2];
    const from = ([dx, dy, dz]: Way): Way => [dx + x, dy + y, dz];
    if (one.turning) pieces.push({ turning: one.turning, box, from: [x, y, 0] });
    else pieces.push(around(from(fromMiddle(one.origin, box)), inPoints(one.written ?? one.steps, box)));
    if (one.perspective) pieces.push(around(from(fromMiddle(one.eye, box)), [{ perspective: one.perspective }]));
  }
  return { pieces, self };
}

/** Where a view stands in a box, without what turns either of them. */
function frameIn(view: HostInstance, box: HostInstance): Frame {
  let found: Frame = { left: 0, top: 0, width: 0, height: 0 };
  view.measureLayout(box, (left, top, width, height) => (found = { left, top, width, height }));
  return found;
}

const sizeOf = (box: HostInstance): Frame => ({ left: 0, top: 0, width: box.offsetWidth, height: box.offsetHeight });

const made = new Map<ComponentType<any>, ComponentType<any>>();

function animated(of: ComponentType<any>): ComponentType<any> {
  // one of Reanimated's own is that already
  if (/^AnimatedComponent/.test(of.displayName ?? '')) return of;
  let host = made.get(of);
  if (!host) made.set(of, (host = createAnimatedComponent(of) as ComponentType<any>));
  return host;
}
