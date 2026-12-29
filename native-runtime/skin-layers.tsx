import { Canvas, createPicture, Picture } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { drawingAt, type Drawing } from './picture-data';
import { Measured } from './skin-box';
import { addressesIn, drawBackdrop, type Backdrop, type Room, type Sides } from './skin-gradients';
import { imageOf, isOver, type PaintRun } from './skin-run';

type Flat = Record<string, any>;

const SIDES = [['Top', 'Vertical'], ['Right', 'Horizontal'], ['Bottom', 'Vertical'], ['Left', 'Horizontal']] as const;
const LOGICAL: { readonly [side: string]: string } = { Left: 'Start', Right: 'End' };

/** The widths of the border or the padding of a style, a share of the width for a padding in shares. */
function sidesOf(box: Flat, name: 'border' | 'padding', width: number): Sides {
  const end = name === 'border' ? 'Width' : '';
  const read = (value: unknown): number => (typeof value === 'string' && value.endsWith('%') ? (Number.parseFloat(value) / 100) * width : Number(value) || 0);
  return SIDES.map(([side, axis]) => read(box[`${name}${side}${end}`] ?? box[`${name}${LOGICAL[side] ?? side}${end}`] ?? box[`${name}${axis}`] ?? box[`${name}${end}`])) as unknown as Sides;
}

/** Its corners, made smaller together where they do not fit, as CSS does. */
function cornersOf(box: Flat, width: number, height: number): [number, number][] {
  const made = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((corner): [number, number] => {
    const value = box[`border${corner}Radius`] ?? box.borderRadius ?? 0;
    const share = typeof value === 'string' && value.endsWith('%') ? Number.parseFloat(value) / 100 : null;
    return share === null ? [Number(value) || 0, Number(value) || 0] : [share * width, share * height];
  });
  const along = (a: number, b: number, axis: 0 | 1): number => (made[a]?.[axis] ?? 0) + (made[b]?.[axis] ?? 0) || 1;
  const fits = Math.min(1, width / along(0, 1, 0), width / along(3, 2, 0), height / along(0, 3, 1), height / along(1, 2, 1));
  return made.map(([x, y]) => [x * fits, y * fits]);
}

/** A border one sees through shows what is behind it; any other lies on top of the background. */
const isClear = (box: Flat): boolean => ['borderColor', ...SIDES.map(([side]) => `border${side}Color`)].every((name) => box[name] === undefined || /^(?:transparent|#0{4}|#[\da-f]{6}00|rgba\(.*, ?0\))$/i.test(String(box[name]))) && Object.keys(box).some((name) => /^border.*Color$/.test(name));

/** The pictures that are on the screen or on their way there, one for all who show it. */
const shown = new Map<string, { users: number; drawing: Promise<Drawing | null> }>();

/** Loads the pictures of a background; those that are there already. */
function usePictures(image: string): ReadonlyMap<string, Drawing> {
  const [pictures, setPictures] = useState<ReadonlyMap<string, Drawing>>(() => new Map());
  useEffect(() => {
    const addresses = addressesIn(image);
    if (!addresses.length) return;
    let isGone = false;
    for (const address of addresses) {
      const one = shown.get(address) ?? { users: 0, drawing: drawingAt(address) };
      one.users++;
      shown.set(address, one);
      void one.drawing.then((drawing) => {
        if (isGone) return;
        // one that did not load is asked for again by whoever shows it next
        if (drawing) setPictures((was) => new Map([...was].filter(([name]) => addresses.includes(name))).set(address, drawing));
        else if (shown.get(address) === one) shown.delete(address);
      });
    }
    return () => {
      isGone = true;
      for (const address of addresses) {
        const one = shown.get(address);
        if (one && --one.users <= 0) shown.delete(address);
      }
    };
  }, [image]);
  return pictures;
}

function Drawn({ room, ...backdrop }: Backdrop & { room: Room }) {
  const pictures = usePictures(backdrop.image);
  const key = JSON.stringify([backdrop, room]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says all there is to draw
  const picture = useMemo(() => createPicture((canvas) => drawBackdrop(canvas, backdrop, room, pictures), { width: room.width, height: room.height }), [key, pictures]);
  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Picture picture={picture} />
    </Canvas>
  );
}

/** The same while `@keyframes` change it. A picture is made for each frame and handed to the canvas, so nothing renders again. */
function Running({ room, run, ...backdrop }: Backdrop & { room: Room; run: PaintRun }) {
  const pictures = usePictures(backdrop.image);
  const key = JSON.stringify([backdrop, room, { ...run, paused: false }]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says all there is to draw
  const at = useMemo(() => {
    const image = imageOf(run, backdrop.image);
    return (clock: number) => createPicture((canvas) => drawBackdrop(canvas, { ...backdrop, image: image(clock) }, room, pictures), { width: room.width, height: room.height });
  }, [key, pictures]);
  const [first] = useState(() => at(0));
  const picture = useSharedValue(first);
  // a new time counts from the time that is past, and another animation from its beginning, as in a browser
  const clock = useRef({ name: run.name, past: 0 });
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  const isPaused = !!run.paused;
  useEffect(() => {
    if (clock.current.name !== latest.current.name) clock.current = { name: latest.current.name, past: 0 };
    picture.value = at(clock.current.past);
    if (isPaused) return;
    let before: number | null = null;
    let frame = requestAnimationFrame(function next(now) {
      const wasOver = isOver(latest.current, clock.current.past);
      clock.current.past += before === null ? 0 : now - before;
      before = now;
      picture.value = at(clock.current.past);
      if (!wasOver) frame = requestAnimationFrame(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [at, isPaused, picture]);
  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Picture picture={picture} />
    </Canvas>
  );
}

/** What no style of a phone draws of a `background`: pictures, and gradients round a point, again and again, or in boxes of their own. */
export function Layers({ box = {}, run, ...backdrop }: Backdrop & { box?: Flat; /** `@keyframes` that change its gradients */ run?: PaintRun }) {
  const [top, right, bottom, left] = sidesOf(box, 'border', 0);
  const isUnder = isClear(box);
  return (
    // it lies under the border as well, where a background shows through
    <Measured style={{ top: -top, right: -right, bottom: -bottom, left: -left }}>
      {({ width, height }) => {
        const room: Room = { width, height, border: [top, right, bottom, left], padding: sidesOf(box, 'padding', width), corners: cornersOf(box, width, height), isUnder };
        return run ? <Running {...backdrop} run={run} room={room} /> : <Drawn {...backdrop} room={room} />;
      }}
    </Measured>
  );
}
