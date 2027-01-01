import { posix } from 'node:path';
import type { FormUnit, Unread } from '../form/types.js';
import { walkUnit } from '../form/walk.js';
import { readerOf } from '../readers/index.js';
import type { Diagnostic, EmittedFile, Severity } from '../types.js';
import { amongFiles, withScope, writeReact } from '../writers/react/index.js';
import { formsOf, type Source } from './source.js';

/** A component of another framework, read, and written as React. */
export interface AsReact {
  /** the forms of the files as they were written: what every result is proved against */
  units: FormUnit[];
  /** the React files; empty when a part of the component could not be read or written exactly */
  files: EmittedFile[];
  /** the file the component itself is in now */
  entry: string;
  /** the original file each React file was written from, by the path of the React file */
  from: ReadonlyMap<string, string>;
  diagnostics: Diagnostic[];
}

const CODE = /(?:\.svelte)?\.(?:vue|svelte|[cm]?[jt]sx?)$/;

const said = (severity: Severity, { code, message, at }: Unread): Diagnostic => ({ code, severity, message, file: at.file, line: at.line });

/**
 * `boxes`: the element Angular puts around a component (`<app-card>`) is written as a `<div>`. Only a browser runs an element of
 * that name; on a phone it is the box around the component and no more, as it is on the page.
 */
export async function asReact(source: Source, { boxes = false } = {}): Promise<AsReact> {
  const out: AsReact = { units: [], files: [], entry: '', from: new Map(), diagnostics: [...source.diagnostics] };
  if (!(await readerOf(source.framework))) {
    out.diagnostics.push({ code: 'no-reader', severity: 'error', message: `Morph cannot read ${source.framework} files yet.`, file: source.entry });
    return out;
  }
  out.units = await formsOf(source);
  if (boxes) out.units.forEach(asBoxes);

  const imported = amongFiles(out.units);
  const from = new Map<string, string>();
  const files: EmittedFile[] = [];
  // two files whose names only differed in their ending, or in capitals, would be one
  const taken = new Map<string, string>();
  const add = (file: EmittedFile, original: string): void => {
    const key = file.path.toLowerCase();
    const other = taken.get(key);
    if (other !== undefined && other !== original) out.diagnostics.push({ code: 'same-name', severity: 'error', message: `${original} and ${other} would both be ${file.path} in React. Give one of them another name.`, file: original });
    taken.set(key, original);
    files.push(file);
    from.set(file.path, original);
  };
  for (const unit of out.units) {
    const { code, refused, notes, beside } = await writeReact(unit, { imported });
    out.diagnostics.push(...refused.map((r) => said('error', r)), ...notes.map((n) => said('warning', n)));
    if (code === null) continue;
    const path = unit.file.replace(CODE, unit.components.length ? '.tsx' : '.ts');
    if (unit.file === source.entry) out.entry = path;
    add({ path, contents: code, kind: unit.components.length ? 'component' : 'module' }, unit.file);
    for (const sheet of beside) add({ path: posix.join(posix.dirname(path), posix.basename(sheet.file)), contents: sheet.text, kind: 'style' }, unit.file);
  }
  for (const [path, contents] of source.beside) add({ path, contents, kind: path.endsWith('.css') ? 'style' : 'module' }, path);
  out.units = out.units.map(withScope);
  return out.diagnostics.some((d) => d.severity === 'error') ? out : { ...out, files, from };
}

function asBoxes(unit: FormUnit): void {
  walkUnit(unit, { node: (n) => void (n.kind === 'element' && n.tag.includes('-') && (n.tag = 'div')) });
}
