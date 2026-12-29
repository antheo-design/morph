import type { At, FormSource } from './types.js';

/**
 * One thing that must hold for a converted component to be the React one. `proved`: the two sides are the same by the
 * rules named in `by`. `differs`: they are not, and both places are given. `open`: the checker could not decide (a reader
 * left something unread, a rule is missing); an open part is never counted as proved.
 */
export interface Obligation {
  /** stable within a report: `Switch/state/on`, `Switch/view/0.1/click` */
  id: string;
  about: 'props' | 'state' | 'derived' | 'refs' | 'effects' | 'functions' | 'hooks' | 'context' | 'expose' | 'view' | 'events' | 'text' | 'style' | 'motion' | 'module' | 'imports';
  /** what must hold, in one plain sentence */
  what: string;
  verdict: 'proved' | 'differs' | 'open';
  /** the rules that made the two sides equal, in order (none when they were equal as written) */
  by: string[];
  /** why it differs or stays open, in one plain sentence */
  reason: string | null;
  react: At | null;
  output: At | null;
}

export interface ProofReport {
  component: string;
  target: Exclude<FormSource, 'react'>;
  /** proved only when every obligation is; differs when any does; open otherwise */
  verdict: 'proved' | 'differs' | 'open';
  obligations: Obligation[];
  /** what the proof says nothing about here (pixels, the inside of a library both sides import), one sentence each */
  outside: string[];
}
