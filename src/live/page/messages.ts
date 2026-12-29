import type { Capsule } from '../../capsule/types.js';

/** What the server and the windows of one Live run tell each other, as JSON over a WebSocket. */

export interface VersionNews {
  kind: 'version';
  framework: string;
  /** 0: there is nothing to show */
  version: number;
  /** the id of its packages' script */
  vendor: string;
  /** what the converter says of it */
  status: string;
  /** one sentence each: what is not the same, what needs a look */
  notes: string[];
  /** why the last edit is not in it; null when it is */
  problem: string | null;
  /** the code of each state's first value, by `Component/state` */
  firsts: Record<string, string>;
  /** state that does not travel, and why */
  staying: string[];
}

export type FromServer =
  | { kind: 'hello'; component: string; file: string; frameworks: string[] }
  | VersionNews
  | { kind: 'edit'; number: number; ms: number; anew: string[]; problem: string | null }
  /** how the component stands in the window that is used; `sent`: it was sent here from a phone, to be used here now */
  | { kind: 'state'; capsule: Capsule; sent?: true }
  | PhoneNews;

export interface PhoneNews {
  kind: 'phone';
  /** how many are paired */
  phones: number;
  /** the code to type on a phone; null when there is none that works */
  code: string | null;
  /** where a phone finds this machine, when it has to be told */
  address: string;
}

export type FromPage =
  | { kind: 'state'; capsule: Capsule }
  /** sends the component to the phone, to be used there now */
  | { kind: 'to-phone'; capsule: Capsule }
  /** asks for a code to pair a phone with */
  | { kind: 'code' };
