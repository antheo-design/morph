import type { FormComponent, FormUnit } from '../../src/form/types.js';
import { readReactFile } from '../../src/readers/react/index.js';

/** Reads one React file on its own, or with the other files of its project. */
export function readUnit(code: string, options: { file?: string; files?: Record<string, string> } = {}): FormUnit {
  const file = options.file ?? 'card.tsx';
  return readReactFile({ file, code, files: new Map(Object.entries({ ...options.files, [file]: code })) }).unit;
}

/** The first component of a file that must be read whole. */
export function readOne(code: string, options: Parameters<typeof readUnit>[1] = {}): FormComponent {
  const unit = readUnit(code, options);
  if (unit.unread.length) throw new Error(`not read: ${unit.unread.map((u) => `${u.code} at ${u.at.line}:${u.at.column + 1}`).join(', ')}`);
  const [first] = unit.components;
  if (!first) throw new Error('no component was found');
  return first;
}
