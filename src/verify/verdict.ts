import type { VerifyResult } from '../types.js';

/** Why no target can be scored when React itself renders nothing: one sentence, the same for every target. */
export const REACT_BLANK_REASON = 'React renders nothing with these props, so there is nothing to compare';

/**
 * Whether the React reference rendered nothing: its resting shot is one flat colour or its component box is empty.
 * It is read from React's own shots, never from a target's diagnostics, so every target gets the same answer (a target
 * that failed to render, or has no comparison, cannot turn it into a verdict of its own).
 */
export function reactRendersNothing(result: Pick<VerifyResult, 'shots'>): boolean {
  const idle = result.shots.find((s) => s.framework === 'react' && s.state === 'idle');
  return !!idle && (idle.variance === 0 || idle.box.width === 0 || idle.box.height === 0);
}

/**
 * The reason a verify result cannot score its targets at all, or null when it can. With no React reference nothing is
 * compared: a target is `unmeasured`, never `same`. (A blank target against a React render that has content is a
 * different case and still scores 0 in verify: it is a failure, not an absence of a reference.)
 */
export function unmeasuredReason(result: Pick<VerifyResult, 'shots'>): string | null {
  return reactRendersNothing(result) ? REACT_BLANK_REASON : null;
}
