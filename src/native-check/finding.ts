import type { Severity } from '../types.js';

/** Which of the four static checks found it. */
export type NativeCheckName = 'scope' | 'names' | 'text' | 'types';

/**
 * One thing wrong with emitted React Native code: the emitted file, its 1-based line when it has one, and a plain
 * sentence that says what is lost on a phone and what to do.
 *
 * `error`: the code crashes, or silently works out a wrong value. `warning`: it runs, but something the React
 * component did is lost. `info`: nothing a user would notice.
 */
export interface NativeFinding {
  check: NativeCheckName;
  code: string;
  severity: Severity;
  path: string;
  line: number | null;
  message: string;
}
