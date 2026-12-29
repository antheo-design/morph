import { digest } from '../../form/live/digest.js';

/**
 * Functions and files Morph itself writes beside the code it converts. They are known by their exact content, never by
 * name alone: a project's own `toPx` or `motion-layout.ts` is read like any other code. Their use is read as what it
 * stands for, which each entry says, and every use of one is listed among what the reader took on trust.
 */
export type OwnFunction = 'toPx' | 'toStyle' | 'UNITLESS' | 'selectDefault' | 'domProps' | 'slotText' | 'markupNodes' | 'markupChild' | 'focusOnPress' | 'keepFocus' | 'radixProps';
export type OwnFile = 'motion-layout' | 'slot' | 'markup-args' | 'controlled' | 'default-value';

const FUNCTIONS: Readonly<Record<string, OwnFunction>> = {
  a5f65e8eeae9f76da1a17e4d: 'toPx',
  '8584abd771bd8cb262e8b088': 'toStyle',
  '88e8b97e40813c5800cfea19': 'UNITLESS',
  '43fbd7b769eaac1b31ec4139': 'selectDefault',
  '0a13006b97d15b69e48cd036': 'domProps',
  // where the file has a Slot of its own, Vue's type goes by the name VueSlot
  bd5b4ced84e787b4992f96d5: 'slotText',
  '6e0124aa4b12103b0cb56474': 'slotText',
  '6caccf0e17e28a6602e597f4': 'markupNodes',
  '6c9716443e1a1a5696efaae9': 'markupChild',
  '25bbd58ec7ae6c775cdec861': 'focusOnPress',
  '2511f0d12e0f64b1015c9cbb': 'keepFocus',
  '869acd78ffc968b94bd2397e': 'radixProps',
};

const FILES: Readonly<Record<string, OwnFile>> = {
  // one text for each choice of what the conversion uses: layout, drag, whileDrag
  '07e3a0a35361d11926ed97c9': 'motion-layout',
  d30d647685aceea38a1b635b: 'motion-layout',
  '4652729e5f4c2af797f5bb58': 'motion-layout',
  '4530ea94359d7388c4ed67ad': 'motion-layout',
  '62c464640efd9c7ddc04cffb': 'motion-layout',
  '116db09de37d872b235e3c9c': 'slot',
  b1aa1f1e9ce9bc88990e644f: 'markup-args',
  '1ef379f71442a2a2d0439712': 'controlled',
  '1da5bf221180f978638a0ae9': 'default-value',
};

/** What each one stands for, for the list of what was taken on trust. */
export const STANDS_FOR: Readonly<Record<OwnFunction | OwnFile, string>> = {
  toPx: 'it gives a number in a style its px, which React does by itself, so the style is read with the number',
  toStyle: 'it gives the numbers of a style object their px, which React does by itself, so the object is read as the style',
  UNITLESS: 'it is the list of properties that take a bare number, as React has it',
  selectDefault: 'it sets the option a <select> starts on, which is what defaultValue says in React',
  domProps: 'it hands on props in React\'s names under Vue\'s, so what is spread is read as the props themselves',
  slotText: 'it gives what the parent wrote between the tags as text, which in React is children where they are text',
  markupNodes: 'it draws a value as React draws a child, so the value is read as standing there',
  markupChild: 'it draws a value as React draws a child, so the value is read as standing there',
  focusOnPress: 'it focuses a pressed part as Radix does by itself, which reka-ui leaves out',
  keepFocus: 'it gives the focus back to an element that Vue moved while drawing again, which React does by itself',
  radixProps: 'it gives the props of a parent the names reka-ui has for them, by the list beside it, so what is spread is read as those props with that list',
  'motion-layout': 'its directives run the layout and drag of Framer Motion, so they are read as those props',
  slot: 'it is the Slot of Radix, written for Vue',
  'markup-args': 'it calls a render prop with the markup in its slots as values',
  controlled: 'its directive puts the value back into the field after each event, as React does for a value it controls',
  'default-value': 'its directives set what a field starts on and leave it alone after, as defaultValue and defaultChecked do in React',
};

/** Functions that work on the nodes Vue makes, so that they mean something only where their use was read. */
export const NEEDS_VUE: ReadonlySet<OwnFunction> = new Set(['slotText', 'markupNodes', 'markupChild', 'keepFocus']);

/** Which of Morph's own functions a piece of a script is, or null for everything else. */
export function ownFunction(code: string): OwnFunction | null {
  return FUNCTIONS[digest(code)] ?? null;
}

/** Which of Morph's own files this is, whatever it is called. */
export function ownFile(code: string): OwnFile | null {
  return FILES[digest(code)] ?? null;
}
