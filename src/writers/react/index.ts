import type { FormUnit, Unread } from '../../form/types.js';
import { fileText } from './file.js';
import type { Imported } from './live/hooks.js';
import { snapshotOf } from './live/index.js';
import { formatted } from './print.js';
import { FileWriting } from './writing.js';

export { amongFiles } from './live/paths.js';
export type { Imported } from './live/hooks.js';
export { withScope } from './live/index.js';

export interface WriteOptions {
  /** the package `motion` comes from, where the file does not say: `framer-motion` (default) or `motion/react` */
  motionFrom?: string;
  /**
   * The form of a file that `file` imports, by the path it writes; null for a package or a file nobody read. A hook of
   * another file can provide a context, or have a name React would not take, and only its form tells. `amongFiles(units)`
   * makes this of the forms of a project.
   */
  imported?: Imported;
}

export interface WrittenReact {
  /** the file as TypeScript with JSX; null when something in it could not be written exactly */
  code: string | null;
  /** what could not be written, each with its place in the source */
  refused: Unread[];
  /** what the written file does otherwise than its source, each with its place there */
  notes: Unread[];
  /** style sheets the source had in it: each a file beside the written one, which imports it */
  beside: { file: string; text: string }[];
}

/** Prints a form as ordinary React. What the reader could not read, or React has no exact word for, is refused with its place. */
export async function writeReact(unit: FormUnit, options: WriteOptions = {}): Promise<WrittenReact> {
  const nothing = { notes: [], beside: [], helpers: [] };
  if (unit.unread.length) return { code: null, refused: unit.unread, notes: [], beside: [] };
  const { unit: form, refused, notes, beside, helpers } = unit.reads === 'live' ? await snapshotOf(unit, options.imported) : { unit, refused: [], ...nothing };
  if (refused.length) return { code: null, refused, notes, beside };
  const file = new FileWriting(form, helpers, options.motionFrom);
  const text = fileText(file);
  if (file.refused.length) return { code: null, refused: file.refused, notes, beside };
  return { code: await formatted(text), refused: [], notes, beside };
}
