import { digest } from '../../form/live/digest.js';

/**
 * Files Morph itself writes beside the Angular components it converts. They are known by their exact content, never by
 * name alone: a project's own `motion.directive.ts` is read like any other code. A use of one is read as what it stands for,
 * and is listed among what the reader took on trust.
 */
export type OwnFile = 'motion' | 'motion-layout' | 'motion-drag' | 'spread' | 'bind-ref' | 'controlled' | 'default-value';

const OWN_FILES: Readonly<Record<string, OwnFile>> = {
  '2c0dd7746746c035dfa3b52c': 'motion',
  'b5c56987fc9a12333b4219fd': 'motion-layout',
  '0544dadb95ec4f086f5dcbe3': 'motion-drag',
  '83f4908765decfbfc55bb23d': 'spread',
  // the same, as the printer writes it
  d233d36f0dbf5534fbbdb1d8: 'spread',
  // (the two before it wrote aria-* and data-* that are true or false in words)
  '2e1b43ab5917c0d2977940ee': 'spread',
  b63d1002df06b67c3ebd7898: 'spread',
  // (as 0.3 wrote them, and with the parts other directives use since)
  ef51086fac3392c28ab80ad4: 'spread',
  a8f32baae652d4f6d9c02411: 'spread',
  dd659fb2c8a2052b7a807509: 'spread',
  '1d9500aab8f4cd4dd9a9d115': 'spread',
  '76586a684c11f7bffd4a41e3': 'bind-ref',
  af88b4e6f93655e7cfc644fa: 'bind-ref',
  // (before it knew boxes and radios, and before a component could be the field)
  '948ad572d7ec7d15f99ab5c4': 'controlled',
  '9cc7e4bec41e6fefe4745add': 'controlled',
  '8f414e1e96068c1a22fd54c9': 'controlled',
  'bb9563dc232f1032b9131add': 'default-value',
};
export const STANDS_FOR: Readonly<Record<OwnFile, string>> = {
  motion: 'its directives play the props of a Framer Motion element and keep what leaves until its exit is over, so they are read as those props and as AnimatePresence',
  'motion-layout': 'its directive runs the layout animations of Framer Motion, so it is read as those props',
  'motion-drag': 'its directive runs the drag of Framer Motion, so it is read as those props',
  spread: 'its directive sets each member of an object as React sets a prop, so it is read as a spread',
  'bind-ref': 'its directive hands the element to a function or a box as a ref of React does, so it is read as a ref',
  'default-value': 'its directive sets what a field starts on and leaves it alone after, as defaultValue and defaultChecked do in React',
  controlled: 'its directive puts the value back into the field after each event, as React does for a value it controls',
};
/** Which of Morph's own files this is, whatever it is called. */
export function ownFile(code: string): OwnFile | null {
  return code.includes('@Directive') ? (OWN_FILES[digest(code)] ?? null) : null;
}

/** A function Morph writes into the file of a component that needs it. */
export type OwnFunction = 'given' | 'live' | 'elementBox' | 'lazyBox' | 'hasProvider' | 'toPx' | 'toStyle';

const OWN_FUNCTIONS: Readonly<Record<string, OwnFunction>> = {
  '9bf165356d00a7962371bf0b': 'toPx',
  // the same, as the printer writes it
  d66cdec0b27094ae65d4cf17: 'toPx',
  '47b8c7c498efe130a7b03897': 'toStyle',
  '6618fd0bb8cb4eef7398afef': 'lazyBox',
  '2e83397db06b0cb3c4499eeb': 'hasProvider',
  '698fe87406be40c423fcf5de': 'live',
  // the same, as the printer writes it
  '67e6d1947274ef2bc0fb7df8': 'live',
  'd3f0891fa6f115f96d20969b': 'given',
  '0d7a5ee1e0f5f5395720dbe2': 'elementBox',
};
export const FUNCTION_STANDS_FOR: Readonly<Record<OwnFunction, string>> = {
  given: 'it leaves out what a parent did not give, which in the form is what the gathered props do by themselves',
  live: 'it makes an object whose members are read anew each time, which in the form is what an object given to a hook is',
  elementBox: 'it gives an element as an object with `current`, which in the form is the element ref itself',
  lazyBox: 'it makes the first value of a box when it is first asked for, which in the form is the box with that first value',
  hasProvider: 'it asks whether a context is provided before the value of the provider is there, which the form needs no question for',
  toPx: 'it adds px where React would, so the number is read instead',
  toStyle: 'it writes a style object of React for Angular, so the object is read instead',
};
export function ownFunction(code: string): OwnFunction | null {
  return OWN_FUNCTIONS[digest(code)] ?? null;
}
