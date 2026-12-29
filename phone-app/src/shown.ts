import type { ComponentType } from 'react';

/** The component this app shows, and what opening a state in it has to know. Morph writes this file. */
export interface Shown {
  name: string;
  Component: ComponentType<Record<string, unknown>>;
  props: Record<string, unknown>;
  /** state that an effect sets as the component starts, and values kept in refs, as `Component/name` */
  resets: readonly string[];
  boxes: readonly string[];
}

export const shown: Shown = { name: 'Nothing', Component: () => null, props: {}, resets: [], boxes: [] };
