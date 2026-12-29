import { digest } from '../../form/live/digest.js';
import { MOTION_ACTION } from './motion-digests.js';

/**
 * Files Morph itself writes beside the Svelte components it converts. They are known by their exact content, never by
 * name alone: a project's own `motion-action.ts` is read like any other code. A use of one is read as what it stands for,
 * and is listed among what the reader took on trust.
 */
export type OwnFile = 'motion-action' | 'motion-layout' | 'controlled' | 'default-value';

const FIELDS: Readonly<Record<string, OwnFile>> = { 'e5ccd581400638a730107822': 'controlled', 'e7c922e4c93e0d77b90ca1e8': 'default-value' };

/** One text for each choice of what the conversion uses: layout, drag, whileDrag. */
const MOTION_LAYOUT = new Set(['a54f4fda47b9f6559c2de397', 'c15348d4513ee6caf85825ff', '6646a0431028b49cec4da33f', 'b907bbce4cb0f3b085ff7ddd', '1215e9a410e264a433affbee', 'ccc1dd6fa80b7ee5d3a76e55', 'f73ad019d4e180c24942c940']);

export const STANDS_FOR: Readonly<Record<OwnFile, string>> = {
  'motion-action': 'its action and transitions play the props of a Framer Motion element, so they are read as those props',
  'motion-layout': 'its actions run the layout and drag of Framer Motion, so they are read as those props',
  controlled: 'its attachment puts the value back into the field after each event, as React does for a value it controls',
  'default-value': 'its attachment makes a field keep what it started on when its default changes, as React does',
};

/** Which of Morph's own files this is, whatever it is called. */
export function ownFile(code: string): OwnFile | null {
  if (!/motion|\bfield\b/.test(code)) return null;
  const made = digest(code);
  if (Object.hasOwn(FIELDS, made)) return FIELDS[made]!;
  if (MOTION_LAYOUT.has(made)) return 'motion-layout';
  return made && MOTION_ACTION.has(made.slice(0, 12)) ? 'motion-action' : null;
}
