import { defineAnimation, type AnimationObject, type SharedValue } from 'react-native-reanimated';
import { runAt, type Run, type RunOptions } from './motion-run';
import type { MotionScalar } from './motion-mix';

/** What Reanimated drives frame by frame, with the run it plays. */
interface Playing extends AnimationObject<MotionScalar> {
  run: Run | null;
  startedAt: number;
}

/** Worklets stand before those that call them: on the way to the UI thread a function takes along what it uses. */
function speedOf(before: Playing): number {
  'worklet';
  return before.run && !before.finished ? before.run.speedAt(Math.max(0, (before.timestamp ?? before.startedAt) - before.startedAt)) : 0;
}

/**
 * Plays one of Motion's animations on a shared value: `x.value = play([null, 100], { type: 'spring' })`. A null in the
 * keyframes is the value it has when it starts, and it goes on with the speed it had, so one animation can take over from
 * another at any moment.
 */
export function play(keyframes: readonly (MotionScalar | null)[], options: RunOptions, done?: (finished: boolean) => void): MotionScalar {
  'worklet';
  return defineAnimation<Playing>(keyframes[keyframes.length - 1] as unknown as Playing, () => {
    'worklet';
    const onStart = (animation: Playing, value: MotionScalar, now: number, before: Playing | null): void => {
      animation.run = runAt(value, before && before !== animation ? speedOf(before) : 0, keyframes, options);
      animation.startedAt = now;
      animation.current = animation.run.valueAt(0);
    };
    const onFrame = (animation: Playing, now: number): boolean => {
      const { run } = animation;
      if (!run) return true;
      // an animation begun by a touch can be younger than the frame it is first drawn in
      const t = Math.max(0, now - animation.startedAt);
      animation.current = run.valueAt(t);
      return run.isDoneAt(t);
    };
    // Reanimated takes colours and units apart itself unless an animation says it is made of others
    return { isHigherOrder: true, onStart, onFrame, current: keyframes[0] ?? undefined, callback: done, run: null, startedAt: 0 } as unknown as Playing;
  }) as unknown as MotionScalar;
}

/** The speed a shared value has from the animation that plays on it, in units per second. */
export function speedOn(value: SharedValue<MotionScalar>): number {
  'worklet';
  const { _animation: playing } = value as unknown as { _animation?: Playing | null };
  return playing?.run ? speedOf(playing) : 0;
}
