import { KIND } from './kinds.js';

/**
 * What React's types say of the attributes a component takes over from its element (`extends InputHTMLAttributes`). Only
 * names that have one type on every element that knows them; a component that gives one a type of its own has it in its
 * props. Every one of them is optional.
 */
const TYPES: readonly [number, string][] = [
  [
    KIND.string,
    'id className title lang dir role name placeholder href target rel src alt pattern type accept autoComplete form accessKey slot inputMode enterKeyHint htmlFor action method wrap srcSet sizes aria-label aria-labelledby aria-describedby aria-controls aria-details aria-roledescription',
  ],
  [KIND.boolean, 'disabled checked defaultChecked required readOnly autoFocus multiple hidden noValidate open'],
  [KIND.number, 'tabIndex maxLength minLength rows cols colSpan rowSpan'],
  [KIND.object, 'style'],
];
const KINDS = new Map(TYPES.flatMap(([kinds, names]) => names.split(' ').map((n) => [n, kinds] as const)));

/** The kinds an attribute of React's can have when it is given, or null. */
export const htmlKinds = (name: string): number | null => KINDS.get(name) ?? (/^on[A-Z]/.test(name) ? KIND.function : null);
