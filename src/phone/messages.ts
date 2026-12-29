import type { Capsule } from '../capsule/types.js';

/** What the laptop and the phone tell each other, as JSON over a WebSocket. Only state passes, never code to run. */

export type FromPhone =
  | { kind: 'pair'; code: string }
  /** a phone that was paired before in this run */
  | { kind: 'again'; token: string }
  /** the component goes back to the laptop, or changed while both show it */
  | { kind: 'state'; capsule: Capsule; sent: boolean };

export type ToPhone =
  | { kind: 'paired'; token: string }
  | { kind: 'refused'; why: string }
  /** `sent`: it was sent here to be used here; else the laptop's component changed and the phone keeps up */
  | { kind: 'state'; capsule: Capsule; sent: boolean };
