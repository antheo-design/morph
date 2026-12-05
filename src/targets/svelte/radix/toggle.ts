import { bitsPart, state, type BitsPartMap } from './part.js';

const pressed = state('pressed');

/**
 * Radix Toggle → bits-ui Toggle. Both render a button with aria-pressed, data-state (on / off) and data-disabled.
 * `defaultPressed` is bits-ui's `pressed` given once (see part: state).
 */
export const toggle: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Toggle.Root', { props: { ...pressed.props, disabled: 'disabled' }, events: pressed.events }),
};
